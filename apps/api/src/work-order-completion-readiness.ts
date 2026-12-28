import {ApiError} from './errors.js';
import { vehicleTaskClass } from './vehicle-task-class.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Scope } from './db.js';
import { workOrderCompletionReadinessSchema } from './schemas.js';

const taskRowsSchema = z.array(z.object({
  taskId:z.string().uuid(),reference:z.string(),title:z.string(),assigneeName:z.string().nullable(),
  workEntryCount:z.number().int().nonnegative(),completedActionCount:z.number().int().nonnegative(),openActionCount:z.number().int().nonnegative(),
  followUpCount:z.number().int().nonnegative(),
  checklistOutcomeCount:z.number().int().nonnegative(),checklistNeedsReviewCount:z.number().int().nonnegative(),
}).strict());

type VehicleScope={powertrain:string|null;model:string|null};
export function matchesQualificationScope(raw:unknown,vehicle:VehicleScope,taskClass:string|null){
  const parsed=z.object({powertrains:z.array(z.string()),models:z.array(z.string()),
    classes:z.array(z.string()),restrictions:z.array(z.unknown()).max(0)}).safeParse(raw);
  return parsed.success && !!vehicle.model?.trim() && !!taskClass &&
    !!vehicle.powertrain && ['ICE','EV','HYB'].includes(vehicle.powertrain) &&
    parsed.data.powertrains.includes(vehicle.powertrain) && parsed.data.models.includes(vehicle.model) &&
    parsed.data.classes.includes(taskClass);
}

