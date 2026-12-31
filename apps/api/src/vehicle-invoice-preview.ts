import { createHash, randomUUID } from 'node:crypto';
import { scoped, type Database, type Scope } from './db.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

/** Read-only projection. This never creates an invoice, reserves a number or grants clearance. */
export async function readVehicleInvoicePreview(db: Database, scope: Scope, workOrderId: string) {
  return scoped(db, scope, async client => {
    await requireActiveReadMembership(client, scope);
    for (const capability of ['finance.report.read', 'finance.invoice.read', 'invoice.check']) {
      const result = await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot', [capability]);
      if (!result.rows[0]?.snapshot) throw new ApiError(403, 'FINANCE_REPORT_GRANT_REQUIRED',
        'Current reporting, invoice-read and invoice-check grants are required.');
    }
    const args = [scope.organisationId, scope.siteId, workOrderId];
    const order = await client.query(`SELECT w.reference,w.client_party_id,p.display_name AS payer
      FROM public.work_orders w LEFT JOIN public.parties p
      ON p.organisation_id=w.organisation_id AND p.id=w.client_party_id
      WHERE w.organisation_id=$1 AND w.site_id=$2 AND w.id=$3`, args);
    if (!order.rowCount) throw new ApiError(404, 'WORK_ORDER_NOT_FOUND', 'The work order is not available.');
    // Approved charge records and policies are immutable. Preserve their IDs in the snapshot.
    const sources = await client.query(`SELECT s.id,s.source_kind,s.source_record_id,s.currency_code,
      s.amount_minor::text, EXISTS(SELECT 1 FROM public.vehicle_invoice_source_links l
      WHERE l.organisation_id=s.organisation_id AND l.site_id=s.site_id AND l.source_id=s.id) AS linked
      FROM public.vehicle_billing_approved_sources s
      WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.work_order_id=$3 ORDER BY s.id LIMIT 101`, args);
    if ((sources.rowCount ?? 0) > 100) throw new ApiError(409, 'PREVIEW_LIMIT', 'Too many charges for one preview.');
    const policies = await client.query(`SELECT id,currency_code FROM public.vehicle_billing_policies
      WHERE organisation_id=$1 AND site_id=$2 AND effective_from<=clock_timestamp()
      AND (effective_until IS NULL OR effective_until>clock_timestamp()) ORDER BY id`,
      [scope.organisationId, scope.siteId]);
    const blockers: string[] = [];
    if (!order.rows[0].client_party_id || !order.rows[0].payer) blockers.push('Paying client is not confirmed.');
    if (!sources.rowCount) blockers.push('No approved charge records are available.');
    if (policies.rowCount !== 1) blockers.push('A single effective Finance policy is required.');
    if (sources.rows.some(row => row.linked)) blockers.push('One or more charges are already linked to an invoice.');
    const currency = policies.rowCount === 1 ? policies.rows[0].currency_code as string : null;
    if (currency && sources.rows.some(row => row.currency_code !== currency)) blockers.push('Charge currencies differ from the Finance policy.');
    const lines = sources.rows.map(row => ({
      id: row.id as string, sourceRecordId: row.source_record_id as string,
      kind: row.source_kind as string, currency: row.currency_code as string,
      amountMinor: row.amount_minor as string, linked: row.linked as boolean,
    }));
    const snapshot = {
      workOrderId, payerId: order.rows[0].client_party_id as string | null,
      policyId: policies.rowCount === 1 ? policies.rows[0].id as string : null, lines,
    };
    const snapshotHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    const subtotalMinor = blockers.length || !currency ? null :
      lines.reduce((sum, line) => sum + BigInt(line.amountMinor), 0n).toString();
    await recordSensitiveRead(client, scope, 'vehicle-billing-workspace-read-prepared', lines.length, randomUUID());
    return {
      workOrderReference: order.rows[0].reference as string, payer: order.rows[0].payer as string | null,
      snapshot, snapshotHash, blockers, currency, subtotalMinor, issuable: false as const,
    };
  });
}
