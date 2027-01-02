import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {lockWorkOrderRoot,runStaffCommand} from './commands.js';
import {scoped,uuid,type Database,type Scope} from './db.js';
import {ApiError,notFound} from './errors.js';
import {currentPolicy} from './g2-technical-scope-review.js';
import {g2RequirementsSchema,matchesG2Vehicle} from './vehicle-technical-policy.js';
import {matchesQualificationScope} from './work-order-completion-readiness.js';
import {requireWorkOrderReadAccess} from './work-order-access.js';
import {recordSensitiveRead} from './sensitive-read-audit.js';
import {vehicleTaskClass} from './vehicle-task-class.js';
import {assertHvPermit,recordHvPermit,type HvPermitDependencies,type LoadPermitContext} from './hv-permit-records.js';


export const g2DecisionInput=z.object({
 expectedVersion:z.number().int().positive(),scopeRevisionId:uuid,scopeDigest:z.string().regex(/^[0-9a-f]{64}$/),
 reason:z.string().trim().min(1).max(2000),equipmentEvidenceId:uuid.nullable(),
 equipmentAndSafetyConfirmed:z.boolean(),
}).strict();
const result=z.object({id:uuid,workOrderId:uuid,version:z.number().int().positive()}).strict();
const grantShape=z.object({id:uuid,grant_revision:z.number().int().positive()});
const qualShape=z.object({id:uuid,qualification_revision:z.number().int().positive(),powertrain_classes:z.array(z.string()),
 vehicle_models:z.array(z.string()),task_classes:z.array(z.string()),systems:z.array(z.string()),restrictions:z.array(z.unknown())});
const snapshotShape=z.object({planId:uuid,policyId:uuid,technicalReviewId:uuid,
 supervisor:z.object({staffId:uuid,qualificationId:uuid,qualificationRevision:z.number().int().positive(),
  grantId:uuid,grantRevision:z.number().int().positive()}),
 tasks:z.array(z.object({taskId:uuid,staffId:uuid,assignmentRevision:z.number().int().positive(),
 qualificationId:uuid,qualificationRevision:z.number().int().positive(),
 executionGrantId:uuid,executionGrantRevision:z.number().int().positive(),
 hvQualificationId:uuid.nullable(),hvQualificationRevision:z.number().int().positive().nullable()})).min(1),
 equipmentEvidenceId:uuid.nullable(),hvPermit:z.object({id:uuid,version:z.number().int().positive()}).optional()});
