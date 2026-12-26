import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand, lockWorkOrderRoot } from './commands.js';
import { ApiError } from './errors.js';

const input=z.object({expectedVersion:z.number().int().positive(),policyId:uuid,reason:z.string().trim().min(1).max(2000)}).strict();
const response=z.object({id:uuid,workOrderId:uuid,version:z.number().int().positive(),kind:z.enum(['completion','release'])});

async function currentGrant(client:PoolClient,capability:string) {
  const row=await client.query('SELECT public.lock_vehicle_closeout_grant($1) AS snapshot',[capability]);
  if(!row.rows[0]?.snapshot)throw new ApiError(403,'CLOSEOUT_GRANT_REQUIRED','Current technical closeout authority is required.');
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(row.rows[0].snapshot);
}
async function currentWork(client:PoolClient,scope:Scope,id:string,expectedVersion:number) {
  const row=await client.query('SELECT version,service_kind FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
    [scope.organisationId,scope.siteId,id]);
  if(!row.rowCount)throw new ApiError(404,'NOT_FOUND','Work order not found.');
  const work=z.object({version:z.number().int().positive(),service_kind:z.string()}).parse(row.rows[0]);
  if(work.version!==expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the work order.');
  const taskClass=work.service_kind==='routine-maintenance'?'routine-service'
    :work.service_kind==='repair-maintenance'?'repair'
    :work.service_kind==='ev-assessment'?'ev-assessment'
    :work.service_kind==='psai'||work.service_kind==='service-centre-pdi'?'inspection':null;
  if(!taskClass)throw new ApiError(409,'CLOSEOUT_POLICY_REQUIRED','This service has no supported technical policy.');
  return {work,taskClass};
}
async function policyFor(client:PoolClient,id:string,taskClass:string) {
  const row=await client.query('SELECT public.lock_approved_vehicle_closeout_policy($1,$2) AS snapshot',[id,taskClass]);
  if(!row.rows[0]?.snapshot)throw new ApiError(409,'CLOSEOUT_POLICY_REQUIRED','An approved applicable technical policy is required.');
  const policy=z.object({instruction_revision_id:uuid,inspection_schedule_revision_id:uuid.nullable(),
    required_qualification_code:z.string(),inspection_required:z.boolean()}).parse(row.rows[0].snapshot);
  for(const revisionId of [policy.instruction_revision_id,policy.inspection_schedule_revision_id].filter((id):id is string=>id!==null)) {
    const effective=await client.query('SELECT public.lock_effective_vehicle_policy_document($1) AS current',[revisionId]);
    if(effective.rows[0]?.current!==true)throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','The controlled instructions are not effective.');
  }
  return policy;
}
async function noOpenHolds(client:PoolClient,scope:Scope,id:string) {
  const result=await client.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
    AND NOT EXISTS (SELECT 1 FROM public.work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
      AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`,
    [scope.organisationId,scope.siteId,id]);
  if(result.rowCount)throw new ApiError(409,'SAFETY_HOLD_OPEN','Resolve safety holds before closeout.');
}
async function taskWorkReady(client:PoolClient,scope:Scope,id:string,qualificationCode:string,requireSupervisor:boolean) {
  const plan=await client.query(`SELECT id FROM public.work_order_work_plan_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 ORDER BY revision_number DESC LIMIT 1`,
    [scope.organisationId,scope.siteId,id]);
  if(!plan.rowCount)throw new ApiError(409,'WORK_PLAN_REQUIRED','A current work plan is required.');
  const planId=z.object({id:uuid}).parse(plan.rows[0]).id;
  const handoff=await client.query(`SELECT supervisor_user_id FROM public.work_order_supervisor_handoffs WHERE organisation_id=$1
    AND site_id=$2 AND work_order_id=$3 AND work_plan_revision_id=$4 ORDER BY created_at DESC LIMIT 1`,
    [scope.organisationId,scope.siteId,id,planId]);
  if(!handoff.rowCount)throw new ApiError(409,'SUPERVISOR_HANDOFF_REQUIRED','A current supervisor handover is required.');
  const currentSupervisor=uuid.parse(handoff.rows[0].supervisor_user_id);
  if(requireSupervisor && currentSupervisor!==scope.actorId)throw new ApiError(403,'SUPERVISOR_REQUIRED','The current assigned Supervisor must sign completion.');
  const tasks=await client.query(`SELECT task_id FROM public.work_order_work_plan_revision_tasks
    WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND work_plan_revision_id=$4`,
    [scope.organisationId,scope.siteId,id,planId]);
  if(!tasks.rowCount)throw new ApiError(409,'TASK_WORK_REQUIRED','The plan has no tasks.');
  const qualifications:{taskId:string;qualificationId:string;revision:number}[]=[];
  for(const task of tasks.rows){
    const taskId=uuid.parse(task.task_id);
    const assignment=await client.query(`SELECT assignee_user_id,assignment_revision FROM public.work_order_task_assignment_revisions
      WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND work_plan_revision_id=$4 AND task_id=$5
      ORDER BY assignment_revision DESC LIMIT 1`,[scope.organisationId,scope.siteId,id,planId,taskId]);
    if(!assignment.rowCount)throw new ApiError(409,'TASK_ASSIGNMENT_REQUIRED','Every task needs a current assignment.');
    const assignee=z.object({assignee_user_id:uuid,assignment_revision:z.number().int().positive()}).parse(assignment.rows[0]);
    const qualification=await client.query('SELECT public.lock_current_vehicle_task_qualification($1,$2) AS snapshot',
      [assignee.assignee_user_id,qualificationCode]);
    if(!qualification.rows[0]?.snapshot)throw new ApiError(409,'TASK_QUALIFICATION_REQUIRED','A current task qualification is required.');
    const qualified=z.object({id:uuid,qualification_revision:z.number().int().positive()}).parse(qualification.rows[0].snapshot);
    qualifications.push({taskId,qualificationId:qualified.id,revision:qualified.qualification_revision});
    const done=await client.query(`SELECT 1 FROM public.work_order_task_work_entries e
      JOIN public.work_order_task_work_entry_evidence link ON link.organisation_id=e.organisation_id AND link.site_id=e.site_id
        AND link.work_entry_id=e.id
      JOIN public.evidence_records evidence ON evidence.organisation_id=link.organisation_id AND evidence.site_id=link.site_id
        AND evidence.id=link.evidence_id AND evidence.scan_state='accepted'
      WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.work_order_id=$3 AND e.work_plan_revision_id=$4 AND e.task_id=$5
        AND e.assignment_revision=$6 AND e.actor_user_id=$7 AND e.entry_kind='action' AND e.result='done'
        AND NOT EXISTS (SELECT 1 FROM public.work_order_task_work_entries correction WHERE correction.organisation_id=e.organisation_id
          AND correction.site_id=e.site_id AND correction.work_order_id=e.work_order_id AND correction.task_id=e.task_id
          AND correction.supersedes_entry_id=e.id) LIMIT 1`,
      [scope.organisationId,scope.siteId,id,planId,taskId,assignee.assignment_revision,assignee.assignee_user_id]);
    if(!done.rowCount)throw new ApiError(409,'TASK_EVIDENCE_REQUIRED','Every task needs accepted completion evidence.');
    const open=await client.query(`SELECT 1 FROM public.work_order_task_work_entries e
      WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.work_order_id=$3 AND e.work_plan_revision_id=$4 AND e.task_id=$5
        AND e.assignment_revision=$6 AND e.result IN ('partial','pending','blocked','inconclusive')
        AND NOT EXISTS (SELECT 1 FROM public.work_order_task_work_entries correction WHERE correction.organisation_id=e.organisation_id
          AND correction.site_id=e.site_id AND correction.work_order_id=e.work_order_id AND correction.task_id=e.task_id
          AND correction.supersedes_entry_id=e.id) LIMIT 1`,
      [scope.organisationId,scope.siteId,id,planId,taskId,assignee.assignment_revision]);
    if(open.rowCount)throw new ApiError(409,'TASK_WORK_OPEN','Incomplete task work requires disposition.');
  }
  return qualifications;
}
export async function signVehicleTechnicalCompletion(pool:Database,scope:Scope,key:string,workOrderId:string,raw:z.input<typeof input>) {
  const body=input.parse(raw),id=randomUUID();let authority:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId:key,operation:'vehicle.technical-completion',targetAggregateId:workOrderId,payload:body,responseSchema:response,
    lockSerializationRoots:client=>lockWorkOrderRoot(client,scope,workOrderId),
    authorize:async(client,membership)=>{if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');authority=await currentGrant(client,'work-order.complete-technical');},
    apply:async client=>{
      const {work,taskClass}=await currentWork(client,scope,workOrderId,body.expectedVersion);
      const policy=await policyFor(client,body.policyId,taskClass);
      await noOpenHolds(client,scope,workOrderId);
      const qualifications=await taskWorkReady(client,scope,workOrderId,policy.required_qualification_code,true);
      await client.query(`INSERT INTO public.vehicle_technical_completion_decisions
        (id,organisation_id,site_id,work_order_id,policy_id,work_order_version,signed_by,sign_grant_id,sign_grant_revision,reason,qualification_snapshot)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id,scope.organisationId,scope.siteId,workOrderId,body.policyId,work.version,scope.actorId,authority.id,authority.grant_revision,body.reason,JSON.stringify(qualifications)]);
      await client.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[scope.organisationId,scope.siteId,workOrderId]);
      return {aggregateId:workOrderId,aggregateType:'work-order',version:work.version+1,
        previous:{version:work.version},next:{id,workOrderId,version:work.version+1,kind:'completion'},reason:body.reason};
    },project:async(_client,m)=>response.parse(m.next),
  });
}
export async function releaseVehicleTechnically(pool:Database,scope:Scope,key:string,workOrderId:string,raw:z.input<typeof input>) {
  const body=input.parse(raw),id=randomUUID();let authority:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId:key,operation:'vehicle.technical-release',targetAggregateId:workOrderId,payload:body,responseSchema:response,
    lockSerializationRoots:client=>lockWorkOrderRoot(client,scope,workOrderId),
    authorize:async(client,membership)=>{if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');authority=await currentGrant(client,'work-order.release-technical');},
    apply:async client=>{
      const {work,taskClass}=await currentWork(client,scope,workOrderId,body.expectedVersion);
      const policy=await policyFor(client,body.policyId,taskClass);
      await noOpenHolds(client,scope,workOrderId);
      await taskWorkReady(client,scope,workOrderId,policy.required_qualification_code,false);
      const completion=await client.query(`SELECT id,work_order_version FROM public.vehicle_technical_completion_decisions
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND policy_id=$4
        ORDER BY signed_at DESC LIMIT 1`,[scope.organisationId,scope.siteId,workOrderId,body.policyId]);
      if(!completion.rowCount)throw new ApiError(409,'G3_COMPLETION_REQUIRED','Technical completion is required before release.');
      const done=z.object({id:uuid,work_order_version:z.number().int().positive()}).parse(completion.rows[0]);
      if(done.work_order_version!==work.version-(policy.inspection_required?2:1))throw new ApiError(409,'COMPLETION_STALE','Technical completion is stale.');
      let inspectionId:string|null=null;
      if(policy.inspection_required){
        const inspection=await client.query(`SELECT id,work_order_version FROM public.vehicle_inspection_decisions
          WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND policy_id=$4 AND outcome='passed'
          ORDER BY decided_at DESC LIMIT 1`,[scope.organisationId,scope.siteId,workOrderId,body.policyId]);
        if(!inspection.rowCount)throw new ApiError(409,'INDEPENDENT_INSPECTION_REQUIRED','An independent passing inspection is required.');
        inspectionId=uuid.parse(inspection.rows[0].id);
        if(Number(inspection.rows[0].work_order_version)!==work.version-1)
          throw new ApiError(409,'INSPECTION_STALE','The inspection predates technical completion.');
      }
      await client.query(`INSERT INTO public.vehicle_technical_release_decisions
        (id,organisation_id,site_id,work_order_id,completion_id,inspection_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id,scope.organisationId,scope.siteId,workOrderId,done.id,inspectionId,body.policyId,work.version,scope.actorId,authority.id,authority.grant_revision,body.reason]);
      await client.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[scope.organisationId,scope.siteId,workOrderId]);
      return {aggregateId:workOrderId,aggregateType:'work-order',version:work.version+1,
        previous:{version:work.version},next:{id,workOrderId,version:work.version+1,kind:'release'},reason:body.reason};
    },project:async(_client,m)=>response.parse(m.next),
  });
}
