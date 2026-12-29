import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {lockWorkOrderRoot,runStaffCommand} from './commands.js';
import {ApiError} from './errors.js';
import {requireWorkOrderReadAccessInTransaction} from './work-order-access.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';
import {acceptedHvEvidence, currentHvPolicy, hvGrantShape,lockHvPolicy} from './hv-permit-policy.js';

export const permitCommand=z.discriminatedUnion('action',[
 z.object({action:z.literal('propose'),scopeRevisionId:uuid,scopeDigest:z.string().regex(/^[0-9a-f]{64}$/),
  validUntil:z.iso.datetime(),equipmentEvidenceId:uuid,emergencyEvidenceId:uuid,supervisionEvidenceId:uuid,
  reason:z.string().trim().min(1).max(1000)}).strict(),
 z.object({action:z.enum(['issue','suspend','close','revoke']),id:uuid,expectedVersion:z.number().int().positive(),
  reason:z.string().trim().min(1).max(1000)}).strict(),
]);
const reply=z.object({id:uuid,version:z.number().int().positive(),state:z.enum(['proposed','issued','suspended','closed','revoked'])});
const actorAuthority=z.object({staffId:uuid,grantId:uuid,grantRevision:z.number().int().positive(),
 qualificationId:uuid,qualificationRevision:z.number().int().positive(),nominationId:uuid,nominationRevision:z.number().int().positive()});
const proposalPayload=z.object({scopeRevisionId:uuid,scopeDigest:z.string(),policyId:uuid,policyVersion:z.number().int().positive(),
 basis:z.unknown(),supervisor: z.object({qualificationId:uuid,qualificationRevision:z.number().int().positive(),nominationId:uuid,nominationRevision:z.number().int().positive()}),issuer:actorAuthority,validUntil:z.iso.datetime(),equipmentEvidenceId:uuid,emergencyEvidenceId:uuid,
 supervisionEvidenceId:uuid,reviewer:actorAuthority.nullable(),issuedAt:z.string().nullable()});
export type PermitPayload=z.infer<typeof proposalPayload>;
type Qual={id:string;qualification_revision:number};
type PermitContext={policyId:string;scopeRevisionId:string;scopeDigest:string;vehicle:{powertrain:string;model:string};
 taskClass:string;systems:string[];basis:unknown;supervisorId:string};