type Snapshot=z.infer<typeof snapshotShape>;
const capabilities={price:'work-order.review-scope-price',dispatch:'work-order.dispatch-authorized-scope'} as const;
async function grant(c:PoolClient,s:Scope,cap:string,person=s.actorId,id:string|null=null,revision:number|null=null){
 const r=await c.query('SELECT public.lock_g2_grant($1,$2,$3,$4) AS value',[cap,person,id,revision]);
 const parsed=grantShape.safeParse(r.rows[0]?.value);
 if(!parsed.success)throw new ApiError(403,'G2_GRANT_REQUIRED','A current action-specific G2 authority grant is required.');
 return parsed.data;
}
async function active(c:PoolClient,_s:Scope,person:string) {
 const r=await c.query('SELECT public.lock_g2_active_staff($1) AS active',[person]);
 if(r.rows[0]?.active!==true)throw new ApiError(403,'G2_STAFF_INACTIVE','The recorded staff member is no longer active at this site.');
}
async function qualification(c:PoolClient,s:Scope,person:string,code:string,vehicle:{powertrain:string;model:string},taskClass:string,systems:string[]){
 await active(c,s,person);
 const r=await c.query('SELECT public.lock_g2_qualification($1,$2) AS value',[person,code]);
 const q=qualShape.safeParse(r.rows[0]?.value);
 if(!q.success||!matchesQualificationScope({powertrains:q.data.powertrain_classes,models:q.data.vehicle_models,
   classes:q.data.task_classes,restrictions:q.data.restrictions},vehicle,taskClass)||
   !systems.every(system=>q.data.systems.includes(system)))
   throw new ApiError(403,'G2_QUALIFICATION_REQUIRED','Current qualifications must cover the vehicle, task and required systems.');
 return q.data;
}
async function context(c:PoolClient,s:Scope,orderId:string,scopeId:string,digest:string) {
 const args=[s.organisationId,s.siteId,orderId];
 const r=await c.query(`SELECT w.version,w.service_kind,w.powertrain_class,w.client_party_id,v.make,v.model,v.variant,v.powertrain AS vehicle_powertrain
  FROM public.work_orders w JOIN public.vehicles v ON v.organisation_id=w.organisation_id AND v.id=w.vehicle_id
  WHERE w.organisation_id=$1 AND w.site_id=$2 AND w.id=$3`,args);
 if(!r.rowCount)notFound();
 const w=r.rows[0],serviceClass=vehicleTaskClass(w.service_kind);
 if(!serviceClass||!w.powertrain_class||w.vehicle_powertrain!==w.powertrain_class)throw new ApiError(409,'G2_POLICY_REQUIRED','A supported vehicle and service class are required.');
 const proposal=await c.query(`SELECT p.id,p.scope_digest,p.requested_kind,p.source_work_order_version,p.estimate_minor_units,
   p.estimate_currency,p.prepared_by,r.id AS response_id,r.actor_id,r.payer_party_id,r.scope_digest AS response_digest,r.decision,
   t.id AS review_id,t.policy_id,t.reviewer_id,t.grant_id,t.grant_revision,t.qualification_id,t.qualification_revision,
   t.payer_response_id AS reviewed_response_id
  FROM public.work_order_scope_revisions p
  LEFT JOIN public.work_order_scope_payer_responses r ON r.organisation_id=p.organisation_id AND r.site_id=p.site_id
    AND r.work_order_id=p.work_order_id AND r.scope_revision_id=p.id
  LEFT JOIN public.work_order_technical_scope_reviews t ON t.organisation_id=p.organisation_id AND t.site_id=p.site_id
    AND t.work_order_id=p.work_order_id AND t.scope_revision_id=p.id
  WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.work_order_id=$3 ORDER BY p.revision DESC LIMIT 1`,args);
 const p=proposal.rows[0];
 if(!p||p.id!==scopeId||p.scope_digest!==digest||p.response_digest!==digest||p.decision!=='approved'||
    p.payer_party_id!==w.client_party_id||(p.requested_kind==='repair'&&(!p.estimate_minor_units||BigInt(p.estimate_minor_units)<=0n))||
    !p.review_id||p.reviewed_response_id!==p.response_id)
  throw new ApiError(409,'G2_REVIEW_REQUIRED','The latest exact scope needs payer approval and independent technical review.');
 const taskClass=p.requested_kind==='diagnosis'?'diagnostic':serviceClass;
 const policy=await currentPolicy(c,s,p.policy_id,taskClass);
 const requirements=g2RequirementsSchema.safeParse(policy.g2_requirements);
 if(!requirements.success||requirements.data.highVoltage&&requirements.data.hvQualificationCode===policy.required_qualification_code)throw new ApiError(409,'G2_REQUIREMENTS_REQUIRED','The approved policy must explicitly specify systems, equipment and high-voltage requirements.');
 if(!matchesG2Vehicle(requirements.data,{make:w.make,model:w.model,variant:w.variant,powertrain:w.powertrain_class}))
  throw new ApiError(409,'G2_VEHICLE_POLICY_REQUIRED','The approved instructions must cover this exact vehicle variant.');
 const req=requirements.data,vehicle={powertrain:w.powertrain_class as string,model:w.model as string};
 await grant(c,s,'work-order.review-technical-scope',p.reviewer_id,p.grant_id,p.grant_revision);
 const reviewer=await qualification(c,s,p.reviewer_id,policy.required_qualification_code,vehicle,taskClass,req.systems);
 if(req.highVoltage)await qualification(c,s,p.reviewer_id,req.hvQualificationCode!,vehicle,taskClass,req.systems);
 if(reviewer.id!==p.qualification_id||reviewer.qualification_revision!==p.qualification_revision)
   throw new ApiError(409,'G2_REVIEW_STALE','The technical reviewer qualification changed. Prepare a new scope review.');
 const hold=await c.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
  AND h.severity='stop' AND NOT EXISTS(SELECT 1 FROM public.work_order_hold_resolutions x
   WHERE x.organisation_id=h.organisation_id AND x.site_id=h.site_id AND x.work_order_id=h.work_order_id AND x.hold_id=h.id) LIMIT 1`,args);
 if(hold.rowCount)throw new ApiError(409,'SAFETY_HOLD_OPEN','Resolve the stop hold before dispatch or work.');
 return {w,p,policy,req,vehicle,taskClass,args};
}
async function taskSnapshot(c:PoolClient,s:Scope,ctx:Awaited<ReturnType<typeof context>>):Promise<Omit<Snapshot,'equipmentEvidenceId'>> {
 const {p,policy,req,vehicle,taskClass,args}=ctx;
 const plan=await c.query(`SELECT plan.id,h.supervisor_user_id FROM public.work_order_work_plan_revisions plan
  JOIN public.work_order_supervisor_handoffs h ON h.organisation_id=plan.organisation_id AND h.site_id=plan.site_id
   AND h.work_order_id=plan.work_order_id AND h.work_plan_revision_id=plan.id
   AND h.lead_assignment_id=plan.lead_assignment_id AND h.powertrain_class=$5
  JOIN public.work_order_lead_assignments lead ON lead.organisation_id=plan.organisation_id AND lead.site_id=plan.site_id
   AND lead.work_order_id=plan.work_order_id AND lead.id=plan.lead_assignment_id
  JOIN public.staff_role_placements supervisor ON supervisor.organisation_id=h.organisation_id AND supervisor.site_id=h.site_id
   AND supervisor.staff_user_id=h.supervisor_user_id AND supervisor.role_code='supervisor' AND supervisor.state='active'
  JOIN public.staff_role_placements lead_placement ON lead_placement.organisation_id=lead.organisation_id
   AND lead_placement.site_id=lead.site_id AND lead_placement.staff_user_id=lead.lead_user_id
   AND lead_placement.role_code IN ('ev-team-lead','ice-team-lead') AND lead_placement.state='active'
  WHERE plan.organisation_id=$1 AND plan.site_id=$2 AND plan.work_order_id=$3
   AND NOT EXISTS(SELECT 1 FROM public.domain_events e WHERE e.organisation_id=plan.organisation_id
     AND e.site_id=plan.site_id AND e.aggregate_id=plan.work_order_id AND e.aggregate_type='work-order'
     AND e.aggregate_version>h.work_order_version AND e.event_type NOT IN
      ('work-order.tasks-assigned','work-order.scope-proposal-created','work-order.payer-scope-response.recorded',
       'work-order.g2-technical-review','work-order.g2-price','work-order.g2-dispatch',
       'vehicle.technical-completion','vehicle.technical-release','vehicle.inspection-recorded'))
   AND h.work_order_version<=$4
   AND lead.id=(SELECT id FROM public.work_order_lead_assignments WHERE organisation_id=$1 AND site_id=$2
     AND work_order_id=$3 ORDER BY created_at DESC,id DESC LIMIT 1)
   AND lead.operations_review_id=(SELECT id FROM public.work_order_operations_reviews
     WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 ORDER BY reviewed_work_order_version DESC,id DESC LIMIT 1)
   AND plan.revision_number=(SELECT max(revision_number) FROM public.work_order_work_plan_revisions
     WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3)
  ORDER BY h.created_at DESC LIMIT 1`,[...args,ctx.w.version,vehicle.powertrain]);
 if(!plan.rowCount)throw new ApiError(409,'G2_ASSIGNMENT_REQUIRED','A current handed-over work plan is required.');
 const planId=plan.rows[0].id as string;
 const supervisorId=plan.rows[0].supervisor_user_id as string;
 await active(c,s,supervisorId);
 const supervisorGrant=await grant(c,s,'work-order.complete-technical',supervisorId);
 const supervisorQual=await c.query('SELECT public.lock_g2_qualification($1,$2) AS value',
   [supervisorId,vehicle.powertrain+'-SUPERVISOR']);
 const sq=qualShape.safeParse(supervisorQual.rows[0]?.value);
 if(!sq.success||!matchesQualificationScope({powertrains:sq.data.powertrain_classes,models:sq.data.vehicle_models,
    classes:sq.data.task_classes,restrictions:sq.data.restrictions},vehicle,taskClass)||
    !req.systems.every(system=>sq.data.systems.includes(system)))
   throw new ApiError(409,'G2_SUPERVISOR_REQUIRED','The assigned Supervisor needs a current qualification covering this vehicle, task and systems.');
 const supervisor={staffId:supervisorId,qualificationId:sq.data.id,qualificationRevision:sq.data.qualification_revision,
   grantId:supervisorGrant.id,grantRevision:supervisorGrant.grant_revision};

 const rows=await c.query(`SELECT l.task_id,planned.task_id AS planned, a.assignee_user_id,a.assignment_revision,
   placement.state,placement.role_code
  FROM public.work_order_scope_revision_tasks l
  LEFT JOIN public.work_order_work_plan_revision_tasks planned ON planned.organisation_id=l.organisation_id
   AND planned.site_id=l.site_id AND planned.work_order_id=l.work_order_id AND planned.work_plan_revision_id=$5 AND planned.task_id=l.task_id
  LEFT JOIN LATERAL (SELECT * FROM public.work_order_task_assignment_revisions a
   WHERE a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.work_order_id=l.work_order_id
    AND a.work_plan_revision_id=$5 AND a.task_id=l.task_id ORDER BY assignment_revision DESC LIMIT 1) a ON true
  LEFT JOIN public.staff_role_placements placement ON placement.organisation_id=l.organisation_id
   AND placement.site_id=l.site_id AND placement.id=a.assignee_placement_id AND placement.staff_user_id=a.assignee_user_id
  WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.work_order_id=$3 AND l.scope_revision_id=$4 ORDER BY l.ordinal`,
  [...args,p.id,planId]);
 if(!rows.rowCount)throw new ApiError(409,'G2_ASSIGNMENT_REQUIRED','The scope must contain assigned tasks.');
 const tasks:Snapshot['tasks']=[];
 for(const row of rows.rows){
  if(!row.planned||!row.assignee_user_id||row.state!=='active'||row.role_code!=='technician-engineer-trainee')
    throw new ApiError(409,'G2_ASSIGNMENT_REQUIRED','Every scoped task needs a current qualified worker.');
  const q=await qualification(c,s,row.assignee_user_id,policy.required_qualification_code,vehicle,taskClass,req.systems);
  const hv=req.highVoltage?await qualification(c,s,row.assignee_user_id,req.hvQualificationCode!,vehicle,taskClass,req.systems):null;
  const execution=await grant(c,s,'work-order.execute-authorized-scope',row.assignee_user_id);
  tasks.push({taskId:row.task_id,staffId:row.assignee_user_id,assignmentRevision:row.assignment_revision,
   executionGrantId:execution.id,executionGrantRevision:execution.grant_revision,
   qualificationId:q.id,qualificationRevision:q.qualification_revision,hvQualificationId:hv?.id??null,
   hvQualificationRevision:hv?.qualification_revision??null});
 }
 return {planId,policyId:p.policy_id,technicalReviewId:p.review_id,supervisor,tasks};
}
async function equipment(c:PoolClient,s:Scope,orderId:string,id:string|null) {
 if(!id)throw new ApiError(409,'G2_EQUIPMENT_EVIDENCE_REQUIRED','Attach the equipment and safety verification to this job.');
 const r=await c.query(`SELECT 1 FROM public.work_order_evidence_links l
  JOIN public.evidence_records e ON e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id
  JOIN LATERAL (SELECT verdict,scanned_sha256 FROM public.evidence_scan_attempts a WHERE a.organisation_id=e.organisation_id
   AND a.site_id=e.site_id AND a.evidence_id=e.id ORDER BY attempt_no DESC LIMIT 1) scan ON true
  WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.work_order_id=$3 AND e.id=$4
   AND e.purpose_kind='work-order' AND e.target_id=$3 AND e.scan_state='accepted' AND e.accepted_key IS NOT NULL AND scan.verdict='clean' AND scan.scanned_sha256=e.sha256`,
  [s.organisationId,s.siteId,orderId,id]);
 if(!r.rowCount)throw new ApiError(409,'G2_EQUIPMENT_EVIDENCE_REQUIRED','Use accepted verification evidence attached to this job.');
}

/** A work order alone cannot authorise execution. Require its recorded request. */
async function requireRecordedRequest(c:PoolClient,s:Scope,orderId:string) {
 const result=await c.query(`SELECT id FROM public.service_requests WHERE organisation_id=$1 AND site_id=$2
   AND work_order_id=$3 AND status='converted' LIMIT 1`,[s.organisationId,s.siteId,orderId]);
 if(!result.rowCount)throw new ApiError(409,'SERVICE_REQUEST_REQUIRED','Link the recorded service request before authorising work.');
}

export async function recordG2Decision(db:Database,s:Scope,key:string,orderId:string,kind:"price"|"dispatch",
 body:z.infer<typeof g2DecisionInput>) {
 let authority:z.infer<typeof grantShape>;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'work-order.g2-'+kind,targetAggregateId:orderId,
  payload:{kind,...body},responseSchema:result,lockSerializationRoots:c=>lockWorkOrderRoot(c,s,orderId),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
   authority=await grant(c,s,capabilities[kind]);},
  apply:async c=>{
   await requireRecordedRequest(c,s,orderId);
   const ctx=await context(c,s,orderId,body.scopeRevisionId,body.scopeDigest);
   if(ctx.w.version!==body.expectedVersion||ctx.w.version!==ctx.p.source_work_order_version+(kind==='price'?2:3))
    throw new ApiError(409,'STALE_VERSION','The scope changed. Prepare a new review.');
   const {tasks,...base}=await taskSnapshot(c,s,ctx);
   let snapshot:Snapshot={...base,tasks,equipmentEvidenceId:null};
   if(kind==='price'){
    if([ctx.p.reviewer_id,ctx.p.prepared_by,ctx.p.actor_id].includes(s.actorId))throw new ApiError(409,'INDEPENDENT_PRICE_REVIEW_REQUIRED','Price review requires a separate approver.');
    if(body.equipmentEvidenceId||body.equipmentAndSafetyConfirmed)throw new ApiError(400,'INVALID_REVIEW','Equipment confirmation belongs to dispatch.');
   } else {
    const price=await c.query(`SELECT * FROM public.work_order_g2_decisions WHERE organisation_id=$1 AND site_id=$2
     AND work_order_id=$3 AND scope_revision_id=$4 AND stage='price'`,[...ctx.args,ctx.p.id]);
    const row=price.rows[0];
    if(!row||row.technical_review_id!==ctx.p.review_id||row.work_order_version!==ctx.w.version)
      throw new ApiError(409,'G2_PRICE_REVIEW_REQUIRED','A current independent price review is required.');
    await active(c,s,row.actor_id);
    await grant(c,s,capabilities.price,row.actor_id,row.grant_id,row.grant_revision);
    const prior=snapshotShape.parse(row.snapshot);
    if(!isDeepStrictEqual(prior,snapshot))throw new ApiError(409,'G2_ASSIGNMENT_CHANGED','Assignments or qualifications changed. Prepare a new scope.');
    if(!body.equipmentAndSafetyConfirmed)throw new ApiError(409,'G2_EQUIPMENT_CONFIRMATION_REQUIRED','Confirm the controlled equipment and safety checks.');
    await equipment(c,s,orderId,body.equipmentEvidenceId);
    snapshot={...snapshot,equipmentEvidenceId:body.equipmentEvidenceId};
    if(ctx.req.highVoltage){
     const permitCtx=permitContext(ctx,{...base,tasks});
     snapshot.hvPermit=await assertHvPermit(c,s,orderId,permitCtx,permitDependencies,body.equipmentEvidenceId);
    }
   }
   const id=randomUUID(),version=ctx.w.version+1;
   await c.query(`INSERT INTO public.work_order_g2_decisions
    (id,organisation_id,site_id,work_order_id,technical_review_id,scope_revision_id,stage,actor_id,grant_id,
     grant_revision,work_order_version,snapshot,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id,...ctx.args,ctx.p.review_id,ctx.p.id,kind,s.actorId,authority.id,authority.grant_revision,version,JSON.stringify(snapshot),body.reason]);
   await c.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',ctx.args);
   return {aggregateId:orderId,aggregateType:'work-order',version,previous:{version:ctx.w.version},
    next:{id,workOrderId:orderId,version,scopeRevisionId:ctx.p.id,stage:kind},reason:body.reason};
  },
  project:async(_c,m)=>result.strip().parse(m.next),
 });
}

