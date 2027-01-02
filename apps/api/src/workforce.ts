import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { runStaffCommand, lockAdvisoryRoots } from './commands.js';
import { type Database, scoped, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';

export const roleProfileSchema = z.object({
  code: z.string(), label: z.string(), description: z.string(), assignableByHead: z.boolean(),
});
const placementSchema = z.object({
  id: uuid, staffUserId: uuid, displayName: z.string(), username: z.string(), role: roleProfileSchema,
  reportsToPlacementId: uuid.nullable(), reportsToName: z.string().nullable(), revision: z.number().int().positive(),
  state: z.enum(['active','ended']),
});
const staffDirectoryEntrySchema=z.object({
  id:uuid,displayName:z.string(),username:z.string(),roleCodes:z.array(z.string()),
  rolePlacements:z.array(z.object({id:uuid,roleCode:z.string(),revision:z.number().int().positive(),state:z.enum(['active','ended']),reportsToPlacementId:uuid.nullable(),reportsToName:z.string().nullable()})),
});
const organogramSchema = z.object({
  roles: z.array(roleProfileSchema), placements: z.array(placementSchema), staff: z.array(staffDirectoryEntrySchema),
  page: z.number().int().positive(), pageSize: z.number().int().positive(), totalCount: z.number().int().nonnegative(), totalPages: z.number().int().nonnegative(),
  staffTotalCount:z.number().int().nonnegative(), staffTotalPages:z.number().int().nonnegative(),
});
const headOverviewSchema=z.object({
  asOf:z.iso.datetime({offset:true}),
  workOrders:z.object({
    active:z.number().int().nonnegative(),held:z.number().int().nonnegative(),
    awaitingOperationsReview:z.number().int().nonnegative(),awaitingTeamLead:z.number().int().nonnegative(),
    assignedToTeamLead:z.number().int().nonnegative(),
  }),
  staff:z.object({active:z.number().int().nonnegative(),activeRolePlacements:z.number().int().nonnegative()}),
  taskProgress:z.object({
    blockedCount:z.number().int().nonnegative(),
    waitingCount:z.number().int().nonnegative(),
    items:z.array(z.object({
      workOrderId:uuid,bookingReference:z.string(),taskReference:z.string(),taskTitle:z.string(),
      assigneeName:z.string(),state:z.enum(['blocked','waiting']),reportedAt:z.iso.datetime({offset:true}),
    }).strict()).max(12),
  }).strict(),
}).strict();
const siteActivityCursorSchema=z.object({createdAt:z.iso.datetime({offset:true}),id:uuid}).strict();
const siteActivityItemSchema=z.object({
  id:uuid,createdAt:z.iso.datetime({offset:true}),eventType:z.string().min(1).max(160),
  aggregateType:z.string().min(1).max(80),aggregateVersion:z.number().int().positive(),
  workOrderReference:z.string().max(80).nullable(),actorName:z.string().max(160),
}).strict();
const siteActivityPageSchema=z.object({items:z.array(siteActivityItemSchema),nextCursor:z.string().nullable(),pageSize:z.number().int().positive()}).strict();
const assignRoleSchema = z.object({
  staffUserId: uuid,
  roleCode: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  reportsToPlacementId: uuid.nullable().default(null),
  expectedVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(500),
}).strict();

type AssignRole = z.infer<typeof assignRoleSchema>;

export async function readSiteOrganogram(pool: Database, scope: Scope, requestId: string, page=1, pageSize=50) {
  const pageNumber=z.number().int().min(1).max(10000).parse(page);
  const size=z.number().int().min(1).max(50).parse(pageSize);
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireHeadRole(client,scope);
    const roles=await client.query(`SELECT code,label,description,assignable_by_head AS "assignableByHead"
      FROM public.staff_role_profiles WHERE active ORDER BY label,code`);
    const count=await client.query(`SELECT count(*)::int AS total FROM public.staff_role_placements p
      WHERE p.organisation_id=$1 AND p.site_id=$2`,[scope.organisationId,scope.siteId]);
    const totalCount=(count.rows[0] as {total:number}).total;
    const staffCount=await client.query(`SELECT count(*)::int AS total FROM public.memberships m
      JOIN public.sites s ON s.id=m.site_id AND s.organisation_id=$1
      JOIN public.staff_users u ON u.id=m.user_id WHERE m.site_id=$2 AND m.active AND u.active`,[scope.organisationId,scope.siteId]);
    const staffTotalCount=(staffCount.rows[0] as {total:number}).total;
    const result=await client.query(`SELECT p.id,p.staff_user_id AS "staffUserId",u.display_name AS "displayName",u.username,
      jsonb_build_object('code',r.code,'label',r.label,'description',r.description,'assignableByHead',r.assignable_by_head) AS role,
      p.reports_to_placement_id AS "reportsToPlacementId",manager.display_name AS "reportsToName",
      p.revision,p.state
      FROM public.staff_role_placements p
      JOIN public.staff_users u ON u.id=p.staff_user_id
      JOIN public.staff_role_profiles r ON r.code=p.role_code
      LEFT JOIN public.staff_role_placements parent ON parent.id=p.reports_to_placement_id
      LEFT JOIN public.staff_users manager ON manager.id=parent.staff_user_id
      WHERE p.organisation_id=$1 AND p.site_id=$2
      ORDER BY u.display_name,r.label,p.id LIMIT $3 OFFSET $4`,[scope.organisationId,scope.siteId,size,(pageNumber-1)*size]);
    const staff=await client.query(`SELECT u.id,u.display_name AS "displayName",u.username,
      COALESCE(array_agg(DISTINCT p.role_code) FILTER (WHERE p.id IS NOT NULL),'{}') AS "roleCodes",
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',rp.id,'roleCode',rp.role_code,'revision',rp.revision,'state',rp.state,
        'reportsToPlacementId',rp.reports_to_placement_id,'reportsToName',manager.display_name) ORDER BY profile.label,rp.id),'[]'::jsonb)
       FROM public.staff_role_placements rp JOIN public.staff_role_profiles profile ON profile.code=rp.role_code
       LEFT JOIN public.staff_role_placements parent ON parent.id=rp.reports_to_placement_id
       LEFT JOIN public.staff_users manager ON manager.id=parent.staff_user_id
       WHERE rp.organisation_id=$1 AND rp.site_id=$2 AND rp.staff_user_id=u.id) AS "rolePlacements"
      FROM public.memberships m JOIN public.sites s ON s.id=m.site_id AND s.organisation_id=$1
      JOIN public.staff_users u ON u.id=m.user_id
      LEFT JOIN public.staff_role_placements p ON p.organisation_id=$1 AND p.site_id=m.site_id AND p.staff_user_id=u.id AND p.state='active'
      WHERE m.site_id=$2 AND m.active AND u.active GROUP BY u.id,u.display_name,u.username
      ORDER BY u.display_name,u.id LIMIT $3 OFFSET $4`,[scope.organisationId,scope.siteId,size,(pageNumber-1)*size]);
    await recordSensitiveRead(client,scope,'workforce-organogram-read-prepared',(result.rowCount??0)+(staff.rowCount??0),requestId);
    return organogramSchema.parse({roles:roles.rows,placements:result.rows,staff:staff.rows,page:pageNumber,pageSize:size,totalCount,totalPages:Math.ceil(totalCount/size),staffTotalCount,staffTotalPages:Math.ceil(staffTotalCount/size)});
  });
}

