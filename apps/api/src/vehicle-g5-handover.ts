import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { type Database, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';
import { lockVehicleFinancePeriod } from './vehicle-refunds.js';

const input = z.object({
  workOrderId: uuid, expectedWorkOrderVersion: z.number().int().positive(),
  technicalReleaseId: uuid, invoiceRevisionId: uuid,
  recipientName: z.string().trim().min(1).max(200),
  custodyReference: z.string().trim().min(1).max(200),
  handoverNotes: z.string().trim().min(1).max(2000),
}).strict();
const result = z.object({
  id: uuid, workOrderId: uuid, state: z.literal('commercially-closed'),
  paidMinor: z.string(), currency: z.string(), createdAt: z.string(),
}).strict();

export async function recordG5CommercialHandover(pool: Database, scope: Scope, commandId: string, raw: unknown) {
  const body = input.parse(raw);
  let grant: { id: string; grant_revision: number };
  return runStaffCommand(pool, {
    scope, commandId, operation: 'vehicle.g5-commercial-handover', targetAggregateId: body.workOrderId,
    payload: body, responseSchema: result,
    lockSerializationRoots: async client => {
      await lockVehicleFinancePeriod(client, scope);
      await lockWorkOrderRoot(client, scope, body.workOrderId);
    },
    authorize: async (client, membership) => {
      if (!membership.canWrite) throw new ApiError(403, 'READ_ONLY', 'Writable membership required.');
      const row = await client.query('SELECT public.lock_vehicle_g5_grant() AS snapshot');
      if (!row.rows[0]?.snapshot) throw new ApiError(403, 'G5_GRANT_REQUIRED', 'Current commercial handover authority is required.');
      grant = z.object({ id: uuid, grant_revision: z.number().int().positive() }).parse(row.rows[0].snapshot);
    },
    apply: async client => {
      const args = [scope.organisationId, scope.siteId, body.workOrderId];
      const work = await client.query('SELECT version,client_party_id FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3', args);
      if (!work.rowCount) throw new ApiError(404, 'WORK_ORDER_NOT_FOUND', 'Work order not found.');
      const version = z.number().int().positive().parse(work.rows[0].version);
      if (version !== body.expectedWorkOrderVersion) throw new ApiError(409, 'STALE_VERSION', 'Refresh the work order before handover.');
      const prior = await client.query('SELECT 1 FROM public.vehicle_g5_handover_decisions WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3', args);
      if (prior.rowCount) throw new ApiError(409, 'HANDOVER_ALREADY_RECORDED', 'Commercial handover is already recorded.');
      // G4 records the version it checked, then increments the work order once.
      const release = await client.query(`SELECT id FROM public.vehicle_technical_release_decisions
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=$4 AND collection_zone_reference IS NOT NULL`,
        [...args, body.technicalReleaseId]);
      if (!release.rowCount) throw new ApiError(409, 'TECHNICAL_RELEASE_REQUIRED', 'A current technical release is required.');
      const inspection=await client.query(`SELECT outcome,work_order_version FROM public.vehicle_post_release_inspections
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND release_id=$4
        ORDER BY work_order_version DESC LIMIT 1`,[...args,body.technicalReleaseId]);
      if(!inspection.rowCount||inspection.rows[0].outcome!=='passed'||inspection.rows[0].work_order_version!==version-1)
        throw new ApiError(409,'POST_RELEASE_INSPECTION_REQUIRED','A current passing post-release inspection is required.');

      const holds = await client.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
        AND NOT EXISTS (SELECT 1 FROM public.work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
        AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`, args);
      if (holds.rowCount) throw new ApiError(409, 'SAFETY_HOLD_OPEN', 'Resolve safety holds before commercial handover.');
      const invoice = await client.query(`SELECT id,total_minor,currency_code,payer_party_id FROM public.vehicle_invoice_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=$4 AND state='issued'`, [...args, body.invoiceRevisionId]);
      if (!invoice.rowCount) throw new ApiError(409, 'ISSUED_INVOICE_REQUIRED', 'An issued invoice is required.');
      if (invoice.rows[0].payer_party_id !== work.rows[0].client_party_id) throw new ApiError(409, 'PAYER_MISMATCH', 'Invoice payer does not match the work order client.');
      const otherInvoices = await client.query(`SELECT 1 FROM public.vehicle_invoice_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND state='issued' AND id<>$4 LIMIT 1`,
        [...args, body.invoiceRevisionId]);
      if (otherInvoices.rowCount) throw new ApiError(409, 'MULTIPLE_INVOICES_REVIEW_REQUIRED', 'Reconcile all issued invoices before handover.');
      const balance = await client.query(`SELECT
        (SELECT coalesce(sum(a.amount_minor),0) FROM public.vehicle_payment_allocations a
          WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.invoice_revision_id=$3) AS allocated,
        (SELECT coalesce(sum(r.amount_minor),0) FROM public.vehicle_refund_postings r
          JOIN public.vehicle_payment_allocations a ON a.organisation_id=r.organisation_id AND a.site_id=r.site_id AND a.id=r.allocation_id
          WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.invoice_revision_id=$3) AS refunded,
        (SELECT coalesce(sum(n.amount_minor),0) FROM public.vehicle_refund_credit_notes n
          JOIN public.vehicle_payment_allocations a ON a.organisation_id=n.organisation_id AND a.site_id=n.site_id AND a.id=n.allocation_id
          WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.invoice_revision_id=$3) AS credited,
        EXISTS(SELECT 1 FROM public.vehicle_refund_proposals p
          JOIN public.vehicle_payment_allocations a ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.id=p.allocation_id
          WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.invoice_revision_id=$3
          AND NOT EXISTS(SELECT 1 FROM public.vehicle_refund_postings r WHERE r.organisation_id=p.organisation_id AND r.site_id=p.site_id AND r.refund_id=p.id)) AS pending_refund`,
        [scope.organisationId, scope.siteId, body.invoiceRevisionId]);
      const b = balance.rows[0];
      if (b.pending_refund) throw new ApiError(409, 'REFUND_PENDING', 'Resolve pending refunds before commercial handover.');
      const paid = BigInt(b.allocated) - BigInt(b.refunded);
      const due = BigInt(invoice.rows[0].total_minor) - BigInt(b.credited);
      if (due < 0n || paid < 0n || paid !== due) throw new ApiError(409, 'COMMERCIAL_BALANCE_OPEN', 'Verified allocations do not settle the net issued invoice.');
      const id = randomUUID();
      const inserted = await client.query(`INSERT INTO public.vehicle_g5_handover_decisions
        (id,organisation_id,site_id,work_order_id,technical_release_id,invoice_revision_id,paid_minor,currency_code,
        recipient_name,custody_reference,handover_notes,decided_by,decision_grant_id,command_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING created_at`,
        [id, scope.organisationId, scope.siteId, body.workOrderId, body.technicalReleaseId, body.invoiceRevisionId,
          paid.toString(), invoice.rows[0].currency_code, body.recipientName, body.custodyReference, body.handoverNotes,
          scope.actorId, grant.id, commandId]);
      await client.query('UPDATE public.work_orders SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3', args);
      const created = inserted.rows[0].created_at as Date;
      return { aggregateId: body.workOrderId, aggregateType: 'work-order', version: version + 1,
        previous: { version, authority: grant },
        next: { id, workOrderId: body.workOrderId, state: 'commercially-closed', paidMinor: paid.toString(),
          currency: invoice.rows[0].currency_code, createdAt: created.toISOString() }, reason: body.handoverNotes };
    },
    project: async (_client, mutation) => result.parse(mutation.next),
  });
}