/** Re-evaluate the signed dispatch and current authority at each protected action. */
export async function assertG2Dispatch(c:PoolClient,s:Scope,orderId:string,taskId?:string,actorId?:string) {
 await requireRecordedRequest(c,s,orderId);
 const r=await c.query(`SELECT d.*,p.scope_digest FROM public.work_order_g2_decisions d
  JOIN public.work_order_scope_revisions p ON p.organisation_id=d.organisation_id AND p.site_id=d.site_id AND p.id=d.scope_revision_id
  WHERE d.organisation_id=$1 AND d.site_id=$2 AND d.work_order_id=$3 AND d.stage='dispatch'
  ORDER BY d.created_at DESC LIMIT 1`,[s.organisationId,s.siteId,orderId]);
 const d=r.rows[0];
 if(!d)throw new ApiError(409,'G2_DISPATCH_REQUIRED','A signed G2 dispatch is required before technical work.');
 const ctx=await context(c,s,orderId,d.scope_revision_id,d.scope_digest);
 await active(c,s,d.actor_id);
 await grant(c,s,capabilities.dispatch,d.actor_id,d.grant_id,d.grant_revision);
 const price=await c.query(`SELECT * FROM public.work_order_g2_decisions WHERE organisation_id=$1 AND site_id=$2
  AND work_order_id=$3 AND scope_revision_id=$4 AND stage='price'`,[...ctx.args,ctx.p.id]);
 const pr=price.rows[0];
 if(!pr||pr.technical_review_id!==ctx.p.review_id||d.technical_review_id!==ctx.p.review_id)
  throw new ApiError(409,'G2_PRICE_REVIEW_REQUIRED','Current price and technical reviews are required.');
 await active(c,s,pr.actor_id);
 await grant(c,s,capabilities.price,pr.actor_id,pr.grant_id,pr.grant_revision);
 const saved=snapshotShape.parse(d.snapshot);
 await equipment(c,s,orderId,saved.equipmentEvidenceId);
 const {tasks,...base}=await taskSnapshot(c,s,ctx);
 if(ctx.req.highVoltage){
  if(!saved.hvPermit)throw new ApiError(409,'G2_HV_PERMIT_REQUIRED','A signed HV permit is required.');
  await assertHvPermit(c,s,orderId,permitContext(ctx,{...base,tasks}),permitDependencies,saved.equipmentEvidenceId,saved.hvPermit);
 }else if(saved.hvPermit)throw new ApiError(409,'HV_PERMIT_SCOPE_CHANGED','The HV scope changed.');
 const current={...base,tasks,equipmentEvidenceId:saved.equipmentEvidenceId,...(saved.hvPermit?{hvPermit:saved.hvPermit}:{})};
 if(!isDeepStrictEqual(current,saved))
  throw new ApiError(409,'G2_ASSIGNMENT_CHANGED','The dispatched assignments or qualifications changed.');
 // Only the closeout decisions may advance the version after dispatch.
 const changes=await c.query(`SELECT event_type FROM public.domain_events WHERE organisation_id=$1 AND site_id=$2
  AND aggregate_id=$3 AND aggregate_type='work-order' AND aggregate_version>$4`,[...ctx.args,d.work_order_version]);
 if(ctx.w.version!==d.work_order_version+changes.rows.length||
   changes.rows.some(e=>!['vehicle.technical-completion','vehicle.technical-release','vehicle.inspection-recorded'].includes(e.event_type))||
   (taskId&&changes.rowCount!==0))
  throw new ApiError(409,'G2_DISPATCH_STALE','The job changed after dispatch. Prepare a new scope and dispatch.');
 if(taskId&&!tasks.some(t=>t.taskId===taskId&&t.staffId===actorId))
  throw new ApiError(403,'G2_TASK_NOT_AUTHORISED','This task is outside your signed dispatch.');
 return {dispatchId:d.id,dispatchedAt:d.created_at as Date,policyId:saved.policyId,planId:saved.planId,tasks,kind:ctx.p.requested_kind as string};
}