export async function hvPermitGrant(c:PoolClient,cap:string,person:string,id:string|null=null,revision:number|null=null){
 const r=await c.query('SELECT public.lock_hv_permit_grant($1,$2,$3,$4) AS value',[cap,person,id,revision]);
 const g=hvGrantShape.safeParse(r.rows[0]?.value);
 if(!g.success)throw new ApiError(403,'HV_PERMIT_GRANT_REQUIRED','Current HV permit authority is required.');
 return g.data;
}
async function lockNominations(c:PoolClient,s:Scope){
 await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))',
  ['hv-nominations:'+s.organisationId+':'+s.siteId]);
}
async function nomination(c:PoolClient,s:Scope,person:string,role:string,policyId:string){
 await lockNominations(c,s);
 const r=await c.query(`SELECT assignment_id,revision,state,scope_reference FROM public.hv_responsibility_assignments
  WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND responsibility=$4 ORDER BY revision DESC LIMIT 1`,
  [s.organisationId,s.siteId,person,role]);
 const row=r.rows[0];
 if(!row||row.state!=='nominated'||row.scope_reference!==policyId)
  throw new ApiError(403,'HV_NOMINATION_REQUIRED','A current nomination for this technical policy is required.');
 return {nominationId:row.assignment_id as string,nominationRevision:row.revision as number};
}
export type HvPermitDependencies={
 qualification:(c:PoolClient,s:Scope,person:string,code:string,vehicle:{powertrain:string;model:string},taskClass:string,systems:string[])=>Promise<Qual>;
 active:(c:PoolClient,s:Scope,person:string)=>Promise<void>;
};
async function personFact(c:PoolClient,s:Scope,person:string,role:string,code:string,ctx:PermitContext,
 deps:HvPermitDependencies,grantId:string|null=null,revision:number|null=null){
 await deps.active(c,s,person);
 const g=await hvPermitGrant(c,'hv.permit.'+(role==='permit-issuer'?'issue':'review'),person,grantId,revision);
 const q=await deps.qualification(c,s,person,code,ctx.vehicle,ctx.taskClass,ctx.systems);
 const n=await nomination(c,s,person,role,ctx.policyId);
 return {staffId:person,grantId:g.id,grantRevision:g.grant_revision,qualificationId:q.id,
  qualificationRevision:q.qualification_revision,...n};
}
async function supervisorFact(c:PoolClient,s:Scope,ctx:PermitContext,code:string,deps:HvPermitDependencies){
 await deps.active(c,s,ctx.supervisorId);
 const q=await deps.qualification(c,s,ctx.supervisorId,code,ctx.vehicle,ctx.taskClass,ctx.systems);
 const n=await nomination(c,s,ctx.supervisorId,'supervisor',ctx.policyId);
 return {qualificationId:q.id,qualificationRevision:q.qualification_revision,...n};
}
async function clock(c:PoolClient){
 const r=await c.query('SELECT clock_timestamp() AS now');
 return new Date(r.rows[0].now as Date).getTime();
}
async function evidence(c:PoolClient,s:Scope,orderId:string,p:Pick<PermitPayload,'equipmentEvidenceId'|'emergencyEvidenceId'|'supervisionEvidenceId'>){
 for(const id of new Set([p.equipmentEvidenceId,p.emergencyEvidenceId,p.supervisionEvidenceId]))
  await acceptedHvEvidence(c,s,id,orderId);
}
function workers(ctx:PermitContext):string[]{
 const b=z.object({tasks:z.array(z.object({staffId:uuid}))}).parse(ctx.basis);
 return b.tasks.map(t=>t.staffId);
}
async function checkFacts(c:PoolClient,s:Scope,ctx:PermitContext,p:PermitPayload,orderId:string,deps:HvPermitDependencies,issued:boolean){
 const policy=await currentHvPolicy(c,s,ctx.policyId);
 if(policy.id!==p.policyId||policy.version!==p.policyVersion||p.scopeRevisionId!==ctx.scopeRevisionId||
    p.scopeDigest!==ctx.scopeDigest||!isDeepStrictEqual(p.basis,ctx.basis))
  throw new ApiError(409,'HV_PERMIT_SCOPE_CHANGED','The policy, scope or assignments changed. Prepare a new permit.');
 const issuer=await personFact(c,s,p.issuer.staffId,'permit-issuer',policy.settings.issuerQualification,ctx,deps,
  p.issuer.grantId,p.issuer.grantRevision);
 if(!isDeepStrictEqual(issuer,p.issuer))throw new ApiError(409,'HV_PERMIT_AUTHORITY_CHANGED','Permit issuer authority changed.');
 const supervisor=await supervisorFact(c,s,ctx,policy.settings.supervisorQualification,deps);
 if(!isDeepStrictEqual(supervisor,p.supervisor))
  throw new ApiError(409,'HV_PERMIT_AUTHORITY_CHANGED','Supervisor nomination changed.');
 if(issued){
  if(!p.reviewer)throw new ApiError(409,'HV_REVIEW_REQUIRED','Independent review is required.');
  const reviewer=await personFact(c,s,p.reviewer.staffId,'independent-reviewer',policy.settings.reviewerQualification,ctx,deps,
   p.reviewer.grantId,p.reviewer.grantRevision);
  if(!isDeepStrictEqual(reviewer,p.reviewer)||reviewer.staffId===issuer.staffId||workers(ctx).includes(reviewer.staffId))
   throw new ApiError(409,'HV_INDEPENDENCE_REQUIRED','Current independent review is required.');
 }
 const now=await clock(c),until=Date.parse(p.validUntil);
 if(!Number.isFinite(until)||until<=now||until-now>policy.settings.maxValiditySeconds*1000||
    issued&&(!p.issuedAt||until-Date.parse(p.issuedAt)>policy.settings.maxValiditySeconds*1000||Date.parse(p.issuedAt)>now))
  throw new ApiError(409,'HV_PERMIT_EXPIRED','The permit is outside its approved validity window.');
 await evidence(c,s,orderId,p);
}