async function requireHeadRole(client: PoolClient, scope: Scope) {
  const allowed=await client.query(`SELECT 1 FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code
    JOIN public.staff_users u ON u.id=p.staff_user_id
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
      AND r.code IN ('head-service-centre','system-administrator') AND r.active AND u.active AND m.active`,
  [scope.organisationId,scope.siteId,scope.actorId]);
  if (!allowed.rowCount) throw new ApiError(403,'ROLE_REQUIRED','A Head of Service Centre or System Administrator role is required for staff management.');
}

async function requireOverviewRole(client:PoolClient,scope:Scope) {
  const allowed=await client.query(`SELECT 1 FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active
    JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
      AND p.role_code IN ('head-service-centre','system-administrator','managing-director','general-manager')`,
  [scope.organisationId,scope.siteId,scope.actorId]);
  if(!allowed.rowCount) throw new ApiError(403,'ROLE_REQUIRED','A service centre management role is required for this overview.');
}

async function requirePlacementManager(client:PoolClient,scope:Scope) {
  const found=await client.query(`SELECT p.role_code FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
      AND p.role_code IN ('head-service-centre','system-administrator','vmms-operator')`,
  [scope.organisationId,scope.siteId,scope.actorId]);
  const roles=found.rows.map(row=>row.role_code as string);
  if(roles.includes('head-service-centre')||roles.includes('system-administrator')) return 'management' as const;
  throw new ApiError(403,'ROLE_REQUIRED','A Head or System Administrator role is required for role placement.');
}

async function requireIndependentAdministrator(client:PoolClient,scope:Scope) {
  const result=await client.query(`SELECT 1 FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3
      AND p.role_code='system-administrator' AND p.state='active' LIMIT 1`,
    [scope.organisationId,scope.siteId,scope.actorId]);
  if(!result.rowCount)throw new ApiError(403,'ADMINISTRATOR_REQUIRED','An independent System Administrator must approve this change.');
}

function requirePlacementTarget(actor:string,target:string) {
  if(actor===target)
    throw new ApiError(403,'SELF_ELEVATION_DENIED','Ask another manager to place your management role.');
}

function requireWritableMembership(canWrite:boolean) {
  if (!canWrite) throw new ApiError(403,'READ_ONLY','Your site access does not permit staff role changes.');
}

