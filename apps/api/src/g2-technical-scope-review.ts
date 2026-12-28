import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { scoped, uuid, type Database, type Scope } from './db.js';
import { ApiError, notFound } from './errors.js';
import { recordSensitiveRead } from './sensitive-read-audit.js';
import { vehicleTaskClass } from './vehicle-task-class.js';
import { matchesQualificationScope } from './work-order-completion-readiness.js';
import { g2RequirementsSchema,matchesG2Vehicle } from './vehicle-technical-policy.js';
import type { PoolClient } from 'pg';
import { requireWorkOrderReadAccess } from './work-order-access.js';

export const technicalScopeReviewInput = z.object({
  expectedVersion:z.number().int().positive(), scopeRevisionId:uuid,
  scopeDigest:z.string().regex(/^[0-9a-f]{64}$/), policyId:uuid,
  reason:z.string().trim().min(1).max(2000),
}).strict();
const resultSchema=z.object({id:uuid,workOrderId:uuid,version:z.number().int().positive()}).strict();
const grantSchema=z.object({id:uuid,grant_revision:z.number().int().positive()});
const qualificationSchema=z.object({id:uuid,qualification_revision:z.number().int().positive(),
  powertrain_classes:z.array(z.string()),vehicle_models:z.array(z.string()),task_classes:z.array(z.string()),
  restrictions:z.array(z.unknown())});

async function reviewGrant(client:PoolClient) {
  const r=await client.query(`SELECT public.lock_g2_grant('work-order.review-technical-scope',current_setting('app.actor_id')::uuid) AS grant`);
  const parsed=grantSchema.safeParse(r.rows[0]?.grant);
  if(!parsed.success)throw new ApiError(403,'G2_REVIEW_GRANT_REQUIRED','Current technical scope review authority is required.');
  return parsed.data;
}
export async function currentPolicy(client:PoolClient,scope:Scope,policyId:string,taskClass:string) {
  const r=await client.query('SELECT public.lock_approved_vehicle_closeout_policy($1,$2) AS policy',[policyId,taskClass]);
  const parsed=z.object({instruction_revision_id:uuid,inspection_schedule_revision_id:uuid.nullable(),
    required_qualification_code:z.string(),head_inspection_revision_id:uuid.nullable(),evidence_id:uuid,g2_requirements:z.unknown()}).safeParse(r.rows[0]?.policy);
  if(!parsed.success)throw new ApiError(409,'G2_POLICY_REQUIRED','An approved policy for this service class is required.');
  const p=parsed.data;
  if(taskClass==='repair'&&(!p.head_inspection_revision_id||[p.instruction_revision_id,p.inspection_schedule_revision_id].includes(p.head_inspection_revision_id)))throw new ApiError(409,'HEAD_INSPECTION_POLICY_REQUIRED','A separate controlled post-release inspection list is required.');
  for(const id of [p.instruction_revision_id,p.inspection_schedule_revision_id,p.head_inspection_revision_id].filter((v):v is string=>v!==null)){
    const d=await client.query('SELECT public.lock_effective_vehicle_policy_document($1) AS current',[id]);
    if(d.rows[0]?.current!==true)throw new ApiError(409,'INSTRUCTION_NOT_EFFECTIVE','Controlled instructions must be effective.');
  }
  const evidence=await client.query(`SELECT 1 FROM public.evidence_records e
    JOIN LATERAL (SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a
      WHERE a.organisation_id=e.organisation_id AND a.site_id=e.site_id AND a.evidence_id=e.id
      ORDER BY attempt_no DESC LIMIT 1) scan ON true
    WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.id=$3 AND e.scan_state='accepted'
      AND e.accepted_key IS NOT NULL AND scan.verdict='clean' AND scan.scanned_sha256=e.sha256`,
    [scope.organisationId,scope.siteId,p.evidence_id]);
  if(!evidence.rowCount)throw new ApiError(409,'POLICY_EVIDENCE_REQUIRED','Accepted policy evidence is required.');
  return p;
}