export type LoadPermitContext=(c:PoolClient,scopeId:string,digest:string,preDispatch:boolean)=>Promise<PermitContext>;
export async function assertHvPermit(c:PoolClient,s:Scope,orderId:string,ctx:PermitContext,
 deps:HvPermitDependencies,equipmentId:string|null,ref?:{id:string;version:number}){
 const rows=await c.query(`SELECT h.* FROM public.hv_permit_history h WHERE h.organisation_id=$1 AND h.site_id=$2
  AND h.work_order_id=$3 AND h.kind='permit' AND h.state='issued'
  AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id
   AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)
  AND ($4::uuid IS NULL OR (h.aggregate_id=$4 AND h.revision=$5))`,
  [s.organisationId,s.siteId,orderId,ref?.id??null,ref?.version??null]);
 if(rows.rowCount!==1)throw new ApiError(409,'G2_HV_PERMIT_REQUIRED','A current independently issued HV permit is required.');
 const row=rows.rows[0],p=proposalPayload.parse(row.payload);
 if(p.equipmentEvidenceId!==equipmentId)throw new ApiError(409,'HV_EVIDENCE_CHANGED','Dispatch must use the permitted equipment evidence.');
 await checkFacts(c,s,ctx,p,orderId,deps,true);
 return {id:row.aggregate_id as string,version:row.revision as number};
}
export async function recordHvPermit(db:Database,s:Scope,key:string,orderId:string,raw:unknown,
 load:LoadPermitContext,deps:HvPermitDependencies){
 const body=permitCommand.parse(raw),id=body.action==='propose'?key:body.id;
 const cap='hv.permit.'+(body.action==='propose'?'issue':body.action==='issue'?'review':body.action);
 let authority:z.infer<typeof hvGrantShape>;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'hv.permit.'+body.action,targetAggregateId:id,
  payload:{orderId,...body},responseSchema:reply,lockSerializationRoots:async c=>{
   await lockWorkOrderRoot(c,s,orderId);await lockHvPolicy(c,s);
  },authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
   await deps.active(c,s,s.actorId);authority=await hvPermitGrant(c,cap,s.actorId);},
  apply:async c=>{
   const rows=await c.query(`SELECT * FROM public.hv_permit_history WHERE organisation_id=$1 AND site_id=$2
    AND work_order_id=$3 AND aggregate_id=$4 AND kind='permit' ORDER BY revision DESC LIMIT 1`,
    [s.organisationId,s.siteId,orderId,id]);
   const previous=rows.rows[0],version=previous?.revision??0;
   if(body.action==='propose'&&previous||body.action!=='propose'&&(!previous||version!==body.expectedVersion))
    throw new ApiError(409,'STALE_VERSION','Refresh the HV permit.');
   let p:PermitPayload,state:z.infer<typeof reply>['state'];
   if(body.action==='propose'){
    const ctx=await load(c,body.scopeRevisionId,body.scopeDigest,true);
    const policy=await currentHvPolicy(c,s,ctx.policyId);
    const issuer=await personFact(c,s,s.actorId,'permit-issuer',policy.settings.issuerQualification,ctx,deps,authority.id,authority.grant_revision);
    const supervisor=await supervisorFact(c,s,ctx,policy.settings.supervisorQualification,deps);
    p={scopeRevisionId:body.scopeRevisionId,scopeDigest:body.scopeDigest,policyId:policy.id,policyVersion:policy.version,
     basis:ctx.basis,issuer,supervisor,validUntil:body.validUntil,equipmentEvidenceId:body.equipmentEvidenceId,
     emergencyEvidenceId:body.emergencyEvidenceId,supervisionEvidenceId:body.supervisionEvidenceId,reviewer:null,issuedAt:null};
    await checkFacts(c,s,ctx,p,orderId,deps,false);
    const live=await c.query(`SELECT 1 FROM public.hv_permit_history h WHERE h.organisation_id=$1 AND h.site_id=$2
     AND h.work_order_id=$3 AND h.kind='permit' AND h.state IN ('proposed','issued') AND NOT EXISTS
      (SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id AND n.site_id=h.site_id
       AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)`,[s.organisationId,s.siteId,orderId]);
    if(live.rowCount)throw new ApiError(409,'HV_PERMIT_EXISTS','Resolve the current proposal or permit before proposing another.');
    await c.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
     VALUES($1,$2,$3,'hv-permit')`,[id,s.organisationId,s.siteId]);
    state='proposed';
   }else{
    p=proposalPayload.parse(previous.payload);
    if(body.action==='issue'){
     if(previous.state!=='proposed')throw new ApiError(409,'HV_PERMIT_STATE','Only a proposed permit can be issued.');
     const ctx=await load(c,p.scopeRevisionId,p.scopeDigest,true),policy=await currentHvPolicy(c,s,ctx.policyId);
     if(s.actorId===p.issuer.staffId||workers(ctx).includes(s.actorId)||s.actorId===ctx.supervisorId)
      throw new ApiError(409,'HV_INDEPENDENCE_REQUIRED','A separate independent reviewer is required.');
     p.reviewer=await personFact(c,s,s.actorId,'independent-reviewer',policy.settings.reviewerQualification,ctx,deps,
      authority.id,authority.grant_revision);
     p.issuedAt=new Date(await clock(c)).toISOString();
     await checkFacts(c,s,ctx,p,orderId,deps,true);
     const live=await c.query(`SELECT 1 FROM public.hv_permit_history h WHERE h.organisation_id=$1 AND h.site_id=$2
      AND h.work_order_id=$3 AND h.kind='permit' AND h.state='issued' AND NOT EXISTS
       (SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id AND n.site_id=h.site_id
        AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)`,[s.organisationId,s.siteId,orderId]);
     if(live.rowCount)throw new ApiError(409,'HV_PERMIT_EXISTS','A current permit already exists.');
     state='issued';
    }else{
     const allowed=body.action==='suspend'?['issued']:body.action==='close'?['issued','suspended']:['proposed','issued','suspended'];
     if(!allowed.includes(previous.state))throw new ApiError(409,'HV_PERMIT_STATE','This transition is not available.');
     state=body.action==='suspend'?'suspended':body.action==='close'?'closed':'revoked';
    }
   }
   await c.query(`INSERT INTO public.hv_permit_history(id,organisation_id,site_id,aggregate_id,kind,revision,state,
    technical_policy_id,work_order_id,actor_id,payload) VALUES($1,$2,$3,$4,'permit',$5,$6,$7,$8,$9,$10)`,
    [randomUUID(),s.organisationId,s.siteId,id,version+1,state,
     (p.basis as {policyId:string}).policyId,orderId,s.actorId,JSON.stringify({...p,transitionAuthority:authority,reason:body.reason})]);
   return {aggregateId:id,aggregateType:'hv-permit',version:version+1,previous:{state:previous?.state??null},
    next:{id,version:version+1,state},reason:body.reason};
  },project:async(_c,m)=>reply.parse(m.next)});
}
export async function readHvPermits(db:Database,s:Scope,orderId:string,requestId:string){
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  await requireWorkOrderReadAccessInTransaction(c,s);
  const r=await c.query(`SELECT h.aggregate_id AS id,h.revision AS version,h.state,u.display_name AS actor,
   h.recorded_at AS "recordedAt",h.payload->>'validUntil' AS "validUntil",h.payload->>'equipmentEvidenceId' AS "equipmentEvidenceId",
   h.payload->>'scopeRevisionId' AS "scopeRevisionId" FROM public.hv_permit_history h
   JOIN public.staff_users u ON u.id=h.actor_id WHERE h.organisation_id=$1 AND h.site_id=$2
   AND h.work_order_id=$3 AND h.kind='permit' AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n
    WHERE n.organisation_id=h.organisation_id AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)
   ORDER BY h.recorded_at DESC LIMIT 100`,[s.organisationId,s.siteId,orderId]);
  const caps=await c.query(`SELECT public.lock_hv_permit_grant('hv.permit.issue',$1) IS NOT NULL AS issue,
   public.lock_hv_permit_grant('hv.permit.review',$1) IS NOT NULL AS review,
   public.lock_hv_permit_grant('hv.permit.suspend',$1) IS NOT NULL AS suspend,
   public.lock_hv_permit_grant('hv.permit.close',$1) IS NOT NULL AS close,
   public.lock_hv_permit_grant('hv.permit.revoke',$1) IS NOT NULL AS revoke`,[s.actorId]);
  await recordSensitiveRead(c,s,'hv-responsibilities-read-prepared',r.rowCount??0,requestId);
  return {permits:r.rows,capabilities:caps.rows[0]};
 });
}
