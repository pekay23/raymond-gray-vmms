import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {lockAdvisoryRoots,runStaffCommand} from './commands.js';
import {ApiError} from './errors.js';
import {currentPolicy} from './g2-technical-scope-review.js';
import {g2RequirementsSchema} from './vehicle-technical-policy.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';

const code=z.string().regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/);
export const hvPolicySettings=z.object({
 technicalPolicyId:uuid,evidenceId:uuid,maxValiditySeconds:z.number().int().positive().max(2147483647),
 issuerQualification:code,reviewerQualification:code,supervisorQualification:code,
}).strict();
export const hvPolicyCommand=z.discriminatedUnion('action',[
 z.object({action:z.literal('draft'),settings:hvPolicySettings,reason:z.string().trim().min(1).max(1000)}).strict(),
 z.object({action:z.enum(['approve','withdraw']),id:uuid,expectedVersion:z.number().int().positive(),
  reason:z.string().trim().min(1).max(1000)}).strict(),
]);
const result=z.object({id:uuid,version:z.number().int().positive(),state:z.enum(['draft','approved','withdrawn'])});
export const hvGrantShape=z.object({id:uuid,grant_revision:z.number().int().positive()});
export async function hvGrant(c:PoolClient,cap:string,person:string,id:string|null=null,revision:number|null=null){
 const r=await c.query('SELECT public.lock_g2_grant($1,$2,$3,$4) AS value',[cap,person,id,revision]);
 const g=hvGrantShape.safeParse(r.rows[0]?.value);
 if(!g.success)throw new ApiError(403,'HV_GRANT_REQUIRED','Current action-specific authority is required.');
 return g.data;
}
const policyLock=(s:Scope)=>'hv-permit-policy:'+s.organisationId+':'+s.siteId;
export async function lockHvPolicy(c:PoolClient,s:Scope,exclusive=false){
 if(exclusive)await lockAdvisoryRoots(c,[policyLock(s)]);
 else await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))',[policyLock(s)]);
}
export async function acceptedHvEvidence(c:PoolClient,s:Scope,id:string,orderId?:string){
 const r=await c.query(`SELECT 1 FROM public.evidence_records e
  JOIN LATERAL (SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a
   WHERE a.organisation_id=e.organisation_id AND a.site_id=e.site_id AND a.evidence_id=e.id
   ORDER BY attempt_no DESC LIMIT 1) scan ON true
  WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.id=$3 AND e.scan_state='accepted'
   AND e.accepted_key IS NOT NULL AND scan.verdict='clean' AND scan.scanned_sha256=e.sha256
   AND (($4::uuid IS NULL AND e.purpose_kind='procedure-reference') OR (e.purpose_kind='work-order' AND e.target_id=$4
    AND EXISTS(SELECT 1 FROM public.work_order_evidence_links l WHERE l.organisation_id=e.organisation_id
     AND l.site_id=e.site_id AND l.evidence_id=e.id AND l.work_order_id=$4)))`,
  [s.organisationId,s.siteId,id,orderId??null]);
 if(!r.rowCount)throw new ApiError(409,'HV_EVIDENCE_REQUIRED','Accepted, verified evidence is required.');
}
async function technicalPolicy(c:PoolClient,s:Scope,id:string){
 const r=await c.query(`SELECT task_class FROM public.vehicle_technical_policy_packages
  WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND state='approved'`,[s.organisationId,s.siteId,id]);
 if(!r.rowCount)throw new ApiError(409,'HV_POLICY_REQUIRED','An approved technical policy is required.');
 const p=await currentPolicy(c,s,id,r.rows[0].task_class);
 const req=g2RequirementsSchema.safeParse(p.g2_requirements);
 if(!req.success||!req.data.highVoltage||req.data.hvQualificationCode===p.required_qualification_code)
  throw new ApiError(409,'HV_POLICY_REQUIRED','Select an approved high-voltage technical policy.');
 return p;
}
export async function currentHvPolicy(c:PoolClient,s:Scope,technicalId:string){
 await lockHvPolicy(c,s);
 const r=await c.query(`SELECT h.* FROM public.hv_permit_history h WHERE h.organisation_id=$1 AND h.site_id=$2
  AND h.kind='policy' AND h.technical_policy_id=$3
  AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id
   AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)`,
  [s.organisationId,s.siteId,technicalId]);
 const rows=r.rows.filter(x=>x.state==='approved');
 if(rows.length!==1)throw new ApiError(409,'HV_POLICY_REQUIRED','A single current, independently approved HV permit policy is required.');
 const row=rows[0],settings=hvPolicySettings.parse(row.payload.settings);
 if(settings.technicalPolicyId!==technicalId)throw new ApiError(409,'HV_POLICY_REQUIRED','HV policy scope changed.');
 await technicalPolicy(c,s,technicalId);
 await acceptedHvEvidence(c,s,settings.evidenceId);
 const active=await c.query('SELECT public.lock_g2_active_staff($1) AS active',[row.actor_id]);
 if(active.rows[0]?.active!==true)throw new ApiError(409,'HV_POLICY_AUTHORITY_CHANGED','HV policy approver is no longer active.');
 const authority=hvGrantShape.parse(row.payload.authority);
 const current=await c.query('SELECT public.lock_g2_grant($1,$2,$3,$4) AS value',[
  'technical.policy.approve',row.actor_id,authority.id,authority.grant_revision]);
 if(!current.rows[0]?.value)throw new ApiError(409,'HV_POLICY_AUTHORITY_CHANGED','HV policy approval authority is no longer current.');
 return {id:row.aggregate_id as string,version:row.revision as number,actorId:row.actor_id as string,settings};
}
export async function recordHvPolicy(db:Database,s:Scope,key:string,raw:unknown){
 const body=hvPolicyCommand.parse(raw),id=body.action==='draft'?key:body.id;
 const cap='technical.policy.'+(body.action==='approve'?'approve':body.action==='withdraw'?'withdraw':'draft');
 let authority:z.infer<typeof hvGrantShape>;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'hv.permit-policy.'+body.action,targetAggregateId:id,
  payload:body,responseSchema:result,lockSerializationRoots:c=>lockHvPolicy(c,s,true),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
   authority=await hvGrant(c,cap,s.actorId);},
  apply:async c=>{
   const r=await c.query(`SELECT * FROM public.hv_permit_history WHERE organisation_id=$1 AND site_id=$2
    AND aggregate_id=$3 AND kind='policy' ORDER BY revision DESC LIMIT 1`,[s.organisationId,s.siteId,id]);
   const prior=r.rows[0],version=prior?.revision??0;
   if(body.action==='draft'&&prior || body.action!=='draft'&&(!prior||version!==body.expectedVersion))
    throw new ApiError(409,'STALE_VERSION','Refresh the HV policy.');
   const settings=body.action==='draft'?body.settings:hvPolicySettings.parse(prior.payload.settings);
   if(body.action!=='withdraw'){
    await technicalPolicy(c,s,settings.technicalPolicyId);
    await acceptedHvEvidence(c,s,settings.evidenceId);
   }
   if(body.action==='approve'){
    if(prior.state!=='draft'||prior.actor_id===s.actorId)throw new ApiError(409,'HV_INDEPENDENT_APPROVAL_REQUIRED','A different authorised reviewer must approve the draft.');
    const existing=await c.query(`SELECT 1 FROM public.hv_permit_history h WHERE h.organisation_id=$1 AND h.site_id=$2
     AND h.kind='policy' AND h.technical_policy_id=$3 AND h.state='approved'
     AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id
       AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)`,
     [s.organisationId,s.siteId,settings.technicalPolicyId]);
    if(existing.rowCount)throw new ApiError(409,'HV_POLICY_EXISTS','Withdraw the current permit policy before approving a replacement.');
   }
   if(body.action==='withdraw'&&!['draft','approved'].includes(prior.state))
    throw new ApiError(409,'HV_POLICY_WITHDRAWN','This policy is already withdrawn.');
   const state=body.action==='draft'?'draft':body.action==='approve'?'approved':'withdrawn';
   if(!prior)await c.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
    VALUES($1,$2,$3,'hv-permit-policy')`,[id,s.organisationId,s.siteId]);
   await c.query(`INSERT INTO public.hv_permit_history(id,organisation_id,site_id,aggregate_id,kind,revision,state,
    technical_policy_id,actor_id,payload) VALUES($1,$2,$3,$4,'policy',$5,$6,$7,$8,$9)`,
    [randomUUID(),s.organisationId,s.siteId,id,version+1,state,settings.technicalPolicyId,s.actorId,
     JSON.stringify({settings,authority,reason:body.reason})]);
   return {aggregateId:id,aggregateType:'hv-permit-policy',version:version+1,
    previous:{state:prior?.state??null},next:{id,version:version+1,state},reason:body.reason};
  },project:async(_c,m)=>result.parse(m.next)});
}

export async function readHvPolicies(db:Database,s:Scope,requestId:string){
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const grantRows=await c.query('SELECT public.lock_g2_grant($1,$4) AS draft, public.lock_g2_grant($2,$4) AS approve, public.lock_g2_grant($3,$4) AS withdraw',
   ['technical.policy.draft','technical.policy.approve','technical.policy.withdraw',s.actorId]);
  const grants=['draft','approve','withdraw'].map(key=>Boolean(grantRows.rows[0]?.[key]));
  if(!grants.some(Boolean))throw new ApiError(403,'HV_GRANT_REQUIRED','Technical policy authority is required.');
  const rows=await c.query(`SELECT h.aggregate_id AS id,h.revision AS version,h.state,h.payload->'settings' AS settings,
   u.display_name AS actor,h.recorded_at AS "recordedAt" FROM public.hv_permit_history h
   JOIN public.staff_users u ON u.id=h.actor_id WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.kind='policy'
   AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id
    AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)
   ORDER BY h.recorded_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  const candidates=await c.query(`SELECT p.id,p.task_class AS "taskClass",d.title
   FROM public.vehicle_technical_policy_packages p JOIN public.controlled_document_revisions d
    ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.id=p.instruction_revision_id
   WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.state='approved' AND p.g2_requirements->>'highVoltage'='true'
   ORDER BY p.task_class LIMIT 100`,[s.organisationId,s.siteId]);
  const evidence=await c.query(`SELECT e.id,e.display_name AS "displayName" FROM public.evidence_records e
   JOIN LATERAL (SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a
    WHERE a.organisation_id=e.organisation_id AND a.site_id=e.site_id AND a.evidence_id=e.id
    ORDER BY attempt_no DESC LIMIT 1) scan ON true
   WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.purpose_kind='procedure-reference'
    AND e.scan_state='accepted' AND e.accepted_key IS NOT NULL AND scan.verdict='clean' AND scan.scanned_sha256=e.sha256
   ORDER BY e.created_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'hv-responsibilities-read-prepared',Math.min(100,(rows.rowCount??0)+(candidates.rowCount??0)+(evidence.rowCount??0)),requestId);
  return {policies:rows.rows,technicalPolicies:candidates.rows,evidence:evidence.rows,canDraft:grants[0],canApprove:grants[1],canWithdraw:grants[2]};
 });
}