export async function recordTechnicalScopeReview(pool:Database,scope:Scope,key:string,orderId:string,
  body:z.infer<typeof technicalScopeReviewInput>) {
  let authority:z.infer<typeof grantSchema>;
  return runStaffCommand(pool,{scope,commandId:key,operation:'work-order.g2-technical-review',
    targetAggregateId:orderId,payload:body,responseSchema:resultSchema,
    lockSerializationRoots:client=>lockWorkOrderRoot(client,scope,orderId),
    authorize:async(client,membership)=>{
      if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
      authority=await reviewGrant(client);
    },
    apply:async client=>{
      const args=[scope.organisationId,scope.siteId,orderId];
      const order=await client.query(`SELECT w.version,w.service_kind,w.powertrain_class,w.client_party_id,v.make,v.model,v.variant
        FROM public.work_orders w JOIN public.vehicles v ON v.id=w.vehicle_id AND v.organisation_id=w.organisation_id
        WHERE w.organisation_id=$1 AND w.site_id=$2 AND w.id=$3`,args);
      if(!order.rowCount)notFound();
      const w=order.rows[0];
      if(w.version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the work order.');
      const taskClass=vehicleTaskClass(w.service_kind);
      if(!taskClass)throw new ApiError(409,'G2_POLICY_REQUIRED','This service has no supported technical policy class.');
      const proposal=await client.query(`SELECT p.id,p.scope_digest,p.requested_kind,p.source_work_order_version,
          p.prepared_by,p.estimate_minor_units,r.id AS response_id,r.decision,r.actor_id,
          r.scope_digest AS response_digest,r.payer_party_id
        FROM public.work_order_scope_revisions p
        JOIN public.work_order_scope_payer_responses r ON r.organisation_id=p.organisation_id
          AND r.site_id=p.site_id AND r.work_order_id=p.work_order_id AND r.scope_revision_id=p.id
        WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.work_order_id=$3
        ORDER BY p.revision DESC LIMIT 1`,args);
      // The latest proposal must have its own response, with no intervening work-order changes.
      const latest=await client.query(`SELECT id FROM public.work_order_scope_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 ORDER BY revision DESC LIMIT 1`,args);
      const p=proposal.rows[0];
      if(!p||p.id!==latest.rows[0]?.id||p.id!==body.scopeRevisionId||p.scope_digest!==body.scopeDigest||
        p.decision!=='approved'||p.response_digest!==p.scope_digest||p.payer_party_id!==w.client_party_id||
        p.source_work_order_version+1!==w.version)
        throw new ApiError(409,'G2_PAYER_SCOPE_REQUIRED','A current approved payer response to this exact scope is required.');
      if(p.requested_kind==='repair'&&(!p.estimate_minor_units||BigInt(p.estimate_minor_units)<=0n))
        throw new ApiError(409,'G2_ESTIMATE_REQUIRED','Repair scope requires its approved estimate.');
      const tasks=await client.query(`SELECT t.state FROM public.work_order_scope_revision_tasks link
        JOIN public.tasks t ON t.organisation_id=link.organisation_id AND t.site_id=link.site_id
          AND t.work_order_id=link.work_order_id AND t.id=link.task_id
        WHERE link.organisation_id=$1 AND link.site_id=$2 AND link.work_order_id=$3 AND link.scope_revision_id=$4`,
        [...args,p.id]);
      if(!tasks.rowCount||tasks.rows.some(t=>t.state!=='planned'))
        throw new ApiError(409,'G2_SCOPE_TASKS_CHANGED','The proposed tasks must still be current.');
      if(p.prepared_by===scope.actorId||p.actor_id===scope.actorId)
        throw new ApiError(409,'INDEPENDENT_REVIEW_REQUIRED','A separate technical reviewer is required.');
      const prior=await client.query(`SELECT 1 FROM public.work_order_technical_scope_reviews
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND scope_revision_id=$4`,[...args,p.id]);
      if(prior.rowCount)throw new ApiError(409,'G2_REVIEW_EXISTS','This scope already has a technical review.');
      const applicableClass=p.requested_kind==='diagnosis'?'diagnostic':taskClass;
      const policy=await currentPolicy(client,scope,body.policyId,applicableClass);
      const requirements=g2RequirementsSchema.safeParse(policy.g2_requirements);
      if(!requirements.success||requirements.data.highVoltage&&requirements.data.hvQualificationCode===policy.required_qualification_code)throw new ApiError(409,'G2_REQUIREMENTS_REQUIRED','The approved policy must define G2 requirements.');
      if(!matchesG2Vehicle(requirements.data,{make:w.make,model:w.model,variant:w.variant,powertrain:w.powertrain_class}))
        throw new ApiError(409,'G2_VEHICLE_POLICY_REQUIRED','The approved instructions must cover this exact vehicle variant.');
      const locked=await client.query('SELECT public.lock_g2_qualification($1,$2) AS qualification',
        [scope.actorId,policy.required_qualification_code]);
      const q=qualificationSchema.extend({systems:z.array(z.string())}).safeParse(locked.rows[0]?.qualification);
      if(!q.success||!matchesQualificationScope({powertrains:q.data.powertrain_classes,models:q.data.vehicle_models,
        classes:q.data.task_classes,restrictions:q.data.restrictions},{powertrain:w.powertrain_class,model:w.model},applicableClass))
        throw new ApiError(403,'G2_QUALIFICATION_REQUIRED','A current qualification matching this vehicle and service is required.');
      if(!requirements.data.systems.every(system=>q.data.systems.includes(system)))
        throw new ApiError(403,'G2_QUALIFICATION_REQUIRED','The reviewer must be qualified for the required systems.');
      if(requirements.data.highVoltage){
        const hv=await client.query('SELECT public.lock_g2_qualification($1,$2) AS qualification',
          [scope.actorId,requirements.data.hvQualificationCode]);
        const parsed=qualificationSchema.extend({systems:z.array(z.string())}).safeParse(hv.rows[0]?.qualification);
        if(!parsed.success||!matchesQualificationScope({powertrains:parsed.data.powertrain_classes,models:parsed.data.vehicle_models,
          classes:parsed.data.task_classes,restrictions:parsed.data.restrictions},{powertrain:w.powertrain_class,model:w.model},applicableClass)||
          !requirements.data.systems.every(system=>parsed.data.systems.includes(system)))
          throw new ApiError(403,'G2_HV_QUALIFICATION_REQUIRED','A current high-voltage qualification is required.');
      }
      const id=randomUUID();
      await client.query(`INSERT INTO public.work_order_technical_scope_reviews
        (id,organisation_id,site_id,work_order_id,scope_revision_id,payer_response_id,scope_digest,policy_id,
         reviewer_id,grant_id,grant_revision,qualification_id,qualification_revision,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id,...args,p.id,p.response_id,p.scope_digest,body.policyId,scope.actorId,authority.id,authority.grant_revision,
        q.data.id,q.data.qualification_revision,body.reason]);
      await client.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args);
      const next={id,workOrderId:orderId,version:w.version+1};
      return {aggregateId:orderId,aggregateType:'work-order',version:next.version,previous:{version:w.version},
        next:{...next,scopeRevisionId:p.id,policyId:body.policyId},reason:body.reason};
    },
    project:async(_client,m)=>resultSchema.strip().parse(m.next),
  });
}

export async function readTechnicalScopeReview(pool:Database,scope:Scope,orderId:string,requestId:string) {
  await requireWorkOrderReadAccess(pool,scope);
  return scoped(pool,scope,async client=>{
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if(membership.rows[0]?.can_write==null)throw new ApiError(403,'SITE_FORBIDDEN','Active site membership required.');
    const work=await client.query('SELECT service_kind FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
      [scope.organisationId,scope.siteId,orderId]);
    if(!work.rowCount)notFound();
    const grant=await client.query(`SELECT public.lock_g2_grant('work-order.review-technical-scope',current_setting('app.actor_id')::uuid) AS grant`);
    const canReview=membership.rows[0].can_write===true&&Boolean(grant.rows[0]?.grant);
    const taskClass=vehicleTaskClass(work.rows[0].service_kind);
    const policies=canReview&&taskClass?await client.query(`SELECT id,task_class AS "taskClass",required_qualification_code AS "qualificationCode"
      FROM public.vehicle_technical_policy_packages WHERE organisation_id=$1 AND site_id=$2 AND task_class IN ($3,'diagnostic')
      AND state='approved' ORDER BY id`,[scope.organisationId,scope.siteId,taskClass]):{rows:[]};
    const reviews=await client.query(`SELECT r.id,r.scope_revision_id AS "scopeRevisionId",u.display_name AS reviewer,
      r.created_at AS "createdAt" FROM public.work_order_technical_scope_reviews r
      JOIN public.staff_users u ON u.id=r.reviewer_id
      WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.work_order_id=$3 ORDER BY r.created_at DESC LIMIT 50`,
      [scope.organisationId,scope.siteId,orderId]);
    await recordSensitiveRead(client,scope,'work-order-scope-proposals-read-prepared',reviews.rowCount??0,requestId);
    return {canReview,policies:policies.rows,reviews:reviews.rows};
  });
}
