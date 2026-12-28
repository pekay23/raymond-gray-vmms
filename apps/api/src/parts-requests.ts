import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { ApiError,notFound } from './errors.js';
import { lockWorkOrderRoot,runStaffCommand } from './commands.js';
import { currentAssignment } from './work-order-task-activity.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';

const text=(min:number,max:number)=>z.string().trim().min(min).max(max);
export const partsRequestInput=z.object({
 expectedWorkPlanRevisionId:uuid,expectedAssignmentRevision:z.number().int().positive(),
 partName:text(2,160),manufacturer:text(1,120).nullable(),partNumber:text(1,120).nullable(),
 specifications:text(5,3000),fitmentNotes:text(5,1500),quantity:z.number().int().min(1).max(10000),
 unit:z.enum(['piece','set','pack']),urgency:z.enum(['normal','urgent']),reason:text(5,1500),
 photoIds:z.array(uuid).max(4).refine(ids=>new Set(ids).size===ids.length,'Choose each photo only once.'),
}).strict();
export const partsUpdateInput=z.object({
 expectedRevision:z.number().int().positive(),status:z.enum(['sourcing','backordered','needs-clarification']),note:text(5,1500),
}).strict();
const instant=z.union([z.date(),z.iso.datetime({offset:true})]).transform(v=>v instanceof Date?v.toISOString():v);
export const partsRequestView=z.object({
 id:uuid,workOrderId:uuid,workOrderReference:z.string(),taskId:uuid,taskReference:z.string(),taskTitle:z.string(),
 vehicleLabel:z.string(),vin:z.string(),requestedBy:z.string(),createdAt:instant,
 partName:z.string(),manufacturer:z.string().nullable(),partNumber:z.string().nullable(),
 specifications:z.string(),fitmentNotes:z.string(),quantity:z.number().int(),unit:z.string(),urgency:z.string(),reason:z.string(),
 revision:z.number().int().positive(),status:z.string(),
 updates:z.array(z.object({status:z.string(),note:z.string(),recordedBy:z.string(),recordedAt:instant})),
 photos:z.array(z.object({id:uuid,name:z.string(),mediaType:z.string()})),
});
const listView=z.object({items:z.array(partsRequestView),page:z.number().int().positive(),totalPages:z.number().int().nonnegative()});

const readers=['system-administrator','head-service-centre','parts-inventory','parts-logistics','ev-team-lead','ice-team-lead','supervisor',
 'service-advisor','quality-inspector','warranty-customer-support'];
async function requireRole(client:PoolClient,s:Scope,roles:string[]) {
 const r=await client.query(`SELECT 1 FROM public.staff_role_placements p
  JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
  WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
    AND p.role_code=ANY($4::text[]) LIMIT 1`,[s.organisationId,s.siteId,s.actorId,roles]);
 if(!r.rowCount) throw new ApiError(403,'PARTS_ROLE_REQUIRED','Your current role cannot access this parts workflow.');
}
const projection=`
 SELECT p.id,p.work_order_id AS "workOrderId",w.reference AS "workOrderReference",
 p.task_id AS "taskId",'T'||lpad(t.ordinal::text,2,'0') AS "taskReference",t.title AS "taskTitle",
 concat_ws(' ',v.make,v.model,v.variant) AS "vehicleLabel",v.vin,u.display_name AS "requestedBy",
 p.created_at AS "createdAt",p.part_name AS "partName",p.manufacturer,p.part_number AS "partNumber",
 p.specifications,p.fitment_notes AS "fitmentNotes",p.quantity,p.unit,p.urgency,p.reason,
 coalesce(latest.revision,1) AS revision,coalesce(latest.status,'requested') AS status,
 coalesce((SELECT jsonb_agg(jsonb_build_object('status',x.status,'note',x.note,'recordedBy',su.display_name,
   'recordedAt',x.recorded_at) ORDER BY x.revision)
   FROM public.parts_request_updates x JOIN public.staff_users su ON su.id=x.recorded_by
   WHERE x.organisation_id=p.organisation_id AND x.site_id=p.site_id AND x.request_id=p.id),'[]'::jsonb) AS updates,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',e.display_name,'mediaType',e.media_type) ORDER BY e.id)
   FROM public.parts_request_photos ph JOIN public.evidence_records e
   ON e.organisation_id=ph.organisation_id AND e.site_id=ph.site_id AND e.id=ph.evidence_id
   WHERE ph.organisation_id=p.organisation_id AND ph.site_id=p.site_id AND ph.request_id=p.id),'[]'::jsonb) AS photos
 FROM public.parts_requests p
 JOIN public.work_orders w ON w.organisation_id=p.organisation_id AND w.site_id=p.site_id AND w.id=p.work_order_id
 JOIN public.tasks t ON t.organisation_id=p.organisation_id AND t.site_id=p.site_id AND t.work_order_id=p.work_order_id AND t.id=p.task_id
 JOIN public.vehicles v ON v.organisation_id=w.organisation_id AND v.id=w.vehicle_id
 JOIN public.staff_users u ON u.id=p.requested_by
 LEFT JOIN LATERAL (SELECT revision,status FROM public.parts_request_updates x
   WHERE x.organisation_id=p.organisation_id AND x.site_id=p.site_id AND x.request_id=p.id
   ORDER BY revision DESC LIMIT 1) latest ON true
 WHERE p.organisation_id=$1 AND p.site_id=$2`;