/** Return the Head's current site-scoped queue and staffing counts without exposing record details. */
export async function readHeadOverview(pool:Database,scope:Scope,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireOverviewRole(client,scope);
    const snapshot=await client.query(`
      WITH work_order_totals AS MATERIALIZED (
        SELECT
          count(*) FILTER (WHERE w.status='intakeDraft')::int AS active,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM public.holds h WHERE h.organisation_id=w.organisation_id AND h.site_id=w.site_id AND h.work_order_id=w.id
              AND NOT EXISTS (SELECT 1 FROM public.work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
                AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id)
          ))::int AS held,
          count(*) FILTER (WHERE (latest_review.id IS NULL OR latest_review.reviewed_work_order_version<>w.version)
            AND (latest_review.id IS NULL OR latest_assignment.operations_review_id IS DISTINCT FROM latest_review.id))::int AS "awaitingOperationsReview",
          count(*) FILTER (WHERE latest_review.id IS NOT NULL AND latest_review.reviewed_work_order_version=w.version
            AND (latest_assignment.id IS NULL OR latest_assignment.operations_review_id<>latest_review.id))::int AS "awaitingTeamLead",
          count(*) FILTER (WHERE latest_review.id IS NOT NULL
            AND latest_assignment.operations_review_id=latest_review.id)::int AS "assignedToTeamLead"
        FROM public.work_orders w
        LEFT JOIN LATERAL (
          SELECT r.id,r.reviewed_work_order_version FROM public.work_order_operations_reviews r
          WHERE r.organisation_id=w.organisation_id AND r.site_id=w.site_id AND r.work_order_id=w.id
          ORDER BY r.reviewed_work_order_version DESC,r.id DESC LIMIT 1
        ) latest_review ON true
        LEFT JOIN LATERAL (
          SELECT a.id,a.operations_review_id FROM public.work_order_lead_assignments a
          WHERE a.organisation_id=w.organisation_id AND a.site_id=w.site_id AND a.work_order_id=w.id
          ORDER BY a.created_at DESC,a.id DESC LIMIT 1
        ) latest_assignment ON true
        WHERE w.organisation_id=$1 AND w.site_id=$2
      ), staffing_totals AS MATERIALIZED (
        SELECT
          (SELECT count(*)::int FROM public.memberships m
            JOIN public.sites s ON s.id=m.site_id AND s.organisation_id=$1
            JOIN public.staff_users u ON u.id=m.user_id
            WHERE m.site_id=$2 AND m.active AND u.active) AS active,
          (SELECT count(*)::int FROM public.staff_role_placements p
            JOIN public.staff_role_profiles r ON r.code=p.role_code
            JOIN public.staff_users u ON u.id=p.staff_user_id
            JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id
            WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.state='active' AND r.active AND u.active AND m.active) AS "activeRolePlacements"
      )
      SELECT statement_timestamp() AS "asOf",
        jsonb_build_object(
          'active',work_order_totals.active,
          'held',work_order_totals.held,
          'awaitingOperationsReview',work_order_totals."awaitingOperationsReview",
          'awaitingTeamLead',work_order_totals."awaitingTeamLead",
          'assignedToTeamLead',work_order_totals."assignedToTeamLead"
        ) AS "workOrders",
        jsonb_build_object(
          'active',staffing_totals.active,
          'activeRolePlacements',staffing_totals."activeRolePlacements"
        ) AS staff
      FROM work_order_totals CROSS JOIN staffing_totals`,[scope.organisationId,scope.siteId]);
    const taskProgress=await client.query(`
      WITH latest_review AS (
        SELECT DISTINCT ON (review.work_order_id) review.work_order_id,review.id
        FROM public.work_order_operations_reviews review
        WHERE review.organisation_id=$1 AND review.site_id=$2
        ORDER BY review.work_order_id,review.reviewed_work_order_version DESC,review.id DESC
      ), latest_lead AS (
        SELECT DISTINCT ON (assignment.work_order_id) assignment.work_order_id,assignment.id,assignment.operations_review_id
        FROM public.work_order_lead_assignments assignment
        WHERE assignment.organisation_id=$1 AND assignment.site_id=$2
        ORDER BY assignment.work_order_id,assignment.created_at DESC,assignment.id DESC
      ), latest_plan AS (
        SELECT DISTINCT ON (plan.work_order_id,plan.lead_assignment_id)
          plan.work_order_id,plan.lead_assignment_id,plan.id,plan.created_work_order_version
        FROM public.work_order_work_plan_revisions plan
        WHERE plan.organisation_id=$1 AND plan.site_id=$2
        ORDER BY plan.work_order_id,plan.lead_assignment_id,plan.revision_number DESC,plan.id DESC
      ), current_handoffs AS (
        SELECT work.id AS work_order_id,plan.id AS work_plan_revision_id,handoff.work_order_version
        FROM public.work_orders work
        JOIN latest_review review ON review.work_order_id=work.id
        JOIN latest_lead lead ON lead.work_order_id=work.id AND lead.operations_review_id=review.id
        JOIN latest_plan plan ON plan.work_order_id=work.id AND plan.lead_assignment_id=lead.id
        JOIN LATERAL (
          SELECT current_handoff.work_order_version
          FROM public.work_order_supervisor_handoffs current_handoff
          WHERE current_handoff.organisation_id=$1 AND current_handoff.site_id=$2
            AND current_handoff.work_order_id=work.id AND current_handoff.lead_assignment_id=lead.id
            AND current_handoff.work_plan_revision_id=plan.id
          ORDER BY current_handoff.created_at DESC,current_handoff.id DESC LIMIT 1
        ) handoff ON true
        WHERE work.organisation_id=$1 AND work.site_id=$2
          AND (plan.created_work_order_version=work.version OR handoff.work_order_version<=work.version)
          AND NOT EXISTS (
            SELECT 1 FROM public.domain_events event
            WHERE event.organisation_id=work.organisation_id AND event.site_id=work.site_id
              AND event.aggregate_id=work.id AND event.aggregate_version>handoff.work_order_version
              AND event.event_type NOT IN ('work-order.tasks-assigned','work-order.scope-proposal-created','work-order.payer-scope-response.recorded','work-order.g2-technical-review','work-order.g2-price','work-order.g2-dispatch')
          )
      ), latest_assignments AS (
        SELECT DISTINCT ON (assignment.work_order_id,assignment.work_plan_revision_id,assignment.task_id)
          assignment.work_order_id,assignment.work_plan_revision_id,assignment.task_id,
          assignment.assignee_placement_id,assignment.assignee_user_id,assignment.assignment_revision
        FROM public.work_order_task_assignment_revisions assignment
        JOIN current_handoffs current ON current.work_order_id=assignment.work_order_id
          AND current.work_plan_revision_id=assignment.work_plan_revision_id
        JOIN public.work_order_work_plan_revision_tasks planned ON planned.organisation_id=assignment.organisation_id
          AND planned.site_id=assignment.site_id AND planned.work_order_id=assignment.work_order_id
          AND planned.work_plan_revision_id=assignment.work_plan_revision_id AND planned.task_id=assignment.task_id
        WHERE assignment.organisation_id=$1 AND assignment.site_id=$2
        ORDER BY assignment.work_order_id,assignment.work_plan_revision_id,assignment.task_id,
          assignment.assignment_revision DESC,assignment.id DESC
      ), latest_progress AS (
        SELECT DISTINCT ON (activity.work_order_id,activity.work_plan_revision_id,activity.task_id)
          activity.work_order_id,activity.work_plan_revision_id,activity.task_id,
          activity.progress_state,activity.created_at
        FROM public.work_order_task_activity activity
        JOIN latest_assignments assignment ON assignment.work_order_id=activity.work_order_id
          AND assignment.work_plan_revision_id=activity.work_plan_revision_id
          AND assignment.task_id=activity.task_id AND assignment.assignment_revision=activity.assignment_revision
        WHERE activity.organisation_id=$1 AND activity.site_id=$2 AND activity.entry_type='progress'
        ORDER BY activity.work_order_id,activity.work_plan_revision_id,activity.task_id,
          activity.created_at DESC,activity.id DESC
      ), current_reported AS (
        SELECT work.id AS "workOrderId",work.reference AS "bookingReference",
          'T'||lpad(task.ordinal::text,2,'0') AS "taskReference",task.title AS "taskTitle",
          assignee.display_name AS "assigneeName",progress.progress_state AS state,progress.created_at AS "reportedAt"
        FROM latest_progress progress
        JOIN latest_assignments assignment ON assignment.work_order_id=progress.work_order_id
          AND assignment.work_plan_revision_id=progress.work_plan_revision_id AND assignment.task_id=progress.task_id
        JOIN public.work_orders work ON work.organisation_id=$1 AND work.site_id=$2 AND work.id=progress.work_order_id
        JOIN public.tasks task ON task.organisation_id=$1 AND task.site_id=$2
          AND task.work_order_id=progress.work_order_id AND task.id=progress.task_id
        JOIN public.staff_role_placements placement ON placement.organisation_id=$1 AND placement.site_id=$2
          AND placement.id=assignment.assignee_placement_id AND placement.staff_user_id=assignment.assignee_user_id
          AND placement.role_code='technician-engineer-trainee' AND placement.state='active'
        JOIN public.staff_users assignee ON assignee.id=assignment.assignee_user_id AND assignee.active
        JOIN public.memberships membership ON membership.user_id=assignment.assignee_user_id
          AND membership.site_id=$2 AND membership.active AND membership.can_write
        WHERE progress.progress_state IN ('blocked','waiting')
      ), displayed AS (
        SELECT * FROM current_reported
        ORDER BY CASE state WHEN 'blocked' THEN 0 ELSE 1 END, "reportedAt" DESC, "workOrderId", "taskReference"
        LIMIT 12
      )
      SELECT
        (SELECT count(*)::int FROM current_reported WHERE state='blocked') AS "blockedCount",
        (SELECT count(*)::int FROM current_reported WHERE state='waiting') AS "waitingCount",
        coalesce((SELECT jsonb_agg(to_jsonb(displayed) ORDER BY CASE displayed.state WHEN 'blocked' THEN 0 ELSE 1 END,
          displayed."reportedAt" DESC,displayed."workOrderId",displayed."taskReference") FROM displayed),'[]'::jsonb) AS items
    `,[scope.organisationId,scope.siteId]);
    const row=z.object({asOf:z.union([z.date(),z.iso.datetime({offset:true})]),workOrders:z.unknown(),staff:z.unknown()}).parse(snapshot.rows[0]);
    const projection=headOverviewSchema.parse({
      asOf:row.asOf instanceof Date?row.asOf.toISOString():row.asOf,
      workOrders:row.workOrders,
      staff:row.staff,
      taskProgress:taskProgress.rows[0],
    });
    await recordSensitiveRead(client,scope,'workforce-overview-read-prepared',1,requestId);
    return projection;
  });
}