export async function readG2Decisions(db:Database,s:Scope,orderId:string,requestId:string) {
 await requireWorkOrderReadAccess(db,s);
 return scoped(db,s,async c=>{
  const m=await c.query('SELECT public.lock_membership($1,$2) AS can_write',[s.actorId,s.siteId]);
  if(m.rows[0]?.can_write==null)throw new ApiError(403,'SITE_FORBIDDEN','Active site membership required.');
  const w=await c.query('SELECT version FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
   [s.organisationId,s.siteId,orderId]);
  if(!w.rowCount)notFound();
  const caps=await c.query(`SELECT public.lock_g2_grant('work-order.review-scope-price',$1) IS NOT NULL AS price,
   public.lock_g2_grant('work-order.dispatch-authorized-scope',$1) IS NOT NULL AS dispatch`,[s.actorId]);
  const rows=await c.query(`SELECT d.stage,d.scope_revision_id AS "scopeRevisionId",u.display_name AS actor,
   d.created_at AS "createdAt" FROM public.work_order_g2_decisions d JOIN public.staff_users u ON u.id=d.actor_id
   WHERE d.organisation_id=$1 AND d.site_id=$2 AND d.work_order_id=$3 ORDER BY d.created_at DESC LIMIT 100`,
   [s.organisationId,s.siteId,orderId]);
  await recordSensitiveRead(c,s,'work-order-scope-proposals-read-prepared',rows.rowCount??0,requestId);
  const policy=await c.query(`SELECT p.g2_requirements,d.title FROM public.work_order_technical_scope_reviews r
   JOIN public.work_order_scope_revisions scope ON scope.organisation_id=r.organisation_id AND scope.site_id=r.site_id
    AND scope.work_order_id=r.work_order_id AND scope.id=r.scope_revision_id
   JOIN public.vehicle_technical_policy_packages p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id AND p.id=r.policy_id
   JOIN public.controlled_document_revisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.id=p.instruction_revision_id
   WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.work_order_id=$3 ORDER BY scope.revision DESC LIMIT 1`,
   [s.organisationId,s.siteId,orderId]);
  const requirements=g2RequirementsSchema.safeParse(policy.rows[0]?.g2_requirements);
  return {canPrice:m.rows[0].can_write&&caps.rows[0].price,canDispatch:m.rows[0].can_write&&caps.rows[0].dispatch,
   decisions:rows.rows,requirements:requirements.success?requirements.data:null,instructionTitle:policy.rows[0]?.title??null};
 });
}

