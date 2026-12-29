import type { PoolClient } from 'pg';
import { ApiError } from './errors.js';
import { type Database, scoped, type Scope } from './db.js';

export const workOrderReadRoles = [
  'system-administrator',
  'head-service-centre',
  'ev-team-lead',
  'ice-team-lead',
  'supervisor',
  'technician-engineer-trainee',
  'service-advisor',
  'quality-inspector',
  'parts-inventory',
  'parts-logistics',
  'warranty-customer-support',
  'ev-hv-specialist',
] as const;

export async function requireWorkOrderReadAccess(pool: Database, scope: Scope): Promise<void> {
  await scoped(pool, scope, client => requireWorkOrderReadAccessInTransaction(client, scope));
}

export async function requireWorkOrderReadAccessInTransaction(client: PoolClient, scope: Scope): Promise<void> {
    const result = await client.query(`SELECT EXISTS (
      SELECT 1
      FROM public.staff_role_placements placement
      JOIN public.staff_role_profiles profile ON profile.code=placement.role_code AND profile.active
      JOIN public.memberships membership ON membership.user_id=placement.staff_user_id
        AND membership.site_id=placement.site_id AND membership.active
      WHERE placement.organisation_id=$1 AND placement.site_id=$2 AND placement.staff_user_id=$3
        AND placement.state='active' AND placement.role_code=ANY($4::text[])
    ) AS allowed`, [scope.organisationId, scope.siteId, scope.actorId, workOrderReadRoles]);
    if (result.rows[0]?.allowed !== true) {
      throw new ApiError(403, 'WORK_ORDER_ROLE_REQUIRED', 'Your work role does not include access to work orders.');
    }
}

/** Parts-only membership provides work-order context, not workshop editing authority. */
export async function rejectPartsOnlyWorkshopEdit(client: PoolClient, scope: Scope, allowCustomerSupport = false) {
  const result = await client.query(`SELECT
    bool_or(p.role_code IN ('parts-inventory','parts-logistics','warranty-customer-support','ev-hv-specialist')) AS parts,
    bool_or(p.role_code=ANY($4::text[])) AS other_workshop
    FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'`,
    [scope.organisationId,scope.siteId,scope.actorId,workOrderReadRoles.filter(role=>role!=='parts-inventory'&&role!=='parts-logistics'&&role!=='ev-hv-specialist'&&(allowCustomerSupport||role!=='warranty-customer-support'))]);
  if (result.rows[0]?.parts && !result.rows[0]?.other_workshop) {
    throw new ApiError(403,'ROLE_REQUIRED','Your role provides work-order context only. An authorised workshop role is required to edit this record.');
  }
}