/** Read a minimal, site-scoped activity feed. Raw reasons and state snapshots are intentionally excluded. */
export async function readHeadSiteActivity(pool:Database,scope:Scope,requestId:string,cursor?:string,pageSize=25) {
  const size=z.number().int().min(1).max(50).parse(pageSize);
  const decoded=cursor===undefined?undefined:(()=>{
    if(cursor.length>512) throw new ApiError(400,'INVALID_CURSOR','The activity page link is invalid.');
    try {
      const parsed=siteActivityCursorSchema.safeParse(JSON.parse(Buffer.from(cursor,'base64url').toString('utf8')));
      if(!parsed.success) throw new Error('invalid');
      return parsed.data;
    } catch { throw new ApiError(400,'INVALID_CURSOR','The activity page link is invalid.'); }
  })();
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const audit=await client.query(`SELECT 1 FROM public.staff_role_placements p
      JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
      JOIN LATERAL (SELECT revoked_at,valid_from,valid_until FROM public.staff_authority_grants g
        WHERE g.organisation_id=p.organisation_id AND g.site_id=p.site_id AND g.staff_user_id=p.staff_user_id
          AND g.capability='audit.site.read' ORDER BY grant_revision DESC LIMIT 1) g ON true
      WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active' AND p.role_code='auditor'
        AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())`,
    [scope.organisationId,scope.siteId,scope.actorId]);
    if(!audit.rowCount) await requireHeadRole(client,scope);
    const rows=await client.query(`SELECT event.id,to_char(event.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
      CASE WHEN event.event_type='staff-account.offboarding-suspended'
        THEN 'staff-account.site-access-changed' ELSE event.event_type END AS "eventType",
      event.aggregate_type AS "aggregateType",event.aggregate_version AS "aggregateVersion",
      CASE WHEN event.aggregate_type='work-order' THEN order_row.reference ELSE NULL END AS "workOrderReference",
      actor.display_name AS "actorName"
      FROM public.domain_events event JOIN public.staff_users actor ON actor.id=event.actor_id
      LEFT JOIN public.work_orders order_row ON event.aggregate_type='work-order'
        AND order_row.organisation_id=event.organisation_id AND order_row.site_id=event.site_id AND order_row.id=event.aggregate_id
      WHERE event.organisation_id=$1 AND event.site_id=$2
        AND ($3::timestamptz IS NULL OR (event.created_at,event.id)<($3::timestamptz,$4::uuid))
      ORDER BY event.created_at DESC,event.id DESC LIMIT $5`,
    [scope.organisationId,scope.siteId,decoded?.createdAt??null,decoded?.id??null,size+1]);
    const hasMore=rows.rows.length>size;
    const visible=rows.rows.slice(0,size);
    await recordSensitiveRead(client,scope,'workforce-site-activity-read-prepared',visible.length,requestId);
    const items=visible.map(row=>siteActivityItemSchema.parse({
      ...row,
      createdAt:row.createdAt instanceof Date?row.createdAt.toISOString():row.createdAt,
    }));
    const last=items.at(-1);
    return siteActivityPageSchema.parse({items,nextCursor:hasMore&&last?Buffer.from(JSON.stringify({createdAt:last.createdAt,id:last.id})).toString('base64url'):null,pageSize:size});
  });
}

