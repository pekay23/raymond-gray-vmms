import { randomUUID } from 'node:crypto';
import { type Database, type Scope, scoped } from './db.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

const capabilities = [
 'finance.policy.approve','finance.source.propose','finance.source.approve',
 'finance.invoice.read','finance.report.read','invoice.check','invoice.issue','payment.verify','payment.allocate','receipt.issue',
] as const;

/** The existing row policies continue to control each projection. */
export async function readVehicleBillingWorkspace(db:Database, scope:Scope) {
 return scoped(db,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  const actions:string[]=[];
  for(const capability of capabilities) {
   const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
   if(grant.rows[0]?.snapshot) actions.push(capability);
  }
  if(!actions.length) throw new ApiError(403,'BILLING_GRANT_REQUIRED','Current billing authority is required.');
  let tariffRates:Record<string,unknown>[]=[];
  let tariffScopes:Record<string,unknown>[]=[];
  if(actions.includes('finance.source.propose')) {
   const rateGrant=await client.query('SELECT public.lock_vehicle_rate_grant($1) AS g',['finance.rate-card.read']);
   if(rateGrant.rows[0]?.g) {
    actions.push('finance.rate-card.read');
    const rates=await client.query(`SELECT id,service_code AS service,currency_code AS currency,
      effective_from AS "effectiveFrom",effective_until AS "effectiveUntil",attendance_minor::text AS "attendanceMinor"
      FROM public.service_rate_card_versions WHERE organisation_id=$1 AND site_id=$2 AND state='approved'
      ORDER BY effective_from DESC,id LIMIT 100`,[scope.organisationId,scope.siteId]);
    tariffRates=rates.rows;
    const scopes=await client.query(`SELECT DISTINCT ON (p.id) p.id AS "scopeRevisionId",
      p.work_order_id AS "workOrderId",w.reference AS "workOrderReference",p.revision,
      p.estimate_minor_units::text AS "amountMinor",p.estimate_currency AS currency
      FROM public.work_order_scope_payer_responses r
      JOIN public.work_order_scope_revisions p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id
        AND p.work_order_id=r.work_order_id AND p.id=r.scope_revision_id AND p.scope_digest=r.scope_digest
      JOIN public.work_orders w ON w.organisation_id=p.organisation_id AND w.site_id=p.site_id AND w.id=p.work_order_id
      WHERE p.organisation_id=$1 AND p.site_id=$2 AND r.decision='approved' AND r.payer_party_id=w.client_party_id
        AND p.estimate_minor_units IS NOT NULL AND p.estimate_currency IS NOT NULL
        AND p.id=(SELECT latest.id FROM public.work_order_scope_revisions latest
          WHERE latest.organisation_id=p.organisation_id AND latest.site_id=p.site_id AND latest.work_order_id=p.work_order_id
          ORDER BY latest.revision DESC LIMIT 1)
      ORDER BY p.id,r.created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
    tariffScopes=scopes.rows;
   }
  }
  const invoices=await client.query(`SELECT DISTINCT ON(invoice_id) invoice_id AS "invoiceId",id AS "revisionId",
   revision,state,work_order_id AS "workOrderId",payer_party_id AS "payerId",currency_code AS currency,
   total_minor::text AS "amountMinor",number_text AS number
   , (SELECT coalesce(max(e.aggregate_version),0)::int FROM public.domain_events e
      WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.aggregate_id=vehicle_invoice_revisions.invoice_id
        AND e.aggregate_type='vehicle-invoice') AS version
   FROM public.vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2
   ORDER BY invoice_id,revision DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  const proposals=await client.query(`SELECT id,work_order_id AS "workOrderId",source_kind AS kind,
   currency_code AS currency,amount_minor::text AS "amountMinor",proposed_by AS "proposedBy"
   FROM public.vehicle_billing_source_proposals WHERE organisation_id=$1 AND site_id=$2
   ORDER BY created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  const sources=await client.query(`SELECT s.id,s.work_order_id AS "workOrderId",w.reference AS "workOrderReference",s.source_kind AS kind,
   s.currency_code AS currency,s.amount_minor::text AS "amountMinor"
   FROM public.vehicle_billing_approved_sources s JOIN public.work_orders w
    ON w.organisation_id=s.organisation_id AND w.site_id=s.site_id AND w.id=s.work_order_id
   WHERE s.organisation_id=$1 AND s.site_id=$2 ORDER BY s.created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  const allocations=await client.query(`SELECT a.id,a.payment_id AS "paymentId",i.invoice_id AS "invoiceId",
   a.invoice_revision_id AS "revisionId",a.amount_minor::text AS "amountMinor",a.currency_code AS currency,
   r.id AS "receiptId",r.receipt_number AS "receiptNumber"
   FROM public.vehicle_payment_allocations a JOIN public.vehicle_invoice_revisions i
    ON i.organisation_id=a.organisation_id AND i.site_id=a.site_id AND i.id=a.invoice_revision_id
   LEFT JOIN public.vehicle_receipts r ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.allocation_id=a.id
   WHERE a.organisation_id=$1 AND a.site_id=$2 ORDER BY a.created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  const payments=await client.query(`SELECT id,payer_party_id AS "payerId",amount_minor::text AS "amountMinor",
   currency_code AS currency,method_category AS method,paid_at AS "paidAt"
   FROM public.finance_verified_external_payments WHERE organisation_id=$1 AND site_id=$2
   ORDER BY paid_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  await recordSensitiveRead(client,scope,'vehicle-billing-workspace-read-prepared',invoices.rowCount??0,randomUUID());
  return {actions,tariffRates,tariffScopes,invoices:invoices.rows,proposals:proposals.rows,sources:sources.rows,allocations:allocations.rows,payments:payments.rows};
 });
}

export const billingRecordKinds=['invoice','proposal','charge','payment','allocation','receipt'] as const;
export type BillingRecordKind=typeof billingRecordKinds[number];

/** Fixed queries keep each detail subject to the same site and row policies as its list. */
export async function readVehicleBillingRecord(db:Database,scope:Scope,kind:BillingRecordKind,id:string) {
 return scoped(db,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  let allowed=false;
  for(const capability of capabilities) {
   const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
   if(grant.rows[0]?.snapshot) allowed=true;
  }
  if(!allowed) throw new ApiError(403,'BILLING_GRANT_REQUIRED','Current billing authority is required.');
  const queries:Record<BillingRecordKind,string>={
   invoice:`SELECT id,invoice_id,number_text,state,revision,work_order_id,payer_party_id,currency_code,total_minor,
    source_snapshot,created_at FROM public.vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
   proposal:`SELECT id,work_order_id,source_kind,source_record_id,currency_code,amount_minor,reason,proposed_by,
    evidence_id,payer_approval_evidence_id,created_at FROM public.vehicle_billing_source_proposals
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
   charge:`SELECT id,work_order_id,source_kind,source_record_id,currency_code,amount_minor,approved_by,
    approval_reference,source_evidence_id,payer_approval_evidence_id,created_at
    FROM public.vehicle_billing_approved_sources WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
   payment:`SELECT id,payer_party_id,currency_code,amount_minor,paid_at,method_category,external_reference,
    verified_by,evidence_id FROM public.finance_verified_external_payments WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
   allocation:`SELECT a.id,a.payment_id,a.invoice_revision_id,a.amount_minor,a.currency_code,a.allocated_by,a.created_at
    FROM public.vehicle_payment_allocations a WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.id=$3`,
   receipt:`SELECT r.id,r.allocation_id,r.invoice_revision_id,r.amount_minor,r.currency_code,r.receipt_number,r.issued_by,
    r.created_at FROM public.vehicle_receipts r WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3`,
  };
  const result=await client.query(queries[kind],[scope.organisationId,scope.siteId,id]);
  if(!result.rowCount) throw new ApiError(404,'BILLING_RECORD_NOT_FOUND','This billing record is unavailable or outside your access.');
  const r=result.rows[0];
  const labels:Record<string,string>={invoice_id:'Invoice ID',work_order_id:'Work order ID',payer_party_id:'Payer ID',
   revision:'Revision',source_kind:'Charge type',source_record_id:'Source record ID',reason:'Reason',
   proposed_by:'Proposed by staff ID',approved_by:'Approved by staff ID',approval_reference:'Approval reference',
   evidence_id:'Evidence ID',source_evidence_id:'Source evidence ID',payer_approval_evidence_id:'Payer approval evidence ID',
   paid_at:'Payment date',method_category:'Payment method',external_reference:'External reference',verified_by:'Verified by staff ID',
   allocated_by:'Allocated by staff ID',issued_by:'Issued by staff ID',created_at:'Recorded at'};
  const fields=Object.entries(labels).filter(([key])=>r[key]!=null).map(([key,label])=>({
   label,value:r[key] instanceof Date?r[key].toISOString():String(r[key]),
  }));
  for(const [key,label] of [['proposed_by','Proposed by'],['approved_by','Approved by'],['verified_by','Verified by'],
   ['allocated_by','Allocated by'],['issued_by','Issued by']] as const) {
   if(!r[key]) continue;
   const person=await client.query('SELECT display_name FROM public.staff_users WHERE id=$1',[r[key]]);
   if(person.rows[0]?.display_name) fields.push({label,value:person.rows[0].display_name});
  }
  if(r.payer_party_id) {
   const payer=await client.query('SELECT display_name FROM public.parties WHERE organisation_id=$1 AND id=$2',
    [scope.organisationId,r.payer_party_id]);
   if(payer.rows[0]?.display_name) fields.push({label:'Payer',value:payer.rows[0].display_name});
  }
  if(r.work_order_id) {
   const order=await client.query('SELECT reference FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
    [scope.organisationId,scope.siteId,r.work_order_id]);
   if(order.rows[0]?.reference) fields.push({label:'Work order',value:order.rows[0].reference});
  }
  let tariffProposalId:string|null=kind==='proposal'?id:null;
  if(kind==='charge') {
   const approval=await client.query(`SELECT aggregate_id FROM public.domain_events
    WHERE organisation_id=$1 AND site_id=$2 AND aggregate_type='vehicle-billing-source-proposal'
     AND event_type='finance.source.approved' AND new_state->>'sourceId'=$3`,[scope.organisationId,scope.siteId,id]);
   tariffProposalId=approval.rows[0]?.aggregate_id??null;
  }
  if(tariffProposalId) {
   const event=await client.query(`SELECT new_state FROM public.domain_events WHERE organisation_id=$1 AND site_id=$2
    AND aggregate_id=$3 AND aggregate_type='vehicle-billing-source-proposal'
    AND event_type='finance.tariff-attendance.proposed' AND aggregate_version=1`,
    [scope.organisationId,scope.siteId,tariffProposalId]);
   const snapshot=event.rows[0]?.new_state?.tariffSnapshot;
   if(snapshot) {
    const currency=String(snapshot.price.currency),minor=BigInt(snapshot.price.attendanceMinor);
    const digits=new Intl.NumberFormat('en-GH',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2;
    const scale=10n**BigInt(digits);
    const amount=currency+' '+(minor/scale).toString()+(digits?'.'+(minor%scale).toString().padStart(digits,'0'):'');
    fields.push({label:'Tariff service',value:String(snapshot.price.service)},
     {label:'Rate version',value:String(snapshot.price.versionId)},
     {label:'Payer response recorded at',value:String(snapshot.price.authorisedAt)},
     {label:'Attendance fee',value:amount});
   }
  }
  const related:{kind:BillingRecordKind;id:string;label:string}[]=[];
  if(kind==='charge'&&tariffProposalId)related.push({kind:'proposal',id:tariffProposalId,label:'Charge proposal'});
  if(kind==='allocation') {
   related.push({kind:'invoice',id:r.invoice_revision_id,label:'Issued invoice'},{kind:'payment',id:r.payment_id,label:'Verified payment'});
  }
  if(kind==='receipt') related.push({kind:'invoice',id:r.invoice_revision_id,label:'Issued invoice'},
   {kind:'allocation',id:r.allocation_id,label:'Payment allocation'});
  if(kind==='invoice') {
   if(Array.isArray(r.source_snapshot)) for(const line of r.source_snapshot) {
    if(typeof line.id==='string') related.push({kind:'charge',id:line.id,label:'Approved charge'});
   }
   const links=await client.query(`SELECT a.id,r.id AS receipt_id FROM public.vehicle_payment_allocations a
    LEFT JOIN public.vehicle_receipts r ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.allocation_id=a.id
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.invoice_revision_id=$3 ORDER BY a.created_at DESC LIMIT 100`,
    [scope.organisationId,scope.siteId,id]);
   for(const link of links.rows) {
    related.push({kind:'allocation',id:link.id,label:'Payment allocation'});
    if(link.receipt_id) related.push({kind:'receipt',id:link.receipt_id,label:'Payment receipt'});
   }
  }
  if(kind==='payment') {
   const links=await client.query(`SELECT id FROM public.vehicle_payment_allocations WHERE organisation_id=$1 AND site_id=$2
    AND payment_id=$3 ORDER BY created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId,id]);
   for(const link of links.rows) related.push({kind:'allocation',id:link.id,label:'Payment allocation'});
  }
  let pdfId:string|null=null;
  if(kind==='invoice'||kind==='receipt') {
   const pdf=await client.query(`SELECT id FROM public.vehicle_financial_artifacts
    WHERE organisation_id=$1 AND site_id=$2 AND source_kind=$3 AND source_id=$4`,[scope.organisationId,scope.siteId,kind,id]);
   pdfId=pdf.rows[0]?.id??null;
  }
  const lines=kind==='invoice'&&Array.isArray(r.source_snapshot)?r.source_snapshot.map((line:Record<string,unknown>)=>({
   label:String(line.source_kind??'Charge').replaceAll('-',' '),amountMinor:String(line.amount_minor),
  })):[];
  await recordSensitiveRead(client,scope,'vehicle-billing-workspace-read-prepared',1,randomUUID());
  return {id,kind,title:r.number_text??r.receipt_number??(kind==='invoice'?'Checked invoice':kind),
   status:r.state??(kind==='proposal'?'Proposed':kind==='charge'?'Approved':kind==='payment'?'Verified':'Recorded'),
   currency:r.currency_code,amountMinor:String(r.total_minor??r.amount_minor),fields,related,lines,pdfId};
 });
}

async function requireStatementRead(client:import('pg').PoolClient,scope:Scope) {
 await requireActiveReadMembership(client,scope);
 for(const capability of ['finance.report.read','finance.invoice.read']) {
  const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
  if(!grant.rows[0]?.snapshot)throw new ApiError(403,'FINANCE_REPORT_GRANT_REQUIRED','Current reporting and invoice-read grants are required.');
 }
}
export async function readWorkOrderBilling(db:Database,scope:Scope,workOrderId:string) {
 return scoped(db,scope,async client=>{
  await requireStatementRead(client,scope);
  const args=[scope.organisationId,scope.siteId,workOrderId];
  const invoices=await client.query(`SELECT DISTINCT ON(invoice_id) id AS "revisionId",invoice_id AS "invoiceId",
   number_text AS number,state,currency_code AS currency,total_minor::text AS "amountMinor"
   FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3
   ORDER BY invoice_id,revision DESC`,args);
  const sources=await client.query(`SELECT id,source_kind AS kind,currency_code AS currency,amount_minor::text AS "amountMinor"
   FROM vehicle_billing_approved_sources WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3
   ORDER BY created_at,id`,args);
  const allocations=await client.query(`SELECT a.id,a.amount_minor::text AS "amountMinor",a.currency_code AS currency,
   i.number_text AS "invoiceNumber",r.id AS "receiptId",r.receipt_number AS "receiptNumber"
   FROM vehicle_payment_allocations a JOIN vehicle_invoice_revisions i
    ON i.organisation_id=a.organisation_id AND i.site_id=a.site_id AND i.id=a.invoice_revision_id
   LEFT JOIN vehicle_receipts r ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.allocation_id=a.id
   WHERE a.organisation_id=$1 AND a.site_id=$2 AND i.work_order_id=$3 ORDER BY a.created_at,a.id`,args);
  await recordSensitiveRead(client,scope,'vehicle-billing-workspace-read-prepared',invoices.rowCount??0,randomUUID());
  return {invoices:invoices.rows,sources:sources.rows,allocations:allocations.rows};
 });
}
export async function listVehicleStatementPayers(db:Database,scope:Scope) {
 return scoped(db,scope,async client=>{
  await requireStatementRead(client,scope);
  const result=await client.query(`SELECT DISTINCT p.id,p.display_name AS name
   FROM vehicle_invoice_revisions i JOIN parties p ON p.organisation_id=i.organisation_id AND p.id=i.payer_party_id
   WHERE i.organisation_id=$1 AND i.site_id=$2 AND i.state='issued' ORDER BY name,p.id LIMIT 2001`,
   [scope.organisationId,scope.siteId]);
  if(result.rows.length>2000)throw new ApiError(409,'STATEMENT_LIMIT','The payer list exceeds the current report limit.');
  await recordSensitiveRead(client,scope,'vehicle-billing-workspace-read-prepared',result.rows.length,randomUUID());
  return {payers:result.rows};
 });
}
export async function readVehiclePayerStatement(db:Database,scope:Scope,payerId:string) {
 return scoped(db,scope,async client=>{
  await requireStatementRead(client,scope);
  const payer=await client.query(`SELECT p.display_name AS name FROM parties p WHERE p.organisation_id=$1 AND p.id=$3 AND EXISTS (SELECT 1 FROM vehicle_invoice_revisions i WHERE i.organisation_id=$1 AND i.site_id=$2 AND i.payer_party_id=p.id AND i.state='issued')`,
   [scope.organisationId,scope.siteId,payerId]);
  if(!payer.rowCount)throw new ApiError(404,'PAYER_NOT_FOUND','Payer is unavailable.');
  // Credit notes and their verified refunds offset each other for allocated payments.
  // Unallocated refunds have no invoice and do not enter a payer receivables statement.
  const rows=await client.query(`WITH issued AS (
    SELECT DISTINCT ON(invoice_id) id,invoice_id,number_text,currency_code,total_minor,created_at
    FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND payer_party_id=$3 AND state='issued'
    ORDER BY invoice_id,revision DESC
   ), entries AS (
    SELECT i.id,i.number_text AS reference,'invoice'::text AS kind,i.currency_code AS currency,
     i.total_minor::text AS amount,i.created_at AS at,0 AS sort FROM issued i
    UNION ALL
    SELECT a.id,i.number_text,'allocation',a.currency_code,a.amount_minor::text,a.created_at,1
     FROM vehicle_payment_allocations a JOIN issued i ON i.id=a.invoice_revision_id
     WHERE a.organisation_id=$1 AND a.site_id=$2
    UNION ALL
    SELECT c.id,c.external_reference,'credit-note',c.currency_code,c.amount_minor::text,r.created_at,2
     FROM vehicle_refund_credit_notes c JOIN vehicle_refund_postings r
      ON r.organisation_id=c.organisation_id AND r.site_id=c.site_id AND r.credit_note_id=c.id
     JOIN vehicle_payment_allocations a ON a.organisation_id=c.organisation_id AND a.site_id=c.site_id AND a.id=c.allocation_id
     JOIN issued i ON i.id=a.invoice_revision_id WHERE c.organisation_id=$1 AND c.site_id=$2
    UNION ALL
    SELECT r.id,i.number_text,'refund',r.currency_code,r.amount_minor::text,r.created_at,3
     FROM vehicle_refund_postings r JOIN vehicle_payment_allocations a
      ON a.organisation_id=r.organisation_id AND a.site_id=r.site_id AND a.id=r.allocation_id
     JOIN issued i ON i.id=a.invoice_revision_id WHERE r.organisation_id=$1 AND r.site_id=$2
   ) SELECT id,reference,kind,currency,amount,at FROM entries ORDER BY at,sort,id LIMIT 5001`,
   [scope.organisationId,scope.siteId,payerId]);
  if(rows.rows.length>5000)throw new ApiError(409,'STATEMENT_LIMIT','This statement exceeds the current report limit.');
  await recordSensitiveRead(client,scope,'vehicle-billing-workspace-read-prepared',rows.rows.length,randomUUID());
  return {payerName:payer.rows[0].name,entries:rows.rows};
 });
}
