import { z } from 'zod';
import type { PoolClient } from 'pg';
import { runStaffCommand } from './commands.js';
import type { Database, Scope } from './db.js';
import { scoped, uuid } from './db.js';
import { ApiError } from './errors.js';

const periodResult = z.object({
  periodId: uuid, state: z.literal('locked'), lockedAt: z.iso.datetime({ offset: true }),
});
const ownStatement = z.object({
  periodId: uuid, revision: z.number().int().positive(), currency: z.string(),
  baseMinor: z.string(), topUpMinor: z.string(), deductionsMinor: z.string(),
  netMinor: z.string(), approvedAt: z.iso.datetime({ offset: true }),
});

async function requirePayrollGrant(client: PoolClient, _scope: Scope, capability: string) {
  const found = await client.query('SELECT public.lock_vehicle_payroll_grant($1) AS grant', [capability]);
  if (!found.rows[0]?.grant) throw new ApiError(403, 'PAYROLL_GRANT_REQUIRED', 'Current payroll authority is required.');
}

/** Lock an approved period. No payroll amount or settlement is changed here. */
export async function lockVehiclePayrollPeriod(
  pool: Database, scope: Scope, commandId: string, periodId: string, reason: string,
) {
  const id = uuid.parse(periodId);
  const note = z.string().trim().min(1).max(500).parse(reason);
  return runStaffCommand(pool, {
    scope, commandId, operation: 'payroll.period-locked', targetAggregateId: id,
    payload: { periodId: id, reason: note }, responseSchema: periodResult,
    lockSerializationRoots: async client => {
      const row = await client.query(
        'SELECT id FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
        [scope.organisationId, scope.siteId, id],
      );
      if (!row.rowCount) throw new ApiError(404, 'NOT_FOUND', 'Payroll period is unavailable.');
    },
    authorize: async (client, membership) => {
      if (!membership.canWrite) throw new ApiError(403, 'READ_ONLY', 'Write access is required.');
      await requirePayrollGrant(client, scope, 'payroll.period.lock');
      await requirePayrollGrant(client, scope, 'payroll.period.read');
    },
    apply: async client => {
      const updated = await client.query(
        `UPDATE public.remuneration_periods
         SET state='locked', locked_by=$4, locked_at=clock_timestamp()
         WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND state='approved'
           AND policy_revision_id IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM public.remuneration_statement_revisions s
             WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.period_id=$3
           )
         RETURNING id`,
        [scope.organisationId, scope.siteId, id, scope.actorId],
      );
      if (!updated.rowCount) throw new ApiError(409, 'PAYROLL_NOT_READY', 'Approve a policy and statements before locking the period.');
      return { aggregateId: id, aggregateType: 'remuneration-period', version: 3,
        previous: { state: 'approved' }, next: { state: 'locked' }, reason: note };
    },
    project: async client => {
      const result = await client.query(
        'SELECT id AS "periodId",state,locked_at AS "lockedAt" FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId, scope.siteId, id],
      );
      const row = result.rows[0] as {periodId:string;state:string;lockedAt:Date};
      return periodResult.parse({...row, lockedAt:row.lockedAt.toISOString()});
    },
  });
}

/** Database RLS limits this query to the signed-in employee's own statement. */
export async function readOwnVehiclePayrollStatements(pool: Database, scope: Scope) {
  return scoped(pool, scope, async client => {
    const membership = await client.query('SELECT public.lock_membership($1,$2) AS can_write', [scope.actorId, scope.siteId]);
    if ((membership.rows[0] as {can_write: boolean|null}|undefined)?.can_write == null)
      throw new ApiError(403, 'SITE_FORBIDDEN', 'Active site access is required.');
    const rows = await client.query(
      `SELECT period_id AS "periodId",revision,currency_code AS currency,
         base_minor::text AS "baseMinor",top_up_minor::text AS "topUpMinor",
         deductions_minor::text AS "deductionsMinor",net_minor::text AS "netMinor",
         approved_at AS "approvedAt"
       FROM public.remuneration_statement_revisions
       WHERE organisation_id=$1 AND site_id=$2 AND employee_id=$3
         AND revision=(
           SELECT max(s2.revision) FROM public.remuneration_statement_revisions s2
           WHERE s2.organisation_id=$1 AND s2.site_id=$2
             AND s2.employee_id=$3 AND s2.period_id=remuneration_statement_revisions.period_id
         )
       ORDER BY approved_at DESC LIMIT 24`,
      [scope.organisationId, scope.siteId, scope.actorId],
    );
    return z.array(ownStatement).parse(rows.rows.map((row: Record<string, unknown>) => ({
      ...row, approvedAt: (row.approvedAt as Date).toISOString(),
    })));
  });
}