async function checkReportingChain(client: PoolClient, siteId: string, placementId: string | null, staffUserId: string, targetPlacementId: string | null) {
  if (!placementId) return;
  const owner=await client.query(`SELECT staff_user_id FROM public.staff_role_placements WHERE id=$1 AND site_id=$2`,[placementId,siteId]);
  if ((owner.rows[0] as {staff_user_id:string}|undefined)?.staff_user_id===staffUserId)
    throw new ApiError(409,'REPORTING_CYCLE','A person cannot report to their own role.');
  const parent=await client.query(`SELECT p.id,p.staff_user_id,u.active,p.state,m.active AS membership_active
    FROM public.staff_role_placements p JOIN public.staff_users u ON u.id=p.staff_user_id
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id
    WHERE p.id=$1 AND p.site_id=$2`,[placementId,siteId]);
  const row=parent.rows[0] as {id:string;staff_user_id:string;active:boolean;state:string;membership_active:boolean}|undefined;
  if (!row || !row.active || !row.membership_active || row.state!=='active') throw new ApiError(409,'REPORTING_MANAGER_UNAVAILABLE','Choose an active manager at this site.');
  if (targetPlacementId) {
    const cycle=await client.query(`WITH RECURSIVE chain AS (
      SELECT id,reports_to_placement_id,ARRAY[id] AS seen FROM public.staff_role_placements WHERE id=$1 AND site_id=$2 AND state='active'
      UNION ALL
      SELECT p.id,p.reports_to_placement_id,c.seen||p.id FROM public.staff_role_placements p JOIN chain c ON p.id=c.reports_to_placement_id
      WHERE p.site_id=$2 AND p.state='active' AND NOT p.id=ANY(c.seen)
    ) SELECT 1 FROM chain WHERE id=$3 LIMIT 1`,[placementId,siteId,targetPlacementId]);
    if (cycle.rowCount) throw new ApiError(409,'REPORTING_CYCLE','This reporting change would create a loop. Choose someone higher in the reporting line.');
  }
}

