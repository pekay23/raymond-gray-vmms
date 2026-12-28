import { z } from 'zod';
import { scoped,type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';

const taskClass=z.enum(['routine-service','repair','diagnostic','roadside','recovery','inspection','ev-assessment']);
export const g2RequirementsSchema=z.object({
  vehicles:z.array(z.object({make:z.string().trim().min(1).max(120),model:z.string().trim().min(1).max(120),
    variant:z.string().trim().min(1).max(120),powertrain:z.enum(['ICE','EV','HYB'])}).strict()).min(1).max(200),
  systems:z.array(z.string().trim().min(1).max(80)).min(1).max(30),
  equipment:z.array(z.string().trim().min(1).max(120)).min(1).max(30),
  highVoltage:z.boolean(), hvQualificationCode:z.string().regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/).nullable(),
}).strict().refine(v=>!v.highVoltage||v.hvQualificationCode!==null,'High-voltage work needs a separately approved qualification.');
export const draftPolicySchema=z.object({
  taskClass,instructionRevisionId:uuid,inspectionRequired:z.boolean(),requiredQualificationCode:z.string().regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/),
  inspectionScheduleRevisionId:uuid.nullable(),headInspectionRevisionId:uuid.nullable().optional(),evidenceId:uuid,
  reason:z.string().trim().min(1).max(1000),
  g2Requirements:g2RequirementsSchema.nullable().optional(),
}).strict().refine(x=>!x.inspectionRequired||x.inspectionScheduleRevisionId!==null)
  .refine(x=>!x.g2Requirements?.highVoltage||x.g2Requirements.hvQualificationCode!==x.requiredQualificationCode,'High-voltage authority must be separately qualified.');
const approveSchema=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(1000)}).strict();
const reply=z.object({id:uuid,version:z.number().int().positive(),state:z.enum(['draft','approved','withdrawn'])});

