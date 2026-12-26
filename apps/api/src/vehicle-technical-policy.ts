import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';

const taskClass=z.enum(['routine-service','repair','diagnostic','roadside','recovery','inspection','ev-assessment']);
export const draftPolicySchema=z.object({
  taskClass,instructionRevisionId:uuid,inspectionRequired:z.boolean(),requiredQualificationCode:z.string().regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/),
  inspectionScheduleRevisionId:uuid.nullable(),evidenceId:uuid,
  reason:z.string().trim().min(1).max(1000),
}).strict().refine(x=>!x.inspectionRequired||x.inspectionScheduleRevisionId!==null);
const approveSchema=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(1000)}).strict();
const reply=z.object({id:uuid,version:z.number().int().positive(),state:z.enum(['draft','approved'])});

async function grant(client:import('pg').PoolClient,capability:string) {
  const r=await client.query('SELECT public.lock_vehicle_technical_policy_grant($1) AS snapshot',[capability]);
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
        (id,organisation_id,site_id,task_class,instruction_revision_id,inspection_required,required_qualification_code,inspection_schedule_revision_id,evidence_id,created_by,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id,scope.organisationId,scope.siteId,body.taskClass,body.instructionRevisionId,body.inspectionRequired,body.requiredQualificationCode,body.inspectionScheduleRevisionId,body.evidenceId,scope.actorId,body.reason]);
      return {aggregateId:id,aggregateType:'vehicle-technical-policy',version:1,previous:{},next:{id,version:1,state:'draft'},reason:body.reason};
    },
    project:async(_client,m)=>reply.parse(m.next),
  });
}
export async function approveVehicleTechnicalPolicy(pool:Database,scope:Scope,commandId:string,id:string,raw:z.input<typeof approveSchema>) {
  const body=approveSchema.parse(raw);let current:{version:number;state:string;created_by:string;instruction_revision_id:string;inspection_schedule_revision_id:string|null;evidence_id:string};
  let authority:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId,operation:'technical-policy.approved',targetAggregateId:id,payload:body,responseSchema:reply,
    lockSerializationRoots:async client=>{
      const r=await client.query('SELECT version,state,created_by,instruction_revision_id,inspection_schedule_revision_id,evidence_id FROM public.vehicle_technical_policy_packages WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[scope.organisationId,scope.siteId,id]);
      if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Policy draft not found.');
      current=r.rows[0];
    },
    authorize:async(client,membership)=>{if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');authority=await grant(client,'technical.policy.approve');},
    apply:async client=>{
      if(current.version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the policy draft.');
      if(current.state!=='draft')throw new ApiError(409,'NOT_DRAFT','Only a draft can be approved.');
      if(current.created_by===scope.actorId)throw new ApiError(409,'INDEPENDENT_APPROVAL_REQUIRED','A different approver is required.');
      if(!await effectiveRevision(client,current.instruction_revision_id) ||
         (current.inspection_schedule_revision_id && !await effectiveRevision(client,current.inspection_schedule_revision_id)))
        throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','Applicable controlled documents must be effective.');
      const evidence=await client.query(`SELECT 1 FROM public.evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted' LIMIT 1`,[scope.organisationId,scope.siteId,current.evidence_id]);
      if(!evidence.rowCount)throw new ApiError(409,'POLICY_EVIDENCE_REQUIRED','Accepted policy evidence is required.');
      await client.query(`UPDATE public.vehicle_technical_policy_packages SET state='approved',version=version+1,approved_by=$4,approved_at=clock_timestamp(),approver_grant_id=$5,approver_grant_revision=$6
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id,scope.actorId,authority.id,authority.grant_revision]);
      return {aggregateId:id,aggregateType:'vehicle-technical-policy',version:current.version+1,previous:{version:current.version,state:'draft'},next:{id,version:current.version+1,state:'approved'},reason:body.reason};
    },
    project:async(_client,m)=>reply.parse(m.next),
  });
}