export async function assignExistingRole(pool: Database, scope: Scope, commandId: string, input: AssignRole) {
  const body=assignRoleSchema.parse(input);
  const commandTarget=`staff-role:${body.staffUserId}:${body.roleCode}`;
  return runStaffCommand(pool,{
    scope,commandId,operation:'workforce.role-assigned',targetAggregateId:commandTarget,
    payload:body,responseSchema:placementSchema,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`workforce:${scope.organisationId}:${scope.siteId}`]),
    authorize:async(client,membership)=>{requireWritableMembership(membership.canWrite);await requirePlacementManager(client,scope);},
    apply:async client=>{
      if(body.roleCode==='system-administrator')await requireIndependentAdministrator(client,scope);
      const profile=await client.query(`SELECT code FROM public.staff_role_profiles
        WHERE code=$1 AND active AND assignable_by_head`,[body.roleCode]);
      if (body.roleCode==='vmms-operator' || !profile.rowCount) throw new ApiError(409,'ROLE_NOT_ASSIGNABLE','Choose an active role that the Head can assign.');
      const audience=(role:string)=>role==='vmms-operator'?'operator':['partner-administrator','partner-technician'].includes(role)?'partner':'staff';
      const existingRoles=await client.query(`SELECT role_code FROM public.staff_role_placements
        WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND state='active'`,
      [scope.organisationId,scope.siteId,body.staffUserId]);
      if(existingRoles.rows.some(row=>audience(row.role_code)!==audience(body.roleCode)))
        throw new ApiError(409,'ROLE_AUDIENCE_CONFLICT','Use separate accounts for Operator, partner and internal staff access.');
      const targetUser=await client.query('SELECT id FROM public.staff_users WHERE id=$1 AND active',[body.staffUserId]);
      const member=await client.query('SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id=$2 AND active',[body.staffUserId,scope.siteId]);
      if (!targetUser.rowCount||!member.rowCount) throw new ApiError(409,'STAFF_NOT_ACTIVE_AT_SITE','Choose a staff member with active access to this site.');
      requirePlacementTarget(scope.actorId,body.staffUserId);
      const current=await client.query(`SELECT id,revision,staff_user_id,role_code,reports_to_placement_id,state
        FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND role_code=$4 AND state='active' FOR UPDATE`,
      [scope.organisationId,scope.siteId,body.staffUserId,body.roleCode]);
      const row=current.rows[0] as {id:string;revision:number;staff_user_id:string;role_code:string;reports_to_placement_id:string|null;state:string}|undefined;
      await checkReportingChain(client,scope.siteId,body.reportsToPlacementId,body.staffUserId,row?.id??null);
      if (!row&&body.expectedVersion!==0) throw new ApiError(409,'STALE_VERSION','This role assignment changed. Refresh the staff list.');
      if (row&&row.revision!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','This role assignment changed. Refresh the staff list.');
      const previous=row?{id:row.id,revision:row.revision,staffUserId:row.staff_user_id,roleCode:row.role_code,reportsToPlacementId:row.reports_to_placement_id,state:row.state}:{revision:0,state:'absent'};
      const id=row?.id??randomUUID();
      const revision=(row?.revision??0)+1;
      if (row) {
        await client.query(`UPDATE public.staff_role_placements SET reports_to_placement_id=$1,revision=$2,updated_by=$3,updated_at=now()
          WHERE id=$4 AND organisation_id=$5 AND site_id=$6`,[body.reportsToPlacementId,revision,scope.actorId,id,scope.organisationId,scope.siteId]);
      } else {
        await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
          VALUES($1,$2,$3,'staff-role-placement')`,[id,scope.organisationId,scope.siteId]);
        await client.query(`INSERT INTO public.staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,reports_to_placement_id,revision,created_by,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,1,$7,$7)`,[id,scope.organisationId,scope.siteId,body.staffUserId,body.roleCode,body.reportsToPlacementId,scope.actorId]);
      }
      if(!row)await client.query('SELECT public.invalidate_staff_site_role_access($1)',[body.staffUserId]);
      const next={id,revision,staffUserId:body.staffUserId,roleCode:body.roleCode,reportsToPlacementId:body.reportsToPlacementId,state:'active'};
      await client.query(`INSERT INTO public.staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,reports_to_placement_id,state,changed_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,'active',$8)`,[scope.organisationId,scope.siteId,id,revision,body.staffUserId,body.roleCode,body.reportsToPlacementId,scope.actorId]);
      return {aggregateId:id,aggregateType:'staff-role-placement',version:revision,previous,next,reason:body.reason};
    },
    project:async (client,mutation)=>{
      const result=await client.query(`SELECT p.id,p.staff_user_id AS "staffUserId",u.display_name AS "displayName",u.username,
        jsonb_build_object('code',r.code,'label',r.label,'description',r.description,'assignableByHead',r.assignable_by_head) AS role,
        p.reports_to_placement_id AS "reportsToPlacementId",manager.display_name AS "reportsToName",p.revision,p.state
        FROM public.staff_role_placements p JOIN public.staff_users u ON u.id=p.staff_user_id
        JOIN public.staff_role_profiles r ON r.code=p.role_code
        LEFT JOIN public.staff_role_placements parent ON parent.id=p.reports_to_placement_id
        LEFT JOIN public.staff_users manager ON manager.id=parent.staff_user_id
        WHERE p.id=$1 AND p.organisation_id=$2 AND p.site_id=$3`,[mutation.aggregateId,scope.organisationId,scope.siteId]);
      return result.rows[0];
    },
  });
}

const endRoleSchema=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(500)}).strict();

export async function endRolePlacement(pool: Database, scope: Scope, commandId: string, placementId: string, input: z.infer<typeof endRoleSchema>) {
  const body=endRoleSchema.parse(input);
  const id=uuid.parse(placementId);
  return runStaffCommand(pool,{
    scope,commandId,operation:'workforce.role-ended',targetAggregateId:id,payload:{placementId:id,...body},responseSchema:placementSchema,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`workforce:${scope.organisationId}:${scope.siteId}`]),
    authorize:async(client,membership)=>{requireWritableMembership(membership.canWrite);await requirePlacementManager(client,scope);},
    apply:async client=>{
      const current=await client.query(`SELECT p.id,p.revision,p.staff_user_id,p.role_code,p.reports_to_placement_id,p.state
        FROM public.staff_role_placements p WHERE p.id=$1 AND p.organisation_id=$2 AND p.site_id=$3 FOR UPDATE`,[id,scope.organisationId,scope.siteId]);
      const row=current.rows[0] as {id:string;revision:number;staff_user_id:string;role_code:string;reports_to_placement_id:string|null;state:string}|undefined;
      if (!row||row.state!=='active') throw new ApiError(404,'ROLE_PLACEMENT_NOT_FOUND','This active staff role is not available at this site.');
      if (row.revision!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','This staff role changed. Refresh the staff list.');
      if(row.role_code==='system-administrator')await requireIndependentAdministrator(client,scope);
      if (row.role_code==='vmms-operator') throw new ApiError(403,'OPERATOR_ROLE_SEPARATE','The Head cannot manage VMMS Operator accounts.');
      if (row.role_code==='head-service-centre') {
        const otherHeads=await client.query(`SELECT count(*)::int AS count FROM public.staff_role_placements
          WHERE organisation_id=$1 AND site_id=$2 AND role_code='head-service-centre' AND state='active' AND id<>$3`,[scope.organisationId,scope.siteId,id]);
        if ((otherHeads.rows[0] as {count:number}).count===0)
          throw new ApiError(409,'LAST_HEAD_ROLE','Assign another Head before ending the last Head role at this site.');
      }
      if (row.staff_user_id===scope.actorId) throw new ApiError(403,'SELF_ELEVATION_DENIED','You cannot change your own management role.');
      const reports=await client.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND reports_to_placement_id=$3 AND state='active' LIMIT 1`,[scope.organisationId,scope.siteId,id]);
      if (reports.rowCount) throw new ApiError(409,'ACTIVE_REPORTS_TO_ROLE','Move active reporting lines before ending this role.');
      const previous={id:row.id,revision:row.revision,staffUserId:row.staff_user_id,roleCode:row.role_code,reportsToPlacementId:row.reports_to_placement_id,state:row.state};
      const revision=row.revision+1;
      await client.query(`UPDATE public.staff_role_placements SET state='ended',revision=$1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND site_id=$5`,[revision,scope.actorId,id,scope.organisationId,scope.siteId]);
      await client.query('SELECT public.invalidate_staff_site_role_access($1)',[row.staff_user_id]);
      const next={...previous,revision,state:'ended'};
      await client.query(`INSERT INTO public.staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,reports_to_placement_id,state,changed_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,'ended',$8)`,[scope.organisationId,scope.siteId,id,revision,row.staff_user_id,row.role_code,row.reports_to_placement_id,scope.actorId]);
      return {aggregateId:id,aggregateType:'staff-role-placement',version:revision,previous,next,reason:body.reason};
    },
    project:async client=>{
      const result=await client.query(`SELECT p.id,p.staff_user_id AS "staffUserId",u.display_name AS "displayName",u.username,
        jsonb_build_object('code',r.code,'label',r.label,'description',r.description,'assignableByHead',r.assignable_by_head) AS role,
        p.reports_to_placement_id AS "reportsToPlacementId",manager.display_name AS "reportsToName",p.revision,p.state
        FROM public.staff_role_placements p JOIN public.staff_users u ON u.id=p.staff_user_id
        JOIN public.staff_role_profiles r ON r.code=p.role_code
        LEFT JOIN public.staff_role_placements parent ON parent.id=p.reports_to_placement_id
        LEFT JOIN public.staff_users manager ON manager.id=parent.staff_user_id
        WHERE p.id=$1 AND p.organisation_id=$2 AND p.site_id=$3`,[id,scope.organisationId,scope.siteId]);
      return result.rows[0];
    },
  });
}