/** Read-only operational checklist. These counts never imply approval or sign-off. */
export async function readWorkOrderCompletionReadiness(
  client:PoolClient,
  scope:Scope,
  workOrderId:string,
  serviceKind:string,
  currentPlanId:string|null,
  currentSupervisorHandoff:boolean,
  openHoldCount:number,
  vehicle:VehicleScope,
  supervisorId:string|null,
) {
  // Use the same class and revision windows as closeout without taking command locks.
  const policies=await client.query(`
    SELECT p.required_qualification_code AS code,
      EXISTS (SELECT 1 FROM public.evidence_records e WHERE e.organisation_id=p.organisation_id
        AND e.site_id=p.site_id AND e.id=p.evidence_id AND e.scan_state='accepted') AS evidence,
      NOT EXISTS (
        SELECT 1 FROM unnest(ARRAY[p.instruction_revision_id,p.inspection_schedule_revision_id]) AS required(rev)
        WHERE required.rev IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.controlled_document_revisions d
          WHERE d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.id=required.rev
            AND d.status='effective' AND d.effective_from<=statement_timestamp()
            AND (d.effective_until IS NULL OR d.effective_until>statement_timestamp())
        )
      ) AS effective
    FROM public.vehicle_technical_policy_packages p
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.task_class=$3 AND p.state='approved'`,
    [scope.organisationId,scope.siteId,vehicleTaskClass(serviceKind)]);
  const policy=policies.rows.length===1
    ? z.object({code:z.string().min(1),effective:z.boolean(),evidence:z.boolean()}).parse(policies.rows[0])
    : null;
  const rows=currentPlanId?await client.query(`
    SELECT task.id AS "taskId",'T'||lpad(task.ordinal::text,2,'0') AS reference,task.title,
      (SELECT CASE WHEN q.state='accepted' AND q.valid_from<=statement_timestamp()
          AND assignee.active AND EXISTS (SELECT 1 FROM public.memberships m
            WHERE m.user_id=q.staff_user_id AND m.site_id=q.site_id AND m.active AND m.can_write)
          AND (q.valid_until IS NULL OR q.valid_until>statement_timestamp())
          THEN jsonb_build_object('powertrains',q.powertrain_classes,'models',q.vehicle_models,
            'classes',q.task_classes,'restrictions',q.restrictions) END
        FROM public.staff_qualifications q
        WHERE q.organisation_id=planned.organisation_id AND q.site_id=planned.site_id
          AND q.staff_user_id=current_assignment.assignee_user_id AND q.qualification_code=$5
        ORDER BY q.qualification_revision DESC,q.id LIMIT 1) AS qualified,
      assignee.display_name AS "assigneeName",
      coalesce(entries.entry_count,0)::int AS "workEntryCount",
      coalesce(entries.done_count,0)::int AS "completedActionCount",
      coalesce(entries.open_action_count,0)::int AS "openActionCount",
      coalesce(entries.follow_up_count,0)::int AS "followUpCount",
      coalesce(checklists.outcome_count,0)::int AS "checklistOutcomeCount",
      coalesce(checklists.review_count,0)::int AS "checklistNeedsReviewCount",
      (SELECT CASE
        WHEN declaration.actor_user_id IS DISTINCT FROM current_assignment.assignee_user_id THEN 'stale'
        WHEN ARRAY(SELECT unnest(declaration.declaration_work_entry_ids) ORDER BY 1) IS DISTINCT FROM ARRAY(
          SELECT entry.id FROM public.work_order_task_work_entries entry
          WHERE entry.organisation_id=planned.organisation_id AND entry.site_id=planned.site_id
            AND entry.work_order_id=planned.work_order_id AND entry.task_id=planned.task_id
            AND entry.work_plan_revision_id=planned.work_plan_revision_id
            AND entry.assignment_revision=current_assignment.assignment_revision ORDER BY entry.id
        ) THEN 'stale'
        WHEN declaration.completion_declaration->>'outcome'='reported-complete' THEN 'complete'
        ELSE 'incomplete' END
       FROM public.work_order_task_activity declaration
       WHERE declaration.organisation_id=planned.organisation_id AND declaration.site_id=planned.site_id
         AND declaration.work_order_id=planned.work_order_id AND declaration.task_id=planned.task_id
         AND declaration.work_plan_revision_id=planned.work_plan_revision_id
         AND declaration.assignment_revision=current_assignment.assignment_revision
         AND declaration.completion_declaration IS NOT NULL
       ORDER BY declaration.created_at DESC,declaration.id DESC LIMIT 1) AS "declarationStatus"
    FROM public.work_order_work_plan_revision_tasks planned
    JOIN public.tasks task ON task.organisation_id=planned.organisation_id AND task.site_id=planned.site_id
      AND task.work_order_id=planned.work_order_id AND task.id=planned.task_id
    LEFT JOIN LATERAL (
      SELECT assignment.assignee_user_id,assignment.assignment_revision
      FROM public.work_order_task_assignment_revisions assignment
      WHERE assignment.organisation_id=planned.organisation_id AND assignment.site_id=planned.site_id
        AND assignment.work_order_id=planned.work_order_id AND assignment.task_id=planned.task_id
        AND assignment.work_plan_revision_id=planned.work_plan_revision_id
      ORDER BY assignment.assignment_revision DESC LIMIT 1
    ) current_assignment ON true
    LEFT JOIN public.staff_users assignee ON assignee.id=current_assignment.assignee_user_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS entry_count,
        count(*) FILTER(WHERE entry.entry_kind='action' AND entry.result='done')::int AS done_count,
        count(*) FILTER(WHERE entry.entry_kind='action' AND entry.result IN ('partial','blocked'))::int AS open_action_count,
        count(*) FILTER(WHERE entry.entry_kind='follow-up' AND entry.result IN ('pending','blocked'))::int AS follow_up_count
      FROM public.work_order_task_work_entries entry
      WHERE current_assignment.assignment_revision IS NOT NULL
        AND entry.organisation_id=planned.organisation_id AND entry.site_id=planned.site_id
        AND entry.work_order_id=planned.work_order_id AND entry.task_id=planned.task_id
        AND entry.work_plan_revision_id=planned.work_plan_revision_id
        AND entry.assignment_revision=current_assignment.assignment_revision
        AND NOT EXISTS (SELECT 1 FROM public.work_order_task_work_entries correction
          WHERE correction.organisation_id=entry.organisation_id AND correction.site_id=entry.site_id
            AND correction.work_order_id=entry.work_order_id AND correction.task_id=entry.task_id
            AND correction.supersedes_entry_id=entry.id)
    ) entries ON true
    LEFT JOIN LATERAL (
      SELECT count(DISTINCT outcome.id)::int AS outcome_count,
        count(DISTINCT outcome.id) FILTER(WHERE outcome.id IS NOT NULL AND coalesce(review.confirmed,false)=false)::int AS review_count
      FROM public.work_order_checklists checklist
      JOIN public.work_order_checklist_items item ON item.organisation_id=checklist.organisation_id
        AND item.site_id=checklist.site_id AND item.work_order_id=checklist.work_order_id
        AND item.checklist_id=checklist.id
      LEFT JOIN LATERAL (
        SELECT revision.id,revision.result,revision.organisation_id,revision.site_id
        FROM public.work_order_checklist_item_revisions revision
        WHERE revision.organisation_id=item.organisation_id AND revision.site_id=item.site_id
          AND revision.work_order_id=item.work_order_id AND revision.checklist_id=item.checklist_id
          AND revision.checklist_item_id=item.id AND revision.task_id=planned.task_id
          AND revision.work_plan_revision_id=planned.work_plan_revision_id
          AND revision.assignment_revision=current_assignment.assignment_revision
          AND NOT EXISTS (SELECT 1 FROM public.work_order_checklist_item_revisions newer
            WHERE newer.organisation_id=revision.organisation_id AND newer.site_id=revision.site_id
              AND newer.checklist_item_id=revision.checklist_item_id AND newer.supersedes_revision_id=revision.id)
        ORDER BY revision.revision DESC LIMIT 1
      ) outcome ON true
      LEFT JOIN LATERAL (
        SELECT bool_or(review.disposition='record-confirmed') AS confirmed
        FROM public.work_order_checklist_item_reviews review
        WHERE outcome.id IS NOT NULL AND review.organisation_id=outcome.organisation_id
          AND review.site_id=outcome.site_id AND review.outcome_revision_id=outcome.id
      ) review ON true
      WHERE checklist.organisation_id=planned.organisation_id AND checklist.site_id=planned.site_id
        AND checklist.work_order_id=planned.work_order_id
    ) checklists ON true
    WHERE planned.organisation_id=$1 AND planned.site_id=$2 AND planned.work_order_id=$3
      AND planned.work_plan_revision_id=$4
    ORDER BY planned.line_number
  `,[scope.organisationId,scope.siteId,workOrderId,currentPlanId,policy?.code??null]):{rows:[]};
  const supervisor=currentSupervisorHandoff && currentPlanId && supervisorId ? await client.query(`
    SELECT coalesce((SELECT g.revoked_at IS NULL AND g.valid_from<=statement_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>statement_timestamp())
      FROM public.staff_authority_grants g
      WHERE g.organisation_id=h.organisation_id AND g.site_id=h.site_id
        AND g.staff_user_id=h.supervisor_user_id AND g.capability='work-order.complete-technical'
      ORDER BY g.grant_revision DESC LIMIT 1),false)
      AND u.active AND m.active AND m.can_write AND h.powertrain_class=$5 AND h.supervisor_user_id=$6 AS authorised
    FROM public.work_order_supervisor_handoffs h
    JOIN public.staff_users u ON u.id=h.supervisor_user_id
    LEFT JOIN public.memberships m ON m.site_id=h.site_id AND m.user_id=h.supervisor_user_id
    WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3 AND h.work_plan_revision_id=$4
    ORDER BY h.created_at DESC,h.id DESC LIMIT 1`,
    [scope.organisationId,scope.siteId,workOrderId,currentPlanId,vehicle.powertrain,supervisorId]):null;
  let effectiveG2=false;
  try {
    const {assertG2Dispatch}=await import('./g2-dispatch.js');
    effectiveG2=(await assertG2Dispatch(client,scope,workOrderId)).kind==='repair';
  } catch(error) { if(!(error instanceof ApiError))throw error; }
  return projectWorkOrderCompletionReadiness({effectiveG2,
    supervisorGrantCurrent:supervisor?.rows[0]?.authorised===true,
    currentWorkPlan:Boolean(currentPlanId),currentSupervisorHandoff,openHoldCount,policy,
    tasks:rows.rows.map(({qualified:_qualified,declarationStatus:_declarationStatus,...task})=>task),
    declarationStatuses:Object.fromEntries(rows.rows.map(row=>[row.taskId,row.declarationStatus??'missing'])),
    missingQualifications:rows.rows.filter(row=>row.assigneeName && !matchesQualificationScope(row.qualified,vehicle,vehicleTaskClass(serviceKind))).map(row=>row.taskId),
    powertrain:vehicle.powertrain,
  });
}

