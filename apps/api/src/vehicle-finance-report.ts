import { randomUUID } from 'node:crypto';
import { type Database, type Scope, scoped } from './db.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

/** Site totals only. Values are minor units, grouped by currency. */
export async function readVehicleFinanceReport(pool:Database,scope:Scope) {
 return scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  // The Head receives only the guarded aggregate projection, never a Finance grant.
  const head=await client.query('SELECT public.head_vehicle_finance_totals() AS items');
  if(head.rows[0]?.items!==null && head.rows[0]?.items!==undefined) {
   const items=head.rows[0].items as unknown[];
   await recordSensitiveRead(client,scope,'vehicle-finance-report-read-prepared',items.length,randomUUID());
   return {items,ageBasis:'invoice-issued-date' as const};
  }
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

/** Detailed finance reporting is restricted to the same two grants as invoice reporting.
 * Head aggregate access does not authorize these records. Reporting months use UTC. */
export async function readVehicleReceivablesDetail(pool:Database,scope:Scope) {
 return scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  for(const capability of ['finance.report.read','finance.invoice.read']) {
   const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
   if(!grant.rows[0]?.snapshot)throw new ApiError(403,'FINANCE_REPORT_GRANT_REQUIRED','Current reporting and invoice-read grants are required.');
  }
  const open=await client.query(`WITH latest AS (
    SELECT DISTINCT ON(invoice_id) id,invoice_id,state,number_text,currency_code,total_minor,created_at
    FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 ORDER BY invoice_id,revision DESC
   ), allocated AS (
    SELECT invoice_revision_id,sum(amount_minor) AS amount FROM vehicle_payment_allocations
    WHERE organisation_id=$1 AND site_id=$2 GROUP BY invoice_revision_id
   ) SELECT i.id AS "revisionId",i.number_text AS number,i.currency_code AS currency,i.created_at AS "issuedAt",
     floor(extract(epoch FROM (clock_timestamp()-i.created_at))/86400)::int AS "ageDays",
     (i.total_minor-coalesce(a.amount,0))::text AS "outstandingMinor"
    FROM latest i LEFT JOIN allocated a ON a.invoice_revision_id=i.id
    WHERE i.state='issued' AND i.total_minor>coalesce(a.amount,0)
    ORDER BY i.created_at,i.id LIMIT 2001`,[scope.organisationId,scope.siteId]);
  if(open.rows.length>2000)throw new ApiError(409,'REPORT_LIMIT','The open invoice report exceeds the current limit.');
  const monthly=await client.query(`WITH facts AS (
    SELECT created_at AS at,currency_code AS currency,total_minor AS invoiced,0::bigint AS verified,0::bigint AS refunded
    FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND state='issued'
    UNION ALL
    SELECT paid_at,currency_code,0,amount_minor,0 FROM finance_verified_external_payments
    WHERE organisation_id=$1 AND site_id=$2
    UNION ALL
    SELECT created_at,currency_code,0,0,amount_minor FROM vehicle_refund_postings WHERE organisation_id=$1 AND site_id=$2
   ) SELECT to_char(at AT TIME ZONE 'UTC','YYYY-MM') AS month,currency,
     sum(invoiced)::text AS "invoicedMinor",sum(verified)::text AS "verifiedMinor",sum(refunded)::text AS "refundedMinor"
    FROM facts WHERE at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '11 months'
    GROUP BY 1,2 ORDER BY 1,2`,[scope.organisationId,scope.siteId]);
  await recordSensitiveRead(client,scope,'vehicle-finance-report-read-prepared',open.rows.length,randomUUID());
  return {openInvoices:open.rows,months:monthly.rows,monthBasis:'UTC' as const};
 });
}