const managementRole=z.enum(['head-service-centre','system-administrator']);
export const roleSwitchInput=z.object({
  expectedPlacementId:uuid,expectedVersion:z.number().int().positive(),toRole:managementRole,
  reason:z.string().trim().min(1).max(500),
}).strict();
const roleSwitchResult=z.object({staffUserId:uuid,displayName:z.string(),placementId:uuid,
  revision:z.number().int().positive(),roleCode:managementRole});
type SwitchTarget={staff_user_id:string;display_name:string;id:string;revision:number;reports_to_placement_id:string|null;role_code:z.infer<typeof managementRole>};

async function switchTarget(client:PoolClient,scope:Scope,target:string):Promise<SwitchTarget> {
  if(target===scope.actorId)throw new ApiError(403,'SELF_ELEVATION_DENIED','An independent manager must change this account.');
  const result=await client.query(`SELECT p.id,p.revision,p.staff_user_id,p.role_code,p.reports_to_placement_id,u.display_name
    FROM public.staff_role_placements p JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active AND m.can_write
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'`,
    [scope.organisationId,scope.siteId,target]);
  const row=result.rows[0] as SwitchTarget|undefined;
  if(result.rowCount!==1||!row||!managementRole.safeParse(row.role_code).success)
    throw new ApiError(409,'SWITCH_TARGET_INVALID','The designated test account must have exactly one active management role.');
  return row;
}