async function grant(client:import('pg').PoolClient,capability:string) {
  const r=await client.query(`SELECT public.lock_g2_grant($1,current_setting('app.actor_id')::uuid) AS snapshot`,[capability]);
  if(!r.rows[0]?.snapshot) throw new ApiError(403,'POLICY_GRANT_REQUIRED','Current technical policy authority is required.');
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(r.rows[0].snapshot);
}
async function effectiveRevision(client:import('pg').PoolClient,id:string) {
  const r=await client.query('SELECT public.lock_effective_vehicle_policy_document($1) AS current',[id]);
  return r.rows[0]?.current===true;
}
export async function createVehicleTechnicalPolicyDraft(pool:Database,scope:Scope,commandId:string,raw:z.input<typeof draftPolicySchema>) {
  const body=draftPolicySchema.parse(raw),id=uuid.parse(commandId);
  return runStaffCommand(pool,{scope,commandId,operation:'technical-policy.draft-created',targetAggregateId:id,payload:body,responseSchema:reply,
    lockSerializationRoots:async()=>{},
    authorize:async(client,membership)=>{if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');await grant(client,'technical.policy.draft');},
    apply:async client=>{
      await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-technical-policy')`,[id,scope.organisationId,scope.siteId]);
      await client.query(`INSERT INTO public.vehicle_technical_policy_packages
        (id,organisation_id,site_id,task_class,instruction_revision_id,inspection_required,required_qualification_code,inspection_schedule_revision_id,evidence_id,created_by,reason,g2_requirements,head_inspection_revision_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [id,scope.organisationId,scope.siteId,body.taskClass,body.instructionRevisionId,body.inspectionRequired,body.requiredQualificationCode,body.inspectionScheduleRevisionId,body.evidenceId,scope.actorId,body.reason,body.g2Requirements??null,body.headInspectionRevisionId??null]);
      return {aggregateId:id,aggregateType:'vehicle-technical-policy',version:1,previous:{},next:{id,version:1,state:'draft'},reason:body.reason};
    },
    project:async(_client,m)=>reply.parse(m.next),
  });
}
export async function approveVehicleTechnicalPolicy(pool:Database,scope:Scope,commandId:string,id:string,raw:z.input<typeof approveSchema>) {
  const body=approveSchema.parse(raw);let current:{version:number;state:string;created_by:string;instruction_revision_id:string;inspection_schedule_revision_id:string|null;evidence_id:string;task_class:string;g2_requirements:unknown;required_qualification_code:string;head_inspection_revision_id:string|null};
  let authority:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId,operation:'technical-policy.approved',targetAggregateId:id,payload:body,responseSchema:reply,
    lockSerializationRoots:async client=>{
      const r=await client.query('SELECT version,state,created_by,instruction_revision_id,inspection_schedule_revision_id,evidence_id,task_class,g2_requirements,required_qualification_code,head_inspection_revision_id FROM public.vehicle_technical_policy_packages WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[scope.organisationId,scope.siteId,id]);
      if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Policy draft not found.');
      current=r.rows[0];
    },
    authorize:async(client,membership)=>{if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');authority=await grant(client,'technical.policy.approve');},
    apply:async client=>{
      if(current.version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the policy draft.');
      if(current.state!=='draft')throw new ApiError(409,'NOT_DRAFT','Only a draft can be approved.');
      const requirements=g2RequirementsSchema.safeParse(current.g2_requirements);
      if(!requirements.success||requirements.data.highVoltage&&requirements.data.hvQualificationCode===current.required_qualification_code)
        throw new ApiError(409,'G2_REQUIREMENTS_REQUIRED','Specify approved vehicle, system, equipment and qualification requirements.');
      if(current.task_class==='repair'&&!current.head_inspection_revision_id)throw new ApiError(409,'HEAD_INSPECTION_POLICY_REQUIRED','Select the separate controlled post-release inspection list.');
      if(current.head_inspection_revision_id&&[current.instruction_revision_id,current.inspection_schedule_revision_id].includes(current.head_inspection_revision_id))throw new ApiError(409,'HEAD_INSPECTION_POLICY_REQUIRED','Use a distinct post-release inspection list.');
      if(current.head_inspection_revision_id&&!await effectiveRevision(client,current.head_inspection_revision_id))throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','The post-release inspection list must be effective.');
      if(current.created_by===scope.actorId)throw new ApiError(409,'INDEPENDENT_APPROVAL_REQUIRED','A different approver is required.');
      if(!await effectiveRevision(client,current.instruction_revision_id) ||
         (current.inspection_schedule_revision_id && !await effectiveRevision(client,current.inspection_schedule_revision_id)))
        throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','Applicable controlled documents must be effective.');
      const evidence=await client.query(`SELECT 1 FROM public.evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted' LIMIT 1`,[scope.organisationId,scope.siteId,current.evidence_id]);
      if(!evidence.rowCount)throw new ApiError(409,'POLICY_EVIDENCE_REQUIRED','Accepted policy evidence is required.');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['technical-policy-class:'+scope.organisationId+':'+scope.siteId+':'+current.task_class]);
      const competing=await client.query(`SELECT 1 FROM public.vehicle_technical_policy_packages p
        JOIN public.vehicle_technical_policy_packages draft ON draft.id=$3 AND draft.organisation_id=p.organisation_id
         AND draft.site_id=p.site_id AND draft.task_class=p.task_class
        WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.state='approved' LIMIT 1`,[scope.organisationId,scope.siteId,id]);
      if(competing.rowCount)throw new ApiError(409,'APPROVED_POLICY_EXISTS','Withdraw the previous approved policy before approving a replacement.');
      await client.query(`UPDATE public.vehicle_technical_policy_packages SET state='approved',version=version+1,approved_by=$4,approved_at=clock_timestamp(),approver_grant_id=$5,approver_grant_revision=$6
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id,scope.actorId,authority.id,authority.grant_revision]);
      return {aggregateId:id,aggregateType:'vehicle-technical-policy',version:current.version+1,previous:{version:current.version,state:'draft'},next:{id,version:current.version+1,state:'approved'},reason:body.reason};
    },
    project:async(_client,m)=>reply.parse(m.next),
  });
}

/** An approved class alone does not establish vehicle-specific applicability. */
export function matchesG2Vehicle(requirements:z.infer<typeof g2RequirementsSchema>,
  vehicle:{make:string;model:string;variant:string|null;powertrain:string|null}) {
  return requirements.vehicles.some(v=>v.make===vehicle.make&&v.model===vehicle.model&&
    v.variant===vehicle.variant&&v.powertrain===vehicle.powertrain);
}

export async function withdrawVehicleTechnicalPolicy(pool:Database,scope:Scope,key:string,id:string,raw:z.input<typeof approveSchema>) {
  const body=approveSchema.parse(raw);let current:{version:number;state:string;task_class:string};
  let authority:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId:key,operation:'technical-policy.withdrawn',targetAggregateId:id,payload:body,responseSchema:reply,
    lockSerializationRoots:async client=>{
      const r=await client.query('SELECT version,state,task_class FROM public.vehicle_technical_policy_packages WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
        [scope.organisationId,scope.siteId,id]);
      if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Technical policy not found.');
      current=r.rows[0];
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
      authority=await grant(client,'technical.policy.withdraw');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the policy.');
      if(current.state!=='approved')throw new ApiError(409,'NOT_APPROVED','Only an approved policy can be withdrawn.');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['technical-policy-class:'+scope.organisationId+':'+scope.siteId+':'+current.task_class]);
      await client.query("UPDATE public.vehicle_technical_policy_packages SET state='withdrawn',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3",
        [scope.organisationId,scope.siteId,id]);
      return {aggregateId:id,aggregateType:'vehicle-technical-policy',version:current.version+1,
        previous:{state:'approved',version:current.version},next:{id,version:current.version+1,state:'withdrawn',grantId:authority.id},reason:body.reason};
    },project:async(_c,m)=>reply.extend({state:z.literal('withdrawn')}).parse(m.next),
  });
}

export async function readVehicleTechnicalPolicies(pool:Database,scope:Scope,requestId:string) {
  return scoped(pool,scope,async client=>{
    const writable=await requireActiveReadMembership(client,scope);
    const flags=await client.query(`SELECT public.lock_g2_grant('technical.policy.draft',$1) IS NOT NULL AS draft,
      public.lock_g2_grant('technical.policy.approve',$1) IS NOT NULL AS approve,
      public.lock_g2_grant('technical.policy.withdraw',$1) IS NOT NULL AS withdraw`,[scope.actorId]);
    const f=flags.rows[0];
    if(!writable||!(f.draft||f.approve||f.withdraw))throw new ApiError(403,'POLICY_GRANT_REQUIRED','Technical policy management authority is required.');
    const policies=await client.query(`SELECT p.id,p.version,p.task_class AS "taskClass",p.state,p.required_qualification_code AS "qualificationCode",
      p.created_by AS "createdBy",u.display_name AS "author",p.g2_requirements AS requirements
      FROM public.vehicle_technical_policy_packages p JOIN public.staff_users u ON u.id=p.created_by
      WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
    const documents=await client.query(`SELECT r.id,r.title,r.revision,r.evidence_id AS "evidenceId"
      FROM public.controlled_document_revisions r JOIN public.evidence_records e ON e.organisation_id=r.organisation_id
       AND e.site_id=r.site_id AND e.id=r.evidence_id
      WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.status='effective' AND r.effective_from<=clock_timestamp()
       AND (r.effective_until IS NULL OR r.effective_until>clock_timestamp()) AND e.scan_state='accepted'
      ORDER BY r.title,r.revision LIMIT 100`,[scope.organisationId,scope.siteId]);
    await recordSensitiveRead(client,scope,'vehicle-technical-policy-read-prepared',policies.rowCount??0,requestId);
    return {canDraft:f.draft,canApprove:f.approve,canWithdraw:f.withdraw,actorId:scope.actorId,
      policies:policies.rows,documents:documents.rows};
  });
}
