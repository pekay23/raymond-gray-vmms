import type { PoolClient } from 'pg';
import { ApiError } from './errors.js';
import { uuid, type Scope } from './db.js';

export type SensitiveReadAction =
  | 'catchment-read-prepared'
  | 'hv-responsibilities-read-prepared'
  | 'vehicle-technical-policy-read-prepared'
  | 'parts-inventory-read-prepared'
  | 'parts-catalogue-read-prepared'
  | 'parts-requests-read-prepared'
  | 'quality-inspection-report-read-prepared'
  | 'vehicle-payroll-workspace-read-prepared'
  | 'legacy-vehicle-read-prepared'
  | 'legacy-vehicle-detail-prepared'
  | 'vehicle-rate-read-prepared'
  | 'vehicle-public-rate-read-prepared'
  | 'vehicle-financial-documents-read-prepared'
  | 'vehicle-ledger-read-prepared'
  | 'vehicle-ledger-report-read-prepared'
  | 'vehicle-hr-read-prepared'
  | 'vehicle-hr-document-read-prepared'
  | 'vehicle-refunds-read-prepared'
  | 'ev-assessment-read-prepared'
  | 'ev-report-download-prepared'
  | 'platform-failed-transfers-read-prepared'
  | 'partner-claims-read-prepared'
  | 'partner-tasks-read-prepared'
  | 'vehicle-g5-settlement-read-prepared'
  | 'vehicle-billing-workspace-read-prepared'
  | 'vehicle-finance-report-read-prepared'
  | 'work-order-queue-read-prepared'
  | 'vehicle-lookup-read-prepared'
  | 'client-lookup-read-prepared'
  | 'party-lookup-read-prepared'
  | 'workforce-organogram-read-prepared'
  | 'workforce-overview-read-prepared'
  | 'workforce-site-activity-read-prepared'
  | 'staff-messages-read-prepared'
  | 'staff-account-requests-read-prepared'
  | 'staff-site-access-read-prepared'
  | 'staff-account-audit-read-prepared'
  | 'customer-enquiry-read-prepared'
  | 'service-request-read-prepared'
  | 'vehicle-sales-history-read-prepared'
  | 'vehicle-service-history-read-prepared'
  | 'work-order-task-activity-read-prepared'
  | 'work-order-task-work-entries-read-prepared'
  | 'work-order-task-work-evidence-options-read-prepared'
  | 'work-order-service-report-read-prepared'
  | 'work-order-source-reports-read-prepared'
  | 'vehicle-learning-activity-read-prepared'
  | 'vehicle-learning-review-queue-read-prepared'
  | 'vehicle-learning-library-read-prepared'
  | 'finance-configuration-draft-read-prepared'
  | 'work-order-checklists-read-prepared'
  | 'my-task-checklist-items-read'
  | 'work-order-checklist-outcomes-read-prepared'
  | 'work-order-checklist-report-read-prepared'
  | 'work-order-scope-proposals-read-prepared'
  | 'work-order-scope-payer-responses-read-prepared'
  | 'work-order-task-labor-read-prepared'
  | 'work-order-task-review-queue-read-prepared'
  | 'work-order-diagnostic-review-queue-read-prepared'
  | 'work-order-checklist-review-queue-read-prepared';

/** Hold current membership through the read and its committed audit event. */
export async function requireActiveReadMembership(client: PoolClient, scope: Scope): Promise<boolean> {
  const membership = await client.query<{ can_write: boolean | null }>(
    'SELECT public.lock_membership($1,$2) AS can_write',
    [scope.actorId, scope.siteId],
  );
  if (membership.rows[0]?.can_write == null) {
    throw new ApiError(403, 'SITE_FORBIDDEN', 'You do not have active access to this site.');
  }
  return membership.rows[0].can_write;
}

/** Record only bounded metadata for a successfully prepared sensitive projection. */
export async function recordSensitiveRead(
  client: PoolClient,
  scope: Scope,
  action: SensitiveReadAction,
  resultCount: number,
  requestId: string,
): Promise<void> {
  if (!Number.isInteger(resultCount) || resultCount < 0 || resultCount > 100) {
    throw new Error('Sensitive read result count is outside the supported range.');
  }
  await client.query(`INSERT INTO public.sensitive_read_events
    (organisation_id,site_id,actor_id,action,projection_revision,result_count,request_id)
    VALUES($1,$2,$3,$4,1,$5,$6)`,
  [scope.organisationId, scope.siteId, scope.actorId, action, resultCount, uuid.parse(requestId)]);
}