async function one(client:PoolClient,s:Scope,id:string) {
 const r=await client.query(projection+' AND p.id=$3',[s.organisationId,s.siteId,id]);
 if(!r.rowCount) notFound();
 return partsRequestView.parse(r.rows[0]);
}
export async function readPartsRequests(db:Database,s:Scope,requestId:string,page:number,orderId?:string,taskId?:string) {
 return scoped(db,s,async client=>{
  await requireActiveReadMembership(client,s);
  if(taskId&&orderId) await currentAssignment(client,s,orderId,taskId);
  else await requireRole(client,s,readers);
  const params=[s.organisationId,s.siteId,orderId??null,taskId??null];
  const filter=' AND ($3::uuid IS NULL OR p.work_order_id=$3) AND ($4::uuid IS NULL OR p.task_id=$4)';
  const count=await client.query('SELECT count(*)::int AS n FROM public.parts_requests p WHERE p.organisation_id=$1 AND p.site_id=$2'+filter,params);
  const total=Number(count.rows[0].n),totalPages=Math.ceil(total/25),effective=Math.min(page,Math.max(totalPages,1));
  const rows=await client.query(projection+filter+' ORDER BY p.created_at DESC,p.id DESC OFFSET $5 LIMIT 25',[...params,(effective-1)*25]);
  await recordSensitiveRead(client,s,'parts-requests-read-prepared',rows.rowCount??0,requestId);
  return listView.parse({items:rows.rows,page:effective,totalPages});
 });
}
export async function createPartsRequest(db:Database,s:Scope,key:string,orderId:string,taskId:string,input:z.infer<typeof partsRequestInput>) {
 const id=randomUUID();
 return runStaffCommand(db,{
  scope:s,commandId:key,operation:'parts.requested',targetAggregateId:taskId,payload:input,responseSchema:partsRequestView,
  lockSerializationRoots:c=>lockWorkOrderRoot(c,s,orderId),
  authorize:async(c,m)=>{
   if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Your site access is read-only.');
   const current=await currentAssignment(c,s,orderId,taskId);
   if(current.workPlanRevisionId!==input.expectedWorkPlanRevisionId||current.assignmentRevision!==input.expectedAssignmentRevision)
    throw new ApiError(409,'STALE_TASK_ASSIGNMENT','This assignment changed. Refresh your tasks before requesting parts.');
  },
  apply:async c=>{
   for(const photo of input.photoIds){
    const image=await c.query(`SELECT e.id,e.media_type FROM public.evidence_records e
      JOIN public.evidence_scan_attempts a ON a.organisation_id=e.organisation_id AND a.site_id=e.site_id AND a.evidence_id=e.id
      WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.id=$3 AND e.created_by=$4
        AND e.purpose_kind='work-order' AND e.target_id=$5 AND e.scan_state='accepted'
        AND e.accepted_key IS NOT NULL AND e.media_type IN ('image/jpeg','image/png','image/webp')
        AND a.attempt_no=(SELECT max(b.attempt_no) FROM public.evidence_scan_attempts b
          WHERE b.organisation_id=e.organisation_id AND b.site_id=e.site_id AND b.evidence_id=e.id)
        AND a.verdict='clean' AND a.scanned_sha256=e.sha256
        AND EXISTS(SELECT 1 FROM public.work_order_task_evidence_intents i
          WHERE i.organisation_id=e.organisation_id AND i.site_id=e.site_id AND i.upload_intent_id=e.upload_intent_id
            AND i.work_order_id=$5 AND i.task_id=$6 AND i.work_plan_revision_id=$7
            AND i.assignment_revision=$8 AND i.created_by=$4)`,
     [s.organisationId,s.siteId,photo,s.actorId,orderId,taskId,input.expectedWorkPlanRevisionId,input.expectedAssignmentRevision]);
    if(!image.rowCount) throw new ApiError(409,'PART_PHOTO_NOT_READY','Choose a security-checked image uploaded for this assignment.');
    const linked=await c.query('SELECT 1 FROM public.work_order_task_evidence_links WHERE organisation_id=$1 AND site_id=$2 AND evidence_id=$3',
      [s.organisationId,s.siteId,photo]);
    if(!linked.rowCount) await c.query('SELECT public.attach_work_order_task_evidence($1,$2,$3,$4,$5)',
      [orderId,taskId,input.expectedWorkPlanRevisionId,input.expectedAssignmentRevision,photo]);
   }
   await c.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'parts-request')",
     [id,s.organisationId,s.siteId]);
   await c.query(`INSERT INTO public.parts_requests(id,organisation_id,site_id,work_order_id,task_id,work_plan_revision_id,
     assignment_revision,requested_by,part_name,manufacturer,part_number,specifications,fitment_notes,quantity,unit,urgency,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [id,s.organisationId,s.siteId,orderId,taskId,input.expectedWorkPlanRevisionId,input.expectedAssignmentRevision,s.actorId,
     input.partName,input.manufacturer,input.partNumber,input.specifications,input.fitmentNotes,input.quantity,input.unit,input.urgency,input.reason]);
   for(const photo of input.photoIds) await c.query(`INSERT INTO public.parts_request_photos
     (organisation_id,site_id,request_id,work_order_id,task_id,evidence_id) VALUES($1,$2,$3,$4,$5,$6)`,
     [s.organisationId,s.siteId,id,orderId,taskId,photo]);
   return {aggregateId:id,aggregateType:'parts-request',version:1,previous:null,next:{requestId:id,workOrderId:orderId,taskId,status:'requested'},reason:input.reason};
  },
  project:c=>one(c,s,id),
 });
}
export async function updatePartsRequest(db:Database,s:Scope,key:string,id:string,input:z.infer<typeof partsUpdateInput>) {
 return runStaffCommand(db,{
  scope:s,commandId:key,operation:'parts.sourcing-updated',targetAggregateId:id,payload:input,responseSchema:partsRequestView,
  lockSerializationRoots:async c=>{
   const r=await c.query('SELECT work_order_id FROM public.parts_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[s.organisationId,s.siteId,id]);
   if(!r.rowCount) notFound();
   await lockWorkOrderRoot(c,s,r.rows[0].work_order_id);
  },
  authorize:async(c,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Your site access is read-only.');await requireRole(c,s,['parts-inventory','parts-logistics']);},
  apply:async c=>{
   const current=await one(c,s,id);
   if(current.revision!==input.expectedRevision) throw new ApiError(409,'STALE_VERSION','This request changed. Refresh before recording an update.');
   const revision=current.revision+1;
   await c.query(`INSERT INTO public.parts_request_updates(organisation_id,site_id,request_id,revision,status,note,recorded_by)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,[s.organisationId,s.siteId,id,revision,input.status,input.note,s.actorId]);
   return {aggregateId:id,aggregateType:'parts-request',version:revision,previous:{status:current.status},next:{status:input.status},reason:input.note};
  },
  project:c=>one(c,s,id),
 });
}
