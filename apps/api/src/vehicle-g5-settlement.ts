import type {PoolClient} from 'pg';
import type {Scope} from './db.js';
import {ApiError} from './errors.js';

// Call under the finance and work-order locks when committing a handover.
export async function readG5Settlement(client:PoolClient,scope:Scope,orderId:string,invoiceRevisionId:string,clientPartyId:string) {
  const args=[scope.organisationId,scope.siteId,orderId];
  const invoice = await client.query(`SELECT id,total_minor,currency_code,payer_party_id FROM public.vehicle_invoice_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=$4 AND state='issued'`, [...args, invoiceRevisionId]);
  if (!invoice.rowCount) throw new ApiError(409, 'ISSUED_INVOICE_REQUIRED', 'An issued invoice is required.');
  if (invoice.rows[0].payer_party_id !== clientPartyId) throw new ApiError(409, 'PAYER_MISMATCH', 'Invoice payer does not match the work order client.');
  const otherInvoices = await client.query(`SELECT 1 FROM public.vehicle_invoice_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND state='issued' AND id<>$4 LIMIT 1`,
    [...args, invoiceRevisionId]);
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
    [scope.organisationId, scope.siteId, invoiceRevisionId]);
  const b = balance.rows[0];
  if (b.pending_refund) throw new ApiError(409, 'REFUND_PENDING', 'Resolve pending refunds before commercial handover.');
  const paid = BigInt(b.allocated) - BigInt(b.refunded);
  const due = BigInt(invoice.rows[0].total_minor) - BigInt(b.credited);
  if (due < 0n || paid < 0n || paid !== due) throw new ApiError(409, 'COMMERCIAL_BALANCE_OPEN', 'Verified allocations do not settle the net issued invoice.');
  return {paidMinor:paid.toString(),currency:invoice.rows[0].currency_code as string};
}