const ownProfile = z.object({
  employmentClass: z.enum(['permanent','casual','partner-affiliated','independent']),
  employmentStart: z.string(), employmentEnd: z.string().nullable(),
  payrollStart: z.string().nullable(), displayJobTitle: z.string().nullable(),
  profileRevision: z.number().int().positive(),
});

/** The caller's own current employment classification, without management payroll totals. */
export async function readOwnVehicleEmployeeProfile(pool: Database, scope: Scope) {
  return scoped(pool, scope, async client => {
    const membership = await client.query('SELECT public.lock_membership($1,$2) AS can_write', [scope.actorId, scope.siteId]);
    if ((membership.rows[0] as {can_write: boolean|null}|undefined)?.can_write == null)
      throw new ApiError(403, 'SITE_FORBIDDEN', 'Active site access is required.');
    const result = await client.query(
      `SELECT employment_class AS "employmentClass",employment_start::text AS "employmentStart",
       employment_end::text AS "employmentEnd",payroll_start::text AS "payrollStart",
       display_job_title AS "displayJobTitle",profile_revision AS "profileRevision"
       FROM public.vehicle_employee_profiles
       WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3
       ORDER BY profile_revision DESC LIMIT 1`,
      [scope.organisationId, scope.siteId, scope.actorId],
    );
    return result.rowCount ? ownProfile.parse(result.rows[0]) : null;
  });
}

const preparedPeriod = z.object({periodId:uuid,state:z.literal('draft'),policyRevisionId:uuid});
/** Opens a draft period under an already approved, effective policy. */
export async function prepareVehiclePayrollPeriod(
  pool:Database,scope:Scope,commandId:string,
  schemeRaw:'mobile-collective'|'workshop',policyRevisionIdRaw:string,
  periodStartRaw:string,periodEndRaw:string,reasonRaw:string,
) {
  const scheme=z.enum(['mobile-collective','workshop']).parse(schemeRaw);
  const policyRevisionId=uuid.parse(policyRevisionIdRaw);
  const start=z.iso.date().parse(periodStartRaw);
  const end=z.iso.date().parse(periodEndRaw);
  if(end<=start) throw new ApiError(400,'INVALID_PERIOD','Period end must follow start.');
  const reason=z.string().trim().min(1).max(500).parse(reasonRaw);
  const periodId=uuid.parse(commandId);
  return runStaffCommand(pool,{
    scope,commandId,operation:'payroll.period-prepared',targetAggregateId:periodId,
    payload:{scheme,policyRevisionId,start,end,reason},responseSchema:preparedPeriod,
    lockSerializationRoots:client=>client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`payroll-period:${scope.organisationId}:${scope.siteId}:${scheme}:${start}`]).then(()=>{}),
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Write access is required.');
      await requirePayrollGrant(client,scope,'payroll.period.prepare');
      await requirePayrollGrant(client,scope,'payroll.period.read');
    },
    apply:async client=>{
      const policy=await client.query(
        `SELECT id FROM public.vehicle_payroll_policy_revisions
         WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scheme=$4
           AND effective_from<=$5::date
           AND (effective_until IS NULL OR effective_until>=$6::date)`,
        [scope.organisationId,scope.siteId,policyRevisionId,scheme,start,end],
      );
      if(!policy.rowCount) throw new ApiError(409,'POLICY_NOT_EFFECTIVE','Approved policy does not cover this period.');
      const overlap=await client.query(
        `SELECT 1 FROM public.remuneration_periods
         WHERE organisation_id=$1 AND site_id=$2 AND scheme=$3
           AND period_start<$5::date AND period_end>$4::date LIMIT 1`,
        [scope.organisationId,scope.siteId,scheme,start,end],
      );
      if(overlap.rowCount) throw new ApiError(409,'PERIOD_OVERLAP','A payroll period already covers these dates.');
      await client.query(
        "INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'remuneration-period')",
        [periodId,scope.organisationId,scope.siteId],
      );
      await client.query(
        `INSERT INTO public.remuneration_periods
          (id,organisation_id,site_id,scheme,period_start,period_end,policy_revision_id,prepared_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [periodId,scope.organisationId,scope.siteId,scheme,start,end,policyRevisionId,scope.actorId],
      );
      return {aggregateId:periodId,aggregateType:'remuneration-period',version:1,
        previous:null,next:{state:'draft',policyRevisionId},reason};
    },
    project:async()=>({periodId,state:'draft' as const,policyRevisionId}),
  });
}
