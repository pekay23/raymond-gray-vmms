import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import pg from 'pg';
import { makePool } from '../src/db.js';
import { approveVehicleBillingPolicy,proposeVehicleBillingSource,approveVehicleBillingSource,
  checkVehicleInvoice,issueVehicleInvoice,allocateVehicleInvoicePayment,issueVehicleReceipt } from '../src/vehicle-billing-commands.js';
import { recordVerifiedExternalPayment } from '../src/external-payment.js';
import { proposeRefundPolicy,approveRefundPolicy,proposeVehicleRefund,approveVehicleRefund,verifyVehicleRefund,
 closeVehicleFinancePeriod,readVehicleRefunds } from '../src/vehicle-refunds.js';
import { readVehicleFinanceReport } from '../src/vehicle-finance-report.js';
import { requestVehicleHr,decideVehicleHr,recordVehicleAttendance,readVehicleHr,
 recordVehicleHrDocument,readVehicleHrDocuments } from '../src/vehicle-hr.js';
import { requestVehicleLedger,decideVehicleLedger,reportVehicleLedger,vehicleLedgerCsv } from '../src/vehicle-management-ledger.js';
import { proposeVehicleDocument,decideVehicleDocument,requestVehicleDocumentDelivery,downloadVehicleDocument,
 processVehicleDocumentDelivery,readVehicleDocuments } from '../src/vehicle-financial-documents.js';
import { proposeVehicleRate,decideVehicleRate,readPublishedVehicleRates } from '../src/vehicle-service-rates.js';

