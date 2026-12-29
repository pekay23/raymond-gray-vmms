import {z} from 'zod';
import {scoped,uuid,type Database,type Scope} from './db.js';
import {ApiError} from './errors.js';
import {requireWorkOrderReadAccessInTransaction} from './work-order-access.js';
import {recordSensitiveRead} from './sensitive-read-audit.js';

export const g2ReviewQueueSchema=z.object({
 enabled:z.boolean(),
 items:z.array(z.object({id:uuid,reference:z.string(),stage:z.enum(['technical','price','dispatch','hv-issue','hv-review','hv-manage'])})),
 hasMore:z.boolean(),
}).strict();

/** A discovery list only. Each decision rechecks its full authority and evidence. */
export async function readG2ReviewQueue(db:Database,s:Scope,requestId:string,page:number) {
 const offset=(z.number().int().min(1).max(10000).parse(page)-1)*25;
 return scoped(db,s,async c=>{
  const membership=await c.query('SELECT public.lock_membership($1,$2) AS can_write',[s.actorId,s.siteId]);
  if(membership.rows[0]?.can_write==null)throw new ApiError(403,'SITE_FORBIDDEN','Active site membership required.');
  await requireWorkOrderReadAccessInTransaction(c,s);
  if(!membership.rows[0].can_write)return {enabled:false,items:[],hasMore:false};
  const grants=await c.query(`SELECT
   public.lock_g2_grant('work-order.review-technical-scope',$1) IS NOT NULL AS technical,
   public.lock_g2_grant('work-order.review-scope-price',$1) IS NOT NULL AS price,
   public.lock_g2_grant('work-order.dispatch-authorized-scope',$1) IS NOT NULL AS dispatch,
   public.lock_hv_permit_grant('hv.permit.issue',$1) IS NOT NULL AS hv_issue,
   public.lock_hv_permit_grant('hv.permit.review',$1) IS NOT NULL AS hv_review,
   (public.lock_hv_permit_grant('hv.permit.revoke',$1) IS NOT NULL OR
    public.lock_hv_permit_grant('hv.permit.suspend',$1) IS NOT NULL) AS hv_manage`,[s.actorId]);
  const g=grants.rows[0];
  if(!g.technical&&!g.price&&!g.dispatch&&!g.hv_issue&&!g.hv_review&&!g.hv_manage)return {enabled:false,items:[],hasMore:false};
  const rows=await c.query(`WITH latest AS (
    SELECT DISTINCT ON (work_order_id) * FROM public.work_order_scope_revisions
    WHERE organisation_id=$1 AND site_id=$2 ORDER BY work_order_id,revision DESC
   ), pending AS (
    SELECT w.id,w.reference,CASE
     WHEN review.id IS NULL AND w.version=p.source_work_order_version+1
       AND p.prepared_by<>$3 AND response.actor_id<>$3 AND $4::boolean THEN 'technical'
     WHEN review.id IS NOT NULL AND price.id IS NULL AND w.version=p.source_work_order_version+2
       AND review.reviewer_id<>$3 AND p.prepared_by<>$3 AND response.actor_id<>$3 AND $5::boolean THEN 'price'
     WHEN review.id IS NOT NULL AND price.id IS NOT NULL AND w.version=p.source_work_order_version+3
       AND policy.g2_requirements->>'highVoltage'='true' AND permit.state='proposed'
       AND permit.actor_id<>$3 AND $9::boolean THEN 'hv-review'
     WHEN review.id IS NOT NULL AND price.id IS NOT NULL AND w.version=p.source_work_order_version+3
       AND policy.g2_requirements->>'highVoltage'='true' AND permit.state='issued'
       AND (permit.payload->>'validUntil')::timestamptz<=clock_timestamp() AND $10::boolean THEN 'hv-manage'
     WHEN review.id IS NOT NULL AND price.id IS NOT NULL AND w.version=p.source_work_order_version+3
       AND policy.g2_requirements->>'highVoltage'='true' AND coalesce(permit.state,'') NOT IN ('proposed','issued')
       AND $8::boolean THEN 'hv-issue'
     WHEN review.id IS NOT NULL AND price.id IS NOT NULL AND w.version=p.source_work_order_version+3
       AND (coalesce(policy.g2_requirements->>'highVoltage','false')='false' OR
        (permit.state='issued' AND (permit.payload->>'validUntil')::timestamptz>clock_timestamp()))
       AND $6::boolean THEN 'dispatch' END AS stage
    FROM latest p JOIN public.work_orders w ON w.organisation_id=p.organisation_id
      AND w.site_id=p.site_id AND w.id=p.work_order_id
    JOIN public.work_order_scope_payer_responses response ON response.organisation_id=p.organisation_id
      AND response.site_id=p.site_id AND response.work_order_id=p.work_order_id AND response.scope_revision_id=p.id
      AND response.decision='approved' AND response.scope_digest=p.scope_digest AND response.payer_party_id=w.client_party_id
    LEFT JOIN public.work_order_technical_scope_reviews review ON review.organisation_id=p.organisation_id
      AND review.site_id=p.site_id AND review.work_order_id=p.work_order_id AND review.scope_revision_id=p.id
    LEFT JOIN public.vehicle_technical_policy_packages policy ON policy.organisation_id=p.organisation_id
      AND policy.site_id=p.site_id AND policy.id=review.policy_id
    LEFT JOIN LATERAL (SELECT h.state,h.actor_id,h.payload FROM public.hv_permit_history h
      WHERE h.organisation_id=p.organisation_id AND h.site_id=p.site_id AND h.work_order_id=p.work_order_id
       AND h.kind='permit' AND h.payload->>'scopeRevisionId'=p.id::text
       AND NOT EXISTS(SELECT 1 FROM public.hv_permit_history n WHERE n.organisation_id=h.organisation_id
        AND n.site_id=h.site_id AND n.aggregate_id=h.aggregate_id AND n.revision>h.revision)
      ORDER BY h.recorded_at DESC LIMIT 1) permit ON true
    LEFT JOIN public.work_order_g2_decisions price ON price.organisation_id=p.organisation_id
      AND price.site_id=p.site_id AND price.work_order_id=p.work_order_id AND price.scope_revision_id=p.id AND price.stage='price'
    WHERE p.requested_kind IN ('diagnosis','repair')
   ) SELECT id,reference,stage FROM pending WHERE stage IS NOT NULL ORDER BY reference,id LIMIT 26 OFFSET $7`,
   [s.organisationId,s.siteId,s.actorId,g.technical,g.price,g.dispatch,offset,g.hv_issue,g.hv_review,g.hv_manage]);
  const items=rows.rows.slice(0,25);
  await recordSensitiveRead(c,s,'work-order-scope-proposals-read-prepared',items.length,requestId);
  return g2ReviewQueueSchema.parse({enabled:true,items,hasMore:rows.rows.length>25});
 });
}