export function projectWorkOrderCompletionReadiness(input:{
  currentWorkPlan:boolean;currentSupervisorHandoff:boolean;openHoldCount:number;tasks:unknown;
  policy?:{effective:boolean;evidence:boolean}|null;
  supervisorGrantCurrent?:boolean;
  missingQualifications?:string[];
  powertrain?:string|null;
  declarationStatuses?:Record<string,string>;
  effectiveG2?:boolean;
}) {
  const tasks=taskRowsSchema.parse(input.tasks);
  const blockers:z.infer<typeof workOrderCompletionReadinessSchema>['blockers']=[];
  if(!input.currentWorkPlan) blockers.push({code:'current-work-plan-required',message:'The Team Lead must prepare a current work plan.',taskId:null});
  if(!input.currentSupervisorHandoff) blockers.push({code:'supervisor-handoff-required',message:'The Team Lead must hand the current plan to a Supervisor.',taskId:null});
  for(const task of tasks){
    if(!task.assigneeName) blockers.push({code:'task-assignment-required',message:`${task.reference} has no assigned technician or engineer.`,taskId:task.taskId});
    else if(task.workEntryCount===0) blockers.push({code:'task-work-record-required',message:`${task.reference} has no recorded task work yet.`,taskId:task.taskId});
    if(task.assigneeName && task.workEntryCount>0 && input.declarationStatuses?.[task.taskId]!=='complete') {
      const status=input.declarationStatuses?.[task.taskId];
      blockers.push({code:'task-declaration-required',taskId:task.taskId,
        message:status==='stale' ? `${task.reference} has a declaration for older work records. Ask the assigned technician to submit an updated declaration.`
          : status==='incomplete' ? `${task.reference} was reported incomplete or blocked. Resolve remaining work before requesting completion.`
          : `${task.reference} needs the assigned technician's completion declaration for the current work records.`});
    }
    if(task.openActionCount>0) blockers.push({code:'task-action-not-complete',message:`${task.reference} has ${task.openActionCount} action record${task.openActionCount===1?'':'s'} marked partial or blocked. Correct or complete each action before Supervisor review.`,taskId:task.taskId});
    if(task.followUpCount>0) blockers.push({code:'task-follow-up-open',message:`${task.reference} has ${task.followUpCount} open follow-up item${task.followUpCount===1?'':'s'}. Record the result or why it remains blocked.`,taskId:task.taskId});
    if(task.checklistNeedsReviewCount>0) blockers.push({code:'task-checklist-review-required',message:`${task.reference} has ${task.checklistNeedsReviewCount} checklist outcome${task.checklistNeedsReviewCount===1?'':'s'} awaiting a separate review.`,taskId:task.taskId});
  }
  if(input.openHoldCount>0) blockers.push({code:'open-hold',message:`${input.openHoldCount} work-order hold${input.openHoldCount===1?' is':'s are'} still open.`,taskId:null});
  // A class policy cannot establish G2 consent, equipment readiness or HV authority.
  if(!input.effectiveG2) blockers.push({code:'effective-g2-scope-unavailable',message:'The current scope response does not authorize technical work; effective G2 approval is not available.',taskId:null});
  const policy=input.policy;
  if(!policy?.effective || !policy.evidence) blockers.push({code:'effective-task-instructions-unavailable',
    message:!policy?'Select an approved policy for this service class.':
      !policy.effective?'The instruction or inspection schedule is not effective. Review the controlled revisions.':
      'Accepted evidence for the approved policy is unavailable.',taskId:null});
  if(policy) for(const task of tasks){
    if(task.assigneeName && (!input.missingQualifications || input.missingQualifications.includes(task.taskId)))
      blockers.push({code:'authority-validation-unavailable',taskId:task.taskId,
        message:`${task.reference} requires an active writable assignment and current qualification covering the powertrain, model and task class. Review any restrictions.`});
  }
  const prerequisites = input.powertrain === 'EV'
    ? 'Confirm vehicle-specific instructions, execution grants, accepted training, calibrated equipment, pre-use checks and current HV authority before work.'
    : 'Confirm vehicle-specific instructions, execution grants, accepted training, calibrated equipment and pre-use checks before work.';
  blockers.push({code:'authority-validation-unavailable',message:prerequisites,taskId:null});
  if(input.currentSupervisorHandoff && input.supervisorGrantCurrent!==true)
    blockers.push({code:'authority-validation-unavailable',taskId:null,
      message:'Confirm the assigned Supervisor has writable site access, matching powertrain and current technical completion authority.'});
  blockers.push({code:'signoff-command-unavailable',message:'This checklist cannot sign off work. Technical completion requires a separate authorised Supervisor decision.',taskId:null});
  return workOrderCompletionReadinessSchema.parse({currentWorkPlan:input.currentWorkPlan,currentSupervisorHandoff:input.currentSupervisorHandoff,
    openHoldCount:input.openHoldCount,tasks,blockers,state:'blocked'});
}