const ownerUrl=process.env.MIGRATION_DATABASE_URL;
const runtimeUrl=process.env.DATABASE_URL;
const canRun=Boolean(ownerUrl&&runtimeUrl);
if(!canRun) {
  test('billing PostgreSQL workflow requires disposable database URLs', {skip:true}, () => {});
} else {
const databaseName=`vmms_billing_${process.pid}_${randomBytes(3).toString('hex')}`;
const adminUrl=new URL(ownerUrl!);adminUrl.pathname=`/${databaseName}`;
const scopedUrl=new URL(runtimeUrl!);scopedUrl.pathname=`/${databaseName}`;
const owner=new pg.Pool({connectionString:ownerUrl});
const admin=new pg.Pool({connectionString:adminUrl.toString()});
const runtime=makePool(scopedUrl.toString());
const org=randomUUID(),site=randomUUID(),payer=randomUUID(),customer=randomUUID(),vehicle=randomUUID(),
 visit=randomUUID(),order=randomUUID(),evidence=randomUUID(),payerEvidence=randomUUID(),proposer=randomUUID(),approver=randomUUID(),
 checker=randomUUID(),issuer=randomUUID(),verifier=randomUUID(),allocator=randomUUID(),receiptIssuer=randomUUID();
const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
const actors=[proposer,approver,checker,issuer,verifier,allocator,receiptIssuer];
before(async()=>{
 const role=await owner.query("SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime'");
 if(!role.rowCount) await owner.query("CREATE ROLE vmms_runtime LOGIN PASSWORD 'vmms_runtime_local_development_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query(`CREATE DATABASE ${databaseName}`);
 const directory=new URL('../migrations/',import.meta.url);
 for(const file of (await readdir(directory)).filter(name=>name.endsWith('.sql')).sort())
  await admin.query(await readFile(new URL(file,directory),'utf8'));
 await admin.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Billing fixture']);
 await admin.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'BILL','Billing fixture']);
 for(const [index,id] of actors.entries()){
  await admin.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',
   [id,`bill-${index}-${id}`,`Billing actor ${index}`,'synthetic-test-only']);
  await admin.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,site]);
 }
 for(const [index,capability] of ['finance.policy.approve','finance.source.propose','finance.source.approve',
   'invoice.check','invoice.issue','payment.verify','payment.allocate','receipt.issue'].entries()){
  const person=[approver,proposer,approver,checker,issuer,verifier,allocator,receiptIssuer][index]!;
  await admin.query(`INSERT INTO staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$6,$7,clock_timestamp()-interval '1 hour')`,
   [randomUUID(),org,site,person,capability,approver,'Synthetic approved test grant']);
 }
 await admin.query('INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,$3,$4,$5)',
  [customer,org,'Customer','0240000000','test@example.invalid']);
 await admin.query(`INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model)
   VALUES($1,$2,$3,$4,$5,$6,$7)`,[vehicle,org,customer,'WVWZZZ1JZXW000001','TEST 1','Test','Car']);
 await admin.query(`INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'person','Paying client')`,[payer,org]);
 await admin.query(`INSERT INTO visits(id,organisation_id,site_id,vehicle_id)
   VALUES($1,$2,$3,$4)`,[visit,org,site,vehicle]);
 await admin.query(`INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type)
   VALUES($1,$2,$3,'work-order')`,[order,org,site]);
 await admin.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,
   reference,odometer_km,client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking) VALUES($1,$2,$3,$4,$5,$6,$7,100,$8,'TEST',1,'ICE','unknown')`,
   [order,org,site,visit,customer,vehicle,`TEST-${order.slice(0,8)}`,payer]);
 await admin.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,
   size_bytes,created_by) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5)`,
   [evidence,org,site,'a'.repeat(64),proposer]);
 await admin.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,
   size_bytes,created_by) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5)`,
   [payerEvidence,org,site,'b'.repeat(64),proposer]);
});
after(async()=>{
 await runtime.end();await admin.end();
 // Scoped fixture pools are closed; no forced termination is needed.
 try { await owner.query(`DROP DATABASE IF EXISTS ${databaseName}`); } finally { await owner.end(); }
});
test('approved source through checked invoice, allocation and receipt',async()=>{
 const policyId=randomUUID();
 const policy=await approveVehicleBillingPolicy(runtime,scope(approver),randomUUID(),{
  policyId,currency:'GHS',legalEntityReference:'RG legal entity approval',
  taxRuleReference:'Approved tax schedule',invoiceNumberRuleReference:'Approved invoice numbering',
  receiptNumberRuleReference:'Approved receipt numbering',paymentTermsReference:'Approved payment terms',
  invoicePrefix:'INV-',receiptPrefix:'RCT-',invoiceFirstNumber:1,receiptFirstNumber:1,
  effectiveFrom:'2026-01-01T00:00:00Z',effectiveUntil:null,approvalReference:'Signed management policy',
 });
 assert.equal(policy.state,'approved-policy');
 const proposalId=randomUUID();
 await proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId,workOrderId:order,kind:'approved-labour',sourceRecordId:randomUUID(),
  currency:'GHS',amountMinor:'30000',evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Reviewed labour attestation',
 });
 const approvedSourceId=randomUUID();
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId,approvedSourceId,approvalReference:'Self approval attempt',
 }),/authority is required/);
 await approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId,approvedSourceId,approvalReference:'Independent review',
 });
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId,approvedSourceId:randomUUID(),approvalReference:'Duplicate approval attempt',
 }),/already has an approved charge/);
 const invoiceId=randomUUID(),checkedRevisionId=randomUUID(),issuedRevisionId=randomUUID();
 const checked=await checkVehicleInvoice(runtime,scope(checker),randomUUID(),{
  invoiceId,checkedRevisionId,workOrderId:order,payerPartyId:payer,policyId,
  sourceIds:[approvedSourceId],reason:'Checked source and payer',
 });
 assert.equal(checked.totalMinor,'30000');
 const issued=await issueVehicleInvoice(runtime,scope(issuer),randomUUID(),{
  invoiceId,issuedRevisionId,expectedRevision:1,reason:'Separate issue approval',
 });
 assert.equal(issued.state,'issued');
 const paymentId=randomUUID();
 await admin.query(`INSERT INTO finance_payment_source_policies
  (id,organisation_id,site_id,source_reference,method_category,effective_from,approved_by,approval_grant_id)
  SELECT $1,$2,$3,'Approved external bank source','bank-transfer',clock_timestamp()-interval '1 day',$4,id
  FROM staff_authority_grants WHERE organisation_id=$2 AND site_id=$3 AND staff_user_id=$4
  AND capability='finance.policy.approve' LIMIT 1`,[randomUUID(),org,site,approver]);
 await recordVerifiedExternalPayment(runtime,scope(verifier),randomUUID(),{
  paymentId,payerPartyId:payer,amountMinor:'30000',currency:'GHS',paidAt:new Date().toISOString(),
  methodCategory:'bank-transfer',externalReference:`BANK-${paymentId}`,evidenceId:evidence,
 });
 const allocationId=randomUUID();
 const allocation=await allocateVehicleInvoicePayment(runtime,scope(allocator),randomUUID(),{
  invoiceId,issuedRevisionId,paymentId,allocationId,expectedVersion:2,amountMinor:'30000',reason:'Verified payment allocation',
 });
 assert.equal(allocation.amountMinor,'30000');
 const receipt=await issueVehicleReceipt(runtime,scope(receiptIssuer),randomUUID(),{
  invoiceId,issuedRevisionId,allocationId,receiptId:randomUUID(),expectedVersion:3,reason:'Receipt for allocated funds',
 });
 assert.equal(receipt.amountMinor,'30000');
 assert.match(receipt.number,/^RCT-/);
 await assert.rejects(()=>issueVehicleReceipt(runtime,scope(receiptIssuer),randomUUID(),{
  invoiceId,issuedRevisionId,allocationId,receiptId:randomUUID(),expectedVersion:4,reason:'Duplicate receipt attempt',
 }),/already has a receipt/);
 await assert.rejects(()=>allocateVehicleInvoicePayment(runtime,scope(allocator),randomUUID(),{
  invoiceId,issuedRevisionId,paymentId,allocationId:randomUUID(),expectedVersion:4,
  amountMinor:'1',reason:'Excess allocation attempt',
 }),/exceeds verified payment or invoice balance/);
 for(const [actor,cap] of [[proposer,'refund.policy.propose'],[approver,'refund.policy.approve'],
  [proposer,'refund.propose'],[approver,'refund.approve'],[verifier,'refund.verify'],[approver,'finance.period.close'],
  [verifier,'refund.read'],[approver,'finance.report.read'],[approver,'finance.invoice.read']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic refund authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const day=new Date().toISOString().slice(0,10),refundPolicy=randomUUID(),refundId=randomUUID();
 await proposeRefundPolicy(runtime,scope(proposer),randomUUID(),{id:refundPolicy,currency:'GHS',maxMinor:'30000',
  allowedReasons:['partial-refund'],taxReference:'Approved fixture tax treatment',recipientRuleReference:'Original payer and route',
  effectiveFrom:day,effectiveUntil:null,reason:'Synthetic policy'});
 await assert.rejects(()=>approveRefundPolicy(runtime,scope(proposer),randomUUID(),refundPolicy,{reference:'Self'}));
 await approveRefundPolicy(runtime,scope(approver),randomUUID(),refundPolicy,{reference:'Independent approval'});
 const input={id:refundId,policyId:refundPolicy,paymentId,allocationId,amountMinor:'5000',currency:'GHS',
  reasonKind:'partial-refund',accountingDate:day,recipientPartyId:payer,recipientEvidenceId:payerEvidence,reason:'Synthetic correction'};
 await proposeVehicleRefund(runtime,scope(proposer),randomUUID(),input);
 await approveVehicleRefund(runtime,scope(approver),randomUUID(),refundId,{evidenceId:payerEvidence,reason:'Reviewed'});
 await assert.rejects(()=>verifyVehicleRefund(runtime,scope(verifier),randomUUID(),refundId,{
  id:randomUUID(),externalReference:'TEST-REFUND',evidenceId:evidence,originalRouteVerified:true,creditNote:null,reason:'Missing credit',
 }));
 const key=randomUUID(),verification={id:randomUUID(),externalReference:'TEST-REFUND',evidenceId:evidence,originalRouteVerified:true,
  creditNote:{id:randomUUID(),reference:'TEST-CREDIT',evidenceId:payerEvidence},reason:'Verified external refund'};
 const posted=await verifyVehicleRefund(runtime,scope(verifier),key,refundId,verification);
 assert.equal(posted.state,'verified');
 assert.deepEqual(await verifyVehicleRefund(runtime,scope(verifier),key,refundId,verification),posted);
 assert.equal((await readVehicleRefunds(runtime,scope(verifier))).items[0].state,'verified');
 const report=await readVehicleFinanceReport(runtime,scope(approver));
 assert.equal(report.items[0].invoicedMinor,'25000');
 assert.equal(report.items[0].allocatedMinor,'25000');
 assert.equal(report.items[0].refundedMinor,'5000');
 assert.equal(report.items[0].netVerifiedPaymentMinor,'25000');
 for(const [actor,cap] of [[proposer,'finance.management.prepare'],[approver,'finance.management.approve'],
  [verifier,'finance.management.read']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic ledger authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const approved=async(kind:string,content:unknown)=>{
  const req=await requestVehicleLedger(runtime,scope(proposer),randomUUID(),{kind,content,reason:'Fixture proposal'});
  await decideVehicleLedger(runtime,scope(approver),randomUUID(),req.id,{approved:true,reason:'Independent review'});
  return req.id;
 };
 const bank=await approved('account',{code:'BANK',class:'asset',costBehavior:null});
 const receivable=await approved('account',{code:'AR',class:'asset',costBehavior:null});
 const revenue=await approved('account',{code:'REV',class:'revenue',costBehavior:null});
 const expense=await approved('account',{code:'OVERHEAD',class:'expense',costBehavior:'fixed'});
 const line=(accountId:string,unit:string,debitMinor:string,creditMinor:string)=>({accountId,unit,debitMinor,creditMinor});
 await approved('journal',{postingDate:day,currency:'GHS',sourceKind:'invoice',sourceId:issuedRevisionId,
  lines:[line(receivable,'workshop','30000','0'),line(revenue,'workshop','0','30000')]});
 await approved('journal',{postingDate:day,currency:'GHS',sourceKind:'payment',sourceId:paymentId,
  lines:[line(bank,'workshop','30000','0'),line(receivable,'workshop','0','30000')]});
 const shared=await approved('journal',{postingDate:day,currency:'GHS',sourceKind:'external-expense',sourceId:evidence,
  lines:[line(expense,'corporate','1000','0'),line(bank,'corporate','0','1000')]});
 await approved('allocation',{postingDate:day,sourceJournalId:shared,targets:[{unit:'workshop',weight:6000},{unit:'mobile',weight:4000}]});
 await approved('journal',{postingDate:day,currency:'GHS',sourceKind:'credit-note',sourceId:verification.creditNote.id,
  lines:[line(revenue,'workshop','5000','0'),line(receivable,'workshop','0','5000')]});
 const ledger=await reportVehicleLedger(runtime,scope(verifier),{startsOn:day,endsOn:day});
 assert.equal(ledger.totals[0]?.revenueMinor,'25000');
 assert.equal(ledger.totals[0]?.expenseMinor,'1000');
 assert.equal(ledger.items.find(r=>r.unit==='mobile')?.expenseMinor,'400');
 assert.match(vehicleLedgerCsv(ledger),/operatingResultMinor/);
 const duplicate=await requestVehicleLedger(runtime,scope(proposer),randomUUID(),{kind:'allocation',
  content:{postingDate:day,sourceJournalId:shared,targets:[{unit:'mobile',weight:10000}]},reason:'Duplicate'});
 await assert.rejects(()=>decideVehicleLedger(runtime,scope(approver),randomUUID(),duplicate.id,{approved:true,reason:'Duplicate'}));
 for(const [actor,cap] of [[proposer,'finance.document.prepare'],[approver,'finance.document.approve'],
  [verifier,'finance.contact.verify'],[verifier,'finance.document.read'],[verifier,'finance.document-send'],
  [receiptIssuer,'finance.document-deliver']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic document authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const profile=await proposeVehicleDocument(runtime,scope(proposer),randomUUID(),{kind:'profile',reason:'Fixture profile',
  content:{legalName:'Synthetic entity',legalAddress:'Fixture address',registrationReference:'Fixture registration',
   currency:'GHS',precision:2,taxPolicyReference:'Fixture approved tax policy',terms:'Fixture terms',senderReference:'fixture-sender'}});
 await decideVehicleDocument(runtime,scope(approver),randomUUID(),profile.id,{approved:true,reason:'Approved'});
 const contact=await proposeVehicleDocument(runtime,scope(proposer),randomUUID(),{kind:'contact',reason:'Fixture contact',
  content:{payerId:payer,billingName:'Synthetic payer',billingAddress:'Fixture address',email:'payer@example.invalid',
   verificationEvidenceId:payerEvidence,consentReference:'Synthetic consent',validUntil:'2099-01-01'}});
 await decideVehicleDocument(runtime,scope(verifier),randomUUID(),contact.id,{approved:true,reason:'Verified'});
 const doc=await proposeVehicleDocument(runtime,scope(proposer),randomUUID(),{kind:'document',reason:'Fixture invoice',
  content:{sourceKind:'invoice',sourceId:issuedRevisionId,profileId:profile.id,contactId:contact.id,
   lines:[{sourceId:approvedSourceId,description:'Approved labour'}],netMinor:'30000',taxes:[]}});
 await decideVehicleDocument(runtime,scope(approver),randomUUID(),doc.id,{approved:true,reason:'Reviewed totals'});
 const pdf=await downloadVehicleDocument(runtime,scope(verifier),doc.id);
 assert.equal(pdf.pdf.subarray(0,5).toString(),'%PDF-');
 const delivery=await requestVehicleDocumentDelivery(runtime,scope(verifier),randomUUID(),{artifactId:doc.id,reason:'Fixture delivery'});
 let calls=0;
 const transport={deliver:async()=>({outcome:(++calls===1?'failed':'delivered') as 'failed'|'delivered',reference:'fixture-provider'})};
 assert.equal((await processVehicleDocumentDelivery(runtime,scope(receiptIssuer),delivery.id,transport)).state,'failed');
 assert.equal((await processVehicleDocumentDelivery(runtime,scope(receiptIssuer),delivery.id,transport)).state,'delivered');
 await processVehicleDocumentDelivery(runtime,scope(receiptIssuer),delivery.id,transport);
 assert.equal(calls,2);
 assert.equal((await readVehicleDocuments(runtime,scope(verifier))).intents[0].state,'delivered');
 for(const [actor,cap] of [[proposer,'finance.rate-card.prepare'],[approver,'finance.rate-card.approve'],
  [verifier,'platform.pricing.read']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic rate authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const rate=await proposeVehicleRate(runtime,scope(proposer),randomUUID(),{service:'repair-callout',currency:'GHS',
  effectiveFrom:new Date(Date.now()-3600000).toISOString(),effectiveUntil:null,attendanceMinor:'40000',includedMinutes:60,
  hourlyMinor:'30000',diagnosticMinor:'60000',approvalSourceReference:'Synthetic approved tariff'});
 assert.equal((await readPublishedVehicleRates(runtime,scope(verifier))).available,false);
 await assert.rejects(()=>decideVehicleRate(runtime,scope(proposer),randomUUID(),rate.id,{approved:true,publicVisible:true,reason:'Self'}));
 await decideVehicleRate(runtime,scope(approver),randomUUID(),rate.id,{approved:true,publicVisible:true,reason:'Approved for publication'});
 const publicRates=await readPublishedVehicleRates(runtime,scope(verifier));
 assert.equal(publicRates.rates.length,1);
 await closeVehicleFinancePeriod(runtime,scope(approver),randomUUID(),{id:randomUUID(),startsOn:day,endsOn:day,reason:'Fixture close'});
 await assert.rejects(()=>proposeVehicleRefund(runtime,scope(proposer),randomUUID(),{...input,id:randomUUID()}),/period is closed/);
 await assert.rejects(()=>issueVehicleReceipt(runtime,scope(receiptIssuer),randomUUID(),{
  invoiceId,issuedRevisionId,allocationId,receiptId:randomUUID(),expectedVersion:4,reason:'Closed period',
 }),/period is closed/);
 for(const [actor,cap] of [[proposer,'hr.record.prepare'],[approver,'hr.record.approve'],
  [approver,'hr.leave.review'],[approver,'hr.attendance.review'],[verifier,'hr.document.manage'],[verifier,'hr.document.read']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic HR authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const subject=receiptIssuer;
 const prof=await requestVehicleHr(runtime,scope(proposer),randomUUID(),{kind:'profile',subjectId:subject,reason:'Employment record',
  content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
   displayJobTitle:'Technician',expectedRevision:0}});
 await assert.rejects(()=>decideVehicleHr(runtime,scope(proposer),randomUUID(),prof.id,{decision:'approved',reason:'Self'}));
 await decideVehicleHr(runtime,scope(approver),randomUUID(),prof.id,{decision:'approved',reason:'Verified'});
 const clockIn=await recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in'});
 await assert.rejects(()=>recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in'}));
 const corr=await requestVehicleHr(runtime,scope(subject),randomUUID(),{kind:'attendance-correction',subjectId:subject,
  reason:'Clock correction',content:{eventId:clockIn.id,correctedAt:new Date(Date.now()-60000).toISOString()}});
 await decideVehicleHr(runtime,scope(approver),randomUUID(),corr.id,{decision:'approved',reason:'Verified correction'});
 await recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'out'});
 const ent=await requestVehicleHr(runtime,scope(proposer),randomUUID(),{kind:'entitlement',subjectId:subject,
  reason:'Approved entitlement proposal',content:{leaveType:'annual',startsOn:day,endsOn:day,halfDays:2,policyReference:'Fixture policy'}});
 await decideVehicleHr(runtime,scope(approver),randomUUID(),ent.id,{decision:'approved',reason:'Verified entitlement'});
 const leave=await requestVehicleHr(runtime,scope(subject),randomUUID(),{kind:'leave',subjectId:subject,reason:'Leave request',
  content:{leaveType:'annual',startsOn:day,endsOn:day,halfDays:2}});
 await decideVehicleHr(runtime,scope(approver),randomUUID(),leave.id,{decision:'approved',reason:'Verified balance'});
 const duplicateLeave=await requestVehicleHr(runtime,scope(subject),randomUUID(),{kind:'leave',subjectId:subject,reason:'Overlap',
  content:{leaveType:'annual',startsOn:day,endsOn:day,halfDays:1}});
 await assert.rejects(()=>decideVehicleHr(runtime,scope(approver),randomUUID(),duplicateLeave.id,{decision:'approved',reason:'Overlap'}));
 const hr=await readVehicleHr(runtime,scope(approver),subject);
 assert.equal(hr.attendance.length,2);
 assert.equal(hr.profiles[0].subjectId,subject);
 await recordVehicleHrDocument(runtime,scope(verifier),randomUUID(),{subjectId:subject,category:'employment',restrictedReference:'restricted:fixture'});
 assert.equal((await readVehicleHrDocuments(runtime,scope(verifier),subject)).items.length,1);
 await assert.rejects(()=>readVehicleHrDocuments(runtime,scope(subject),subject));
 await assert.rejects(()=>readVehicleHr(runtime,scope(subject),proposer));
});
}