const permitDependencies:HvPermitDependencies={qualification,active};
function permitContext(ctx:Awaited<ReturnType<typeof context>>,basis:Omit<Snapshot,'equipmentEvidenceId'>){
 return {policyId:ctx.p.policy_id as string,scopeRevisionId:ctx.p.id as string,scopeDigest:ctx.p.scope_digest as string,
  vehicle:ctx.vehicle,taskClass:ctx.taskClass,systems:ctx.req.systems,basis,supervisorId:basis.supervisor.staffId};
}
export async function recordG2HvPermit(db:Database,s:Scope,key:string,orderId:string,raw:unknown){
 const load:LoadPermitContext=async(c,scopeId,digest)=>{
  const ctx=await context(c,s,orderId,scopeId,digest);
  if(!ctx.req.highVoltage)throw new ApiError(409,'HV_SCOPE_REQUIRED','This scope does not require an HV permit.');
  const {tasks,...base}=await taskSnapshot(c,s,ctx);
  const price=await c.query(`SELECT * FROM public.work_order_g2_decisions WHERE organisation_id=$1 AND site_id=$2
   AND work_order_id=$3 AND scope_revision_id=$4 AND stage='price'`,[...ctx.args,ctx.p.id]);
  const pr=price.rows[0];
  if(!pr||pr.technical_review_id!==ctx.p.review_id||pr.work_order_version!==ctx.w.version||
     ctx.w.version!==ctx.p.source_work_order_version+3)
   throw new ApiError(409,'G2_PRICE_REVIEW_REQUIRED','A current price review is required before proposing a permit.');
  await active(c,s,pr.actor_id);await grant(c,s,capabilities.price,pr.actor_id,pr.grant_id,pr.grant_revision);
  if(!isDeepStrictEqual(snapshotShape.parse(pr.snapshot),{...base,tasks,equipmentEvidenceId:null}))
   throw new ApiError(409,'G2_ASSIGNMENT_CHANGED','The reviewed assignments changed.');
  return permitContext(ctx,{...base,tasks});
 };
 return recordHvPermit(db,s,key,orderId,raw,load,permitDependencies);
}
