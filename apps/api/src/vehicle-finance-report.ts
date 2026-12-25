import { randomUUID } from 'node:crypto';
import { type Database, type Scope, scoped } from './db.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

/** Site totals only. Values are minor units, grouped by currency. */
export async function readVehicleFinanceReport(pool:Database,scope:Scope) {
 return scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  for(const capability of ['finance.report.read','finance.invoice.read']) {
   const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
   if(!grant.rows[0]?.snapshot) throw new ApiError(403,'FINANCE_REPORT_GRANT_REQUIRED','Current reporting and invoice-read grants are required.');
  }
  const result=await client.query(`WITH latest AS (
    SELECT DISTINCT ON(invoice_id) invoice_id,id,state,currency_code,total_minor,created_at
    FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2
    ORDER BY invoice_id,revision DESC
   ), invoices AS (
    SELECT * FROM latest WHERE state='issued'
   ), allocated AS (
    SELECT a.invoice_revision_id,sum(a.amount_minor) AS amount
    FROM vehicle_payment_allocations a WHERE a.organisation_id=$1 AND a.site_id=$2
    GROUP BY a.invoice_revision_id
   ), credits AS (
    SELECT a.invoice_revision_id,sum(c.amount_minor) AS amount
    FROM vehicle_refund_credit_notes c JOIN vehicle_payment_allocations a
      ON a.organisation_id=c.organisation_id AND a.site_id=c.site_id AND a.id=c.allocation_id
    WHERE c.organisation_id=$1 AND c.site_id=$2 GROUP BY a.invoice_revision_id
   ), totals AS (
    SELECT i.currency_code,count(*)::int AS invoice_count,sum(i.total_minor) AS gross_invoiced,
     sum(coalesce(c.amount,0)) AS credited,sum(i.total_minor-coalesce(c.amount,0)) AS invoiced,
     sum(coalesce(a.amount,0)-coalesce(c.amount,0)) AS allocated,
     sum(i.total_minor-coalesce(a.amount,0)) AS outstanding,
     sum(CASE WHEN i.created_at<clock_timestamp()-interval '30 days'
       THEN i.total_minor-coalesce(a.amount,0) ELSE 0 END) AS outstanding_over_30_days
    FROM invoices i LEFT JOIN allocated a ON a.invoice_revision_id=i.id
    LEFT JOIN credits c ON c.invoice_revision_id=i.id GROUP BY i.currency_code
   ), payments AS (
    SELECT currency_code,sum(amount_minor) AS verified
    FROM finance_verified_external_payments WHERE organisation_id=$1 AND site_id=$2 GROUP BY currency_code
   ), refunds AS (
    SELECT currency_code,sum(amount_minor) AS refunded FROM vehicle_refund_postings
    WHERE organisation_id=$1 AND site_id=$2 GROUP BY currency_code
   ) SELECT coalesce(t.currency_code,p.currency_code) AS currency,
     coalesce(t.invoice_count,0)::int AS "invoiceCount",coalesce(t.invoiced,0)::text AS "invoicedMinor",
     coalesce(t.gross_invoiced,0)::text AS "grossInvoicedMinor",coalesce(t.credited,0)::text AS "creditedMinor",
     coalesce(t.allocated,0)::text AS "allocatedMinor",coalesce(t.outstanding,0)::text AS "outstandingMinor",
     coalesce(t.outstanding_over_30_days,0)::text AS "outstandingOver30DaysMinor",
     coalesce(p.verified,0)::text AS "verifiedPaymentMinor",coalesce(r.refunded,0)::text AS "refundedMinor",
     (coalesce(p.verified,0)-coalesce(r.refunded,0))::text AS "netVerifiedPaymentMinor"
    FROM totals t FULL JOIN payments p USING(currency_code) LEFT JOIN refunds r USING(currency_code) ORDER BY currency`,
   [scope.organisationId,scope.siteId]);
  await recordSensitiveRead(client,scope,'vehicle-finance-report-read-prepared',result.rowCount??0,randomUUID());
  return {items:result.rows,ageBasis:'invoice-issued-date' as const};
 });
}
