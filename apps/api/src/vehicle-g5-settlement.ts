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
  const review=await readG5InvoiceBalance(client,scope,invoiceRevisionId,invoice.rows[0],clientPartyId);
  if (review.pendingRefund) throw new ApiError(409, 'REFUND_PENDING', 'Resolve pending refunds before commercial handover.');
  if (!review.settled) throw new ApiError(409, 'COMMERCIAL_BALANCE_OPEN', 'Verified allocations do not settle the net issued invoice.');
  return {paidMinor:review.paidMinor,currency:review.currency};
}

/** Per-invoice amounts only. This does not authorise a handover or net different payers. */
export async function readG5InvoiceBalance(client:PoolClient,scope:Scope,invoiceId:string,
  invoice:{total_minor:string;currency_code:string;payer_party_id:string},clientPartyId:string) {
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
    [scope.organisationId, scope.siteId, invoiceId]);
  const b = balance.rows[0];
  const paid = BigInt(b.allocated) - BigInt(b.refunded);
  const due = BigInt(invoice.total_minor) - BigInt(b.credited);
  const payerMatches=invoice.payer_party_id===clientPartyId;
  return {currency:invoice.currency_code,totalMinor:String(invoice.total_minor),allocatedMinor:String(b.allocated),
    refundedMinor:String(b.refunded),creditedMinor:String(b.credited),paidMinor:paid.toString(),dueMinor:due.toString(),
    pendingRefund:b.pending_refund===true,payerMatches,
    settled:payerMatches&&!b.pending_refund&&due>=0n&&paid>=0n&&paid===due};
}
