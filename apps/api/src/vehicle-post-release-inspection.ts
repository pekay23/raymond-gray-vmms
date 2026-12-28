import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {type Database,type Scope,uuid} from './db.js';
import {lockWorkOrderRoot,runStaffCommand} from './commands.js';
import {ApiError} from './errors.js';

export const postReleaseInput=z.object({expectedVersion:z.number().int().positive(),releaseId:uuid,
 evidenceId:uuid,outcome:z.enum(['passed','failed','inconclusive']),reason:z.string().trim().min(1).max(2000)}).strict();
const result=z.object({id:uuid,workOrderId:uuid,version:z.number().int().positive()});
export async function recordPostReleaseInspection(pool:Database,scope:Scope,key:string,orderId:string,raw:z.infer<typeof postReleaseInput>){
 const body=postReleaseInput.parse(raw),id=randomUUID();
 let grant:{id:string;grant_revision:number};
 return runStaffCommand(pool,{scope,commandId:key,operation:'vehicle.post-release-inspected',targetAggregateId:orderId,
  payload:body,responseSchema:result,lockSerializationRoots:c=>lockWorkOrderRoot(c,scope,orderId),
  authorize:async(c,m)=>{
   if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
   const g=await c.query("SELECT public.lock_g2_grant('work-order.inspect-post-release',current_setting('app.actor_id')::uuid) AS value");
   const parsed=z.object({id:uuid,grant_revision:z.number().int().positive()}).safeParse(g.rows[0]?.value);
   if(!parsed.success)throw new ApiError(403,'POST_RELEASE_GRANT_REQUIRED','Current post-release inspection authority is required.');
   grant=parsed.data;
   const role=await c.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2
    AND staff_user_id=$3 AND state='active' AND role_code IN ('head-service-centre','quality-inspector') LIMIT 1`,
    [scope.organisationId,scope.siteId,scope.actorId]);
   if(!role.rowCount)throw new ApiError(403,'POST_RELEASE_ROLE_REQUIRED','The Head or eligible independent inspector must review release.');
  },
  apply:async c=>{
   const args=[scope.organisationId,scope.siteId,orderId];
   const work=await c.query('SELECT version FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args);
   if(!work.rowCount)throw new ApiError(404,'NOT_FOUND','Work order not found.');
   if(work.rows[0].version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the work order.');
   const release=await c.query(`SELECT r.*,p.head_inspection_revision_id FROM public.vehicle_technical_release_decisions r
    JOIN public.vehicle_technical_policy_packages p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id AND p.id=r.policy_id
    WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.work_order_id=$3 AND r.id=$4 AND p.state='approved'`,[...args,body.releaseId]);
   const r=release.rows[0];
   if(!r?.head_inspection_revision_id||!r.collection_zone_reference)throw new ApiError(409,'RELEASE_REQUIRED','A current release and collection-zone record are required.');
   const prior=await c.query(`SELECT work_order_version FROM public.vehicle_post_release_inspections
    WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND release_id=$4 ORDER BY work_order_version DESC LIMIT 1`,[...args,body.releaseId]);
   if(body.expectedVersion!==(prior.rowCount?prior.rows[0].work_order_version+1:r.work_order_version+1))
    throw new ApiError(409,'RELEASE_STALE','The release is no longer current.');
   const doc=await c.query('SELECT public.lock_effective_vehicle_policy_document($1) AS current',[r.head_inspection_revision_id]);
   if(doc.rows[0]?.current!==true)throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','The post-release inspection list is not effective.');
   const independent=await c.query(`SELECT 1 FROM public.work_order_task_work_entries WHERE organisation_id=$1 AND site_id=$2
    AND work_order_id=$3 AND actor_user_id=$4 UNION ALL SELECT 1 WHERE $4::uuid=$5::uuid
    UNION ALL SELECT 1 FROM public.vehicle_technical_completion_decisions WHERE organisation_id=$1 AND site_id=$2
      AND work_order_id=$3 AND signed_by=$4 LIMIT 1`,[...args,scope.actorId,r.released_by]);
   if(independent.rowCount)throw new ApiError(403,'INDEPENDENT_INSPECTOR_REQUIRED','A participant cannot inspect their own released work.');
   const evidence=await c.query(`SELECT 1 FROM public.evidence_records e
    JOIN public.work_order_evidence_links l ON l.organisation_id=e.organisation_id AND l.site_id=e.site_id AND l.evidence_id=e.id
    JOIN LATERAL (SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a WHERE a.organisation_id=e.organisation_id
     AND a.site_id=e.site_id AND a.evidence_id=e.id ORDER BY attempt_no DESC LIMIT 1) scan ON true
    WHERE e.organisation_id=$1 AND e.site_id=$2 AND l.work_order_id=$3 AND e.id=$4 AND e.scan_state='accepted'
     AND e.accepted_key IS NOT NULL AND scan.verdict='clean' AND scan.scanned_sha256=e.sha256`,[...args,body.evidenceId]);
   if(!evidence.rowCount)throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted work-order inspection evidence is required.');
   const holds=await c.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
    AND NOT EXISTS(SELECT 1 FROM public.work_order_hold_resolutions x WHERE x.organisation_id=h.organisation_id
     AND x.site_id=h.site_id AND x.work_order_id=h.work_order_id AND x.hold_id=h.id) LIMIT 1`,args);
   if(holds.rowCount&&body.outcome==='passed')throw new ApiError(409,'SAFETY_HOLD_OPEN','Resolve safety holds before passing inspection.');
   await c.query(`INSERT INTO public.vehicle_post_release_inspections
    (id,organisation_id,site_id,work_order_id,release_id,policy_id,instruction_revision_id,work_order_version,outcome,evidence_id,actor_id,grant_id,grant_revision,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [id,...args,body.releaseId,r.policy_id,r.head_inspection_revision_id,body.expectedVersion,body.outcome,body.evidenceId,scope.actorId,grant.id,grant.grant_revision,body.reason]);
   await c.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args);
   return {aggregateId:orderId,aggregateType:'work-order',version:body.expectedVersion+1,previous:{version:body.expectedVersion},
    next:{id,workOrderId:orderId,version:body.expectedVersion+1},reason:body.reason};
  },project:async(_c,m)=>result.parse(m.next)});
}
