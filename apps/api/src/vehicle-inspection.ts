import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand, lockWorkOrderRoot } from './commands.js';
import { ApiError } from './errors.js';
import {assertG2Dispatch} from './g2-dispatch.js';

export const vehicleInspectionSchema=z.object({
  expectedVersion:z.number().int().positive(),policyId:uuid,evidenceId:uuid,
  outcome:z.enum(['passed','failed','not-tested','inconclusive']),
  reason:z.string().trim().min(1).max(2000),
}).strict();
const response=z.object({id:uuid,workOrderId:uuid,version:z.number().int().positive(),outcome:vehicleInspectionSchema.shape.outcome});

export async function recordVehicleInspection(pool:Database,scope:Scope,commandId:string,workOrderId:string,raw:z.input<typeof vehicleInspectionSchema>) {
  const body=vehicleInspectionSchema.parse(raw),id=randomUUID();
  let grant:{id:string;grant_revision:number};
  return runStaffCommand(pool,{
    scope,commandId,operation:'vehicle.inspection-recorded',targetAggregateId:workOrderId,payload:body,responseSchema:response,
    lockSerializationRoots:client=>lockWorkOrderRoot(client,scope,workOrderId),
    authorize:async(client,membership)=>{
      if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable site membership is required.');
      const result=await client.query('SELECT public.lock_vehicle_inspection_grant() AS snapshot');
      if(!result.rows[0]?.snapshot)throw new ApiError(403,'INSPECTION_GRANT_REQUIRED','Current independent inspection authority is required.');
      grant=z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(result.rows[0].snapshot);
    },
    apply:async client=>{
      const work=await client.query('SELECT version,service_kind FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,workOrderId]);
      if(!work.rowCount)throw new ApiError(404,'NOT_FOUND','Work order not found.');
      const current=z.object({version:z.number().int().positive(),service_kind:z.string()}).parse(work.rows[0]);
      if(current.version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the work order before inspection.');
      const taskClass=current.service_kind==='routine-maintenance'?'routine-service'
        :current.service_kind==='repair-maintenance'?'repair'
        :current.service_kind==='ev-assessment'?'ev-assessment'
        :current.service_kind==='psai'||current.service_kind==='service-centre-pdi'?'inspection':null;
      if(!taskClass)throw new ApiError(409,'INSPECTION_POLICY_REQUIRED','This service has no supported inspection policy.');
      const policy=await client.query('SELECT public.lock_approved_vehicle_inspection_policy($1,$2) AS snapshot',[body.policyId,taskClass]);
      if(!policy.rows[0]?.snapshot)throw new ApiError(409,'INSPECTION_POLICY_REQUIRED','An approved applicable inspection policy is required.');
      const selectedPolicy=z.object({instruction_revision_id:uuid,inspection_schedule_revision_id:uuid}).parse(policy.rows[0].snapshot);
      for(const revisionId of [selectedPolicy.instruction_revision_id,selectedPolicy.inspection_schedule_revision_id]){
        const revision=await client.query('SELECT public.lock_effective_vehicle_policy_document($1) AS current',[revisionId]);
        if(revision.rows[0]?.current!==true)throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','Inspection instructions must be effective now.');
      }
      if(body.outcome==='passed'){
        const dispatch=await assertG2Dispatch(client,scope,workOrderId);
        if(dispatch.kind!=='repair'||dispatch.policyId!==body.policyId)
          throw new ApiError(409,'G2_POLICY_MISMATCH','Passing inspection requires the dispatched repair policy.');
        const completion=await client.query(`SELECT 1 FROM public.vehicle_technical_completion_decisions
          WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND policy_id=$4
            AND work_order_version=$5 LIMIT 1`,
          [scope.organisationId,scope.siteId,workOrderId,body.policyId,current.version-1]);
        if(!completion.rowCount)throw new ApiError(409,'G3_COMPLETION_REQUIRED','Current technical completion is required before passing inspection.');
      }
      const evidence=await client.query(`SELECT 1 FROM public.evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3
        AND scan_state='accepted' AND EXISTS (SELECT 1 FROM LATERAL (
          SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a
          WHERE a.organisation_id=evidence_records.organisation_id AND a.site_id=evidence_records.site_id
            AND a.evidence_id=evidence_records.id ORDER BY attempt_no DESC LIMIT 1
        ) scan WHERE scan.verdict='clean' AND scan.scanned_sha256=evidence_records.sha256)
        AND EXISTS (SELECT 1 FROM public.work_order_evidence_links link
          WHERE link.organisation_id=evidence_records.organisation_id AND link.site_id=evidence_records.site_id
            AND link.work_order_id=$4 AND link.evidence_id=evidence_records.id) LIMIT 1`,[scope.organisationId,scope.siteId,body.evidenceId,workOrderId]);
      if(!evidence.rowCount)throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted inspection evidence is required.');
      const performer=await client.query(`SELECT 1 FROM public.work_order_task_work_entries WHERE organisation_id=$1 AND site_id=$2
        AND work_order_id=$3 AND actor_user_id=$4 LIMIT 1`,
        [scope.organisationId,scope.siteId,workOrderId,scope.actorId]);
      if(performer.rowCount)throw new ApiError(409,'INDEPENDENT_INSPECTOR_REQUIRED','The work performer cannot independently inspect this job.');
      const holds=await client.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2
        AND h.work_order_id=$3 AND NOT EXISTS (SELECT 1 FROM public.work_order_hold_resolutions r
          WHERE r.organisation_id=h.organisation_id AND r.site_id=h.site_id
          AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`,
        [scope.organisationId,scope.siteId,workOrderId]);
      if(holds.rowCount && body.outcome==='passed')throw new ApiError(409,'SAFETY_HOLD_OPEN','An open hold prevents a passing inspection.');
      await client.query(`INSERT INTO public.vehicle_inspection_decisions
        (id,organisation_id,site_id,work_order_id,policy_id,work_order_version,outcome,evidence_id,reason,inspector_id,inspector_grant_id,inspector_grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id,scope.organisationId,scope.siteId,workOrderId,body.policyId,current.version,body.outcome,body.evidenceId,body.reason,scope.actorId,grant.id,grant.grant_revision]);
      await client.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,workOrderId]);
      return {aggregateId:workOrderId,aggregateType:'work-order',version:current.version+1,
        previous:{version:current.version},next:{id,workOrderId,version:current.version+1,outcome:body.outcome},reason:body.reason};
    },
    project:async(_client,m)=>response.parse(m.next),
  });
}
