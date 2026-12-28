import {z} from 'zod';
import {scoped,type Database,type Scope,uuid} from './db.js';
import {requireWorkOrderReadAccessInTransaction} from './work-order-access.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';

const relatedItem=z.object({id:uuid,reference:z.string(),openedAt:z.string(),openHoldCount:z.number().int().nonnegative()}).strict();
export const relatedWorkSchema=z.object({items:z.array(relatedItem),hasMore:z.boolean()}).strict();

/** Intake context only. A missing handover is not a technical status or permission. */
export async function readVehicleRelatedWork(pool:Database,scope:Scope,vehicleId:string,requestId:string){
 uuid.parse(vehicleId);
 return scoped(pool,scope,async c=>{
  await requireActiveReadMembership(c,scope);
  await requireWorkOrderReadAccessInTransaction(c,scope);
  const result=await c.query(`SELECT w.id,w.reference,w.created_at AS "openedAt",
    (SELECT count(*)::int FROM public.holds h WHERE h.organisation_id=w.organisation_id
      AND h.site_id=w.site_id AND h.work_order_id=w.id AND NOT EXISTS (
       SELECT 1 FROM public.work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
        AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id)) AS "openHoldCount"
   FROM public.work_orders w
   WHERE w.organisation_id=$1 AND w.site_id=$2 AND w.vehicle_id=$3
    AND NOT EXISTS(SELECT 1 FROM public.vehicle_g5_handover_decisions h WHERE h.organisation_id=w.organisation_id
      AND h.site_id=w.site_id AND h.work_order_id=w.id)
   ORDER BY w.created_at DESC,w.id DESC LIMIT 6`,[scope.organisationId,scope.siteId,vehicleId]);
  const items=result.rows.slice(0,5).map(row=>({...row,openedAt:row.openedAt instanceof Date?row.openedAt.toISOString():row.openedAt}));
  await recordSensitiveRead(c,scope,'work-order-queue-read-prepared',items.length,requestId);
  return relatedWorkSchema.parse({items,hasMore:result.rows.length>5});
 });
}