export async function readRoleSwitch(pool:Database,scope:Scope,target:string) {
  return scoped(pool,scope,async client=>{
    await requirePlacementManager(client,scope);
    await requireIndependentAdministrator(client,scope);
    const row=await switchTarget(client,scope,target);
    return roleSwitchResult.parse({staffUserId:row.staff_user_id,displayName:row.display_name,placementId:row.id,revision:row.revision,roleCode:row.role_code});
  });
}

export async function switchStaffRole(pool:Database,scope:Scope,commandId:string,target:string,input:z.infer<typeof roleSwitchInput>) {
  const body=roleSwitchInput.parse(input);
  return runStaffCommand(pool,{
    scope,commandId,operation:'workforce.test-role-switched',targetAggregateId:target,payload:body,responseSchema:roleSwitchResult,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`workforce:${scope.organisationId}:${scope.siteId}`]),
    authorize:async(client,membership)=>{requireWritableMembership(membership.canWrite);await requireIndependentAdministrator(client,scope);},
    apply:async client=>{
      const row=await switchTarget(client,scope,target);
      if(row.id!==body.expectedPlacementId||row.revision!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','Refresh the test account role before switching.');
      if(row.role_code===body.toRole)throw new ApiError(409,'ROLE_UNCHANGED','Choose the other management role.');
      const reports=await client.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND reports_to_placement_id=$3 AND state='active' LIMIT 1`,[scope.organisationId,scope.siteId,row.id]);
      if(reports.rowCount)throw new ApiError(409,'ACTIVE_REPORTS_TO_ROLE','Move active reporting lines before switching.');
      if(row.role_code==='head-service-centre'){
        const heads=await client.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND role_code='head-service-centre' AND state='active' AND id<>$3 LIMIT 1`,[scope.organisationId,scope.siteId,row.id]);
        if(!heads.rowCount)throw new ApiError(409,'LAST_HEAD_ROLE','Assign another Head before switching the last Head.');
      }
      const profile=await client.query(`SELECT 1 FROM public.staff_role_profiles WHERE code=$1 AND active AND assignable_by_head`,[body.toRole]);
      if(!profile.rowCount)throw new ApiError(409,'ROLE_NOT_ASSIGNABLE','The requested role is unavailable.');
      const id=randomUUID(),revision=row.revision+1;
      await client.query(`UPDATE public.staff_role_placements SET state='ended',revision=$1,updated_by=$2,updated_at=now() WHERE id=$3 AND organisation_id=$4 AND site_id=$5`,[revision,scope.actorId,row.id,scope.organisationId,scope.siteId]);
      await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')`,[id,scope.organisationId,scope.siteId]);
      await client.query(`INSERT INTO public.staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by,reports_to_placement_id) VALUES($1,$2,$3,$4,$5,1,$6,$6,$7)`,[id,scope.organisationId,scope.siteId,target,body.toRole,scope.actorId,row.reports_to_placement_id]);
      for(const [placement,version,role,state] of [[row.id,revision,row.role_code,'ended'],[id,1,body.toRole,'active']]){
        await client.query(`INSERT INTO public.staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by,reports_to_placement_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[scope.organisationId,scope.siteId,placement,version,target,role,state,scope.actorId,row.reports_to_placement_id]);
      }
      await client.query('SELECT public.invalidate_staff_site_role_access($1)',[target]);
      return {aggregateId:row.id,aggregateType:'staff-role-placement',version:revision,
        previous:{placementId:row.id,roleCode:row.role_code},next:{placementId:id,roleCode:body.toRole},reason:body.reason};
    },
    project:async client=>{
      const result=await client.query(`SELECT p.staff_user_id AS "staffUserId",u.display_name AS "displayName",p.id AS "placementId",p.revision,p.role_code AS "roleCode"
        FROM public.staff_role_placements p JOIN public.staff_users u ON u.id=p.staff_user_id
        WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'`,[scope.organisationId,scope.siteId,target]);
      return roleSwitchResult.parse(result.rows[0]);
    },
  });
}
