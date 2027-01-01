import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import pg from 'pg';
import { makePool,scoped } from '../src/db.js';
import { readG5InvoiceBalance } from '../src/vehicle-g5-settlement.js';
import { recordSensitiveRead } from '../src/sensitive-read-audit.js';
import { approveVehicleBillingPolicy,proposeVehicleBillingSource,proposeVehicleTariffAttendance,approveVehicleBillingSource,
  checkVehicleInvoice,issueVehicleInvoice,allocateVehicleInvoicePayment,issueVehicleReceipt } from '../src/vehicle-billing-commands.js';
import { recordVerifiedExternalPayment } from '../src/external-payment.js';
import { proposeRefundPolicy,approveRefundPolicy,proposeVehicleRefund,approveVehicleRefund,verifyVehicleRefund,
 closeVehicleFinancePeriod,readVehicleRefunds } from '../src/vehicle-refunds.js';
import { readVehicleInvoicePreview } from '../src/vehicle-invoice-preview.js';
import { readVehicleBillingWorkspace,readVehicleBillingRecord,readWorkOrderBilling,listVehicleStatementPayers,readVehiclePayerStatement } from '../src/vehicle-billing-workspace.js';
import { readVehicleFinanceReport,readVehicleReceivablesDetail } from '../src/vehicle-finance-report.js';
import { requestVehicleHr,decideVehicleHr,recordVehicleAttendance,reviewAttendanceLocation,readVehicleHr,
 recordVehicleHrDocument,readVehicleHrDocuments } from '../src/vehicle-hr.js';
import { requestVehicleLedger,decideVehicleLedger,reportVehicleLedger,vehicleLedgerCsv } from '../src/vehicle-management-ledger.js';
import { proposeVehicleDocument,decideVehicleDocument,requestVehicleDocumentDelivery,downloadVehicleDocument,
 processVehicleDocumentDelivery,readVehicleDocuments } from '../src/vehicle-financial-documents.js';
import { proposeVehicleRate,decideVehicleRate,readPublishedVehicleRates } from '../src/vehicle-service-rates.js';
import { readVehicleCloseoutWorkspace } from '../src/vehicle-closeout-workspace.js';
import { recordG5CommercialHandover } from '../src/vehicle-g5-handover.js';
import { detail as workshopDetail } from '../src/workshop.js';
import { openHold } from '../src/workshop.js';
import { assignHvResponsibility,readHvResponsibilities } from '../src/hv-responsibilities.js';
import { readVehicleRelatedWork } from '../src/vehicle-related-work.js';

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
 checker=randomUUID(),issuer=randomUUID(),verifier=randomUUID(),allocator=randomUUID(),receiptIssuer=randomUUID(),head=randomUUID();
const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
const actors=[proposer,approver,checker,issuer,verifier,allocator,receiptIssuer,head];
let createdRestrictedRole=false;
before(async()=>{
 if(process.env.VMMS_TEST_G5_CF_RESTRICTED==='yes') {
  assert.equal(new URL(ownerUrl!).hostname,'127.0.0.1');
  assert.equal(new URL(runtimeUrl!).hostname,'127.0.0.1');
  await owner.query('CREATE ROLE vmms_cf_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
  createdRestrictedRole=true;
 }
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
 const placement=randomUUID();
 await admin.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[placement,org,site]);
 await admin.query("INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by) VALUES($1,$2,$3,$4,'head-service-centre',1,$4,$4)",[placement,org,site,head]);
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
   size_bytes,created_by,purpose_kind,target_id,display_name) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6,'Synthetic source evidence')`,
   [evidence,org,site,'a'.repeat(64),proposer,order]);
 await admin.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,
   size_bytes,created_by,purpose_kind,target_id,display_name) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'vehicle-owner-approval',$6,'Synthetic payer evidence')`,
   [payerEvidence,org,site,'b'.repeat(64),proposer,order]);
});
after(async()=>{
 await runtime.end();await admin.end();
 // Scoped fixture pools are closed; no forced termination is needed.
 try {
  await owner.query(`DROP DATABASE IF EXISTS ${databaseName}`);
  if(createdRestrictedRole) await owner.query('DROP ROLE vmms_cf_runtime');
 } finally { await owner.end(); }
});
test('returning vehicle shows only scoped jobs without a recorded handover',async()=>{
 const result=await readVehicleRelatedWork(runtime,scope(head),vehicle,randomUUID());
 assert.deepEqual(result.items.map(x=>x.id),[order]);
 assert.equal(result.items[0]?.openHoldCount,0);
 assert.equal(result.hasMore,false);
 assert.deepEqual((await readVehicleRelatedWork(runtime,scope(head),randomUUID(),randomUUID())).items,[]);
 await assert.rejects(()=>readVehicleRelatedWork(runtime,scope(proposer),vehicle,randomUUID()),
  error=>error instanceof Error && 'code' in error && error.code==='WORK_ORDER_ROLE_REQUIRED');
});

test('HV nominations are scoped, versioned and do not grant technical authority',async()=>{
 const body={staffId:proposer,responsibility:'assessor',expectedVersion:0,state:'nominated',
  scopeReference:'Synthetic assessment scope',reason:'Synthetic nomination review'};
 await assert.rejects(()=>assignHvResponsibility(runtime,scope(proposer),randomUUID(),body),
  error=>error instanceof Error && 'code' in error && error.code==='HV_CONFIGURATION_ROLE_REQUIRED');
 const key=randomUUID();
 const first=await assignHvResponsibility(runtime,scope(head),key,body);
 assert.equal(first.version,1);
 assert.deepEqual(await assignHvResponsibility(runtime,scope(head),key,body),first);
 await assert.rejects(()=>assignHvResponsibility(runtime,scope(head),randomUUID(),body),
  error=>error instanceof Error && 'code' in error && error.code==='STALE_VERSION');
 await assert.rejects(()=>assignHvResponsibility(runtime,scope(head),randomUUID(),{...body,staffId:randomUUID()}),
  error=>error instanceof Error && 'code' in error && error.code==='STAFF_UNAVAILABLE');
 await assert.rejects(()=>readHvResponsibilities(runtime,scope(proposer),randomUUID()));
 const view=await readHvResponsibilities(runtime,scope(head),randomUUID());
 assert.equal(view.assignments.find(x=>x.assignmentId===first.assignmentId)?.staffName,'Billing actor 0');
 const withdrawn=await assignHvResponsibility(runtime,scope(head),randomUUID(),
  {...body,expectedVersion:1,state:'withdrawn',reason:'Synthetic withdrawal'});
 assert.equal(withdrawn.version,2);
 assert.equal(withdrawn.state,'withdrawn');
 const events=await admin.query('SELECT event_type FROM domain_events WHERE aggregate_id=$1 ORDER BY aggregate_version',[first.assignmentId]);
 assert.deepEqual(events.rows.map(x=>x.event_type),['hv.responsibility-nomination-recorded','hv.responsibility-nomination-recorded']);
 const grants=await admin.query("SELECT count(*)::int AS n FROM staff_authority_grants WHERE staff_user_id=$1 AND capability LIKE 'g2.%'",[proposer]);
 assert.equal(grants.rows[0].n,0);
 await assert.rejects(()=>admin.query('UPDATE hv_responsibility_assignments SET reason=reason WHERE assignment_id=$1',[first.assignmentId]));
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
 const wrongEvidence=randomUUID();
 await admin.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,
   size_bytes,created_by,purpose_kind,target_id,display_name) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6,'Synthetic source evidence')`,
   [wrongEvidence,org,site,'c'.repeat(64),proposer,randomUUID()]);
 const proposed={proposalId:randomUUID(),workOrderId:order,kind:'approved-labour',sourceRecordId:randomUUID(),
   currency:'GHS',amountMinor:'30000',evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Synthetic review'};
 for(const bad of [{evidenceId:wrongEvidence},{payerApprovalEvidenceId:wrongEvidence}]) {
  await assert.rejects(()=>proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{...proposed,...bad}),
    error=>error instanceof Error && 'code' in error && error.code==='ACCEPTED_EVIDENCE_REQUIRED');
 }
 const proposalId=randomUUID();
 await proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId,workOrderId:order,kind:'approved-labour',sourceRecordId:randomUUID(),
  currency:'GHS',amountMinor:'30000',evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Reviewed labour attestation',
 });
 // Simulate a proposal written before distinct evidence was enforced. Only the
 // disposable fixture owner may alter this immutable history during setup.
 const legacyId=randomUUID();
 await proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId:legacyId,workOrderId:order,kind:'approved-labour',sourceRecordId:randomUUID(),
  currency:'GHS',amountMinor:'30000',evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Legacy fixture',
 });
 const wrongLegacyId=randomUUID();
 await proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId:wrongLegacyId,workOrderId:order,kind:'approved-labour',sourceRecordId:randomUUID(),
  currency:'GHS',amountMinor:'30000',evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Legacy scope fixture',
 });
 const fixture=await admin.connect();
 try {
  await fixture.query('BEGIN');
  await fixture.query('ALTER TABLE public.vehicle_billing_source_proposals DISABLE TRIGGER vehicle_billing_source_proposals_immutable');
  await fixture.query('UPDATE public.vehicle_billing_source_proposals SET payer_approval_evidence_id=evidence_id WHERE id=$1',[legacyId]);
  await fixture.query('UPDATE public.vehicle_billing_source_proposals SET payer_approval_evidence_id=$1 WHERE id=$2',[wrongEvidence,wrongLegacyId]);
  await fixture.query('ALTER TABLE public.vehicle_billing_source_proposals ENABLE TRIGGER vehicle_billing_source_proposals_immutable');
  await fixture.query('COMMIT');
 } catch(error) { await fixture.query('ROLLBACK'); throw error; } finally { fixture.release(); }
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId:legacyId,approvedSourceId:randomUUID(),approvalReference:'Legacy duplicate evidence review',
 }),error=>error instanceof Error && 'code' in error && error.code==='DISTINCT_EVIDENCE_REQUIRED');
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId:wrongLegacyId,approvedSourceId:randomUUID(),approvalReference:'Legacy cross-order evidence review',
 }),error=>error instanceof Error && 'code' in error && error.code==='ACCEPTED_EVIDENCE_REQUIRED');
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
 // Preview requires all three current grants, including invoice.check for link visibility.
 await assert.rejects(()=>readVehicleInvoicePreview(runtime,scope(checker),order),/grants are required/);
 for(const cap of ['finance.report.read','finance.invoice.read']) {
  await admin.query(`INSERT INTO staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic preview fixture',now()-interval '1 hour')`,
   [randomUUID(),org,site,checker,cap]);
 }
 const preview=await readVehicleInvoicePreview(runtime,scope(checker),order);
 assert.equal(preview.issuable,false);
 assert.equal(preview.subtotalMinor,'30000');
 assert.equal(preview.snapshot.lines[0]?.id,approvedSourceId);
 assert.equal(preview.snapshot.payerId,payer);
 assert.deepEqual(preview.blockers,[]);
 assert.equal((await readVehicleInvoicePreview(runtime,scope(checker),order)).snapshotHash,preview.snapshotHash);
 await assert.rejects(()=>readVehicleInvoicePreview(runtime,scope(checker),randomUUID()),/not available/);
 const beforePreview=await admin.query('SELECT count(*)::int AS n FROM vehicle_invoice_revisions WHERE work_order_id=$1',[order]);
 assert.equal(beforePreview.rows[0].n,0);
 const invoiceId=randomUUID(),checkedRevisionId=randomUUID(),issuedRevisionId=randomUUID();
 const checked=await checkVehicleInvoice(runtime,scope(checker),randomUUID(),{
  invoiceId,checkedRevisionId,workOrderId:order,payerPartyId:payer,policyId,
  sourceIds:[approvedSourceId],reason:'Checked source and payer',
 });
 assert.equal(checked.totalMinor,'30000');
 const linkedPreview=await readVehicleInvoicePreview(runtime,scope(checker),order);
 assert.equal(linkedPreview.subtotalMinor,null);
 assert.equal(linkedPreview.snapshot.lines[0]?.linked,true);
 assert.notEqual(linkedPreview.snapshotHash,preview.snapshotHash);

 await assert.rejects(()=>issueVehicleInvoice(runtime,scope(issuer),randomUUID(),{
  invoiceId,issuedRevisionId,expectedRevision:1,reason:'Premature issue',
 }),error=>error instanceof Error && 'code' in error && error.code==='POST_RELEASE_INSPECTION_REQUIRED');
 // Model a historical technical release only inside this disposable fixture.
 // Its policy stays draft. This does not exercise or authorize technical sign-off.
 const document=randomUUID(),revision=randomUUID(),technicalPolicy=randomUUID(),completion=randomUUID(),release=randomUUID();
 const technicalGrant=randomUUID(),releaseGrant=randomUUID(),g5Grant=randomUUID(),headGrant=randomUUID();
 for(const [id,actor,cap] of [[technicalGrant,checker,'work-order.complete-technical'],
  [releaseGrant,issuer,'work-order.release-technical'],[g5Grant,allocator,'work-order.commercial-handover'],[headGrant,proposer,'work-order.inspect-post-release']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic isolated race fixture',now()-interval '1 day')`,[id,org,site,actor,cap]);
 }
 await admin.query('INSERT INTO controlled_documents(id,organisation_id,site_id,reference,created_by) VALUES($1,$2,$3,$4,$5)',
  [document,org,site,'SYNTHETIC-RACE',proposer]);
 await admin.query(`INSERT INTO controlled_document_revisions(id,organisation_id,site_id,document_id,revision,title,document_owner,status,created_by)
  VALUES($1,$2,$3,$4,'1','Synthetic draft','Test fixture','draft',$5)`,[revision,org,site,document,proposer]);
 await admin.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-technical-policy')",[technicalPolicy,org,site]);
 await admin.query(`INSERT INTO vehicle_technical_policy_packages(id,organisation_id,site_id,task_class,instruction_revision_id,inspection_required,required_qualification_code,evidence_id,created_by,reason)
  VALUES($1,$2,$3,'repair',$4,false,'TEST-ONLY',$5,$6,'Synthetic draft fixture')`,[technicalPolicy,org,site,revision,evidence,proposer]);
 const version=Number((await admin.query('SELECT version FROM work_orders WHERE id=$1',[order])).rows[0].version);
 await admin.query(`INSERT INTO vehicle_technical_completion_decisions(id,organisation_id,site_id,work_order_id,policy_id,work_order_version,signed_by,sign_grant_id,sign_grant_revision,reason,qualification_snapshot)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,'Synthetic historical fixture','[]')`,[completion,org,site,order,technicalPolicy,version,checker,technicalGrant]);
 await admin.query(`INSERT INTO vehicle_technical_release_decisions(id,organisation_id,site_id,work_order_id,completion_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason,collection_zone_reference)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,'Synthetic historical fixture','Synthetic collection zone')`,[release,org,site,order,completion,technicalPolicy,version,issuer,releaseGrant]);
 // A separate historical post-release record is needed for the G5 race.
 await admin.query(`INSERT INTO vehicle_post_release_inspections
  (id,organisation_id,site_id,work_order_id,release_id,policy_id,instruction_revision_id,work_order_version,outcome,
   evidence_id,actor_id,grant_id,grant_revision,reason)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,'passed',$9,$10,$11,1,'Synthetic historical inspection')`,
  [randomUUID(),org,site,order,release,technicalPolicy,revision,version+1,evidence,proposer,headGrant]);
 await admin.query('UPDATE work_orders SET version=version+2 WHERE id=$1',[order]);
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
 // The synthetic handover actor also has a scoped workshop read role.
 const placement=randomUUID();
 await admin.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[placement,org,site]);
 await admin.query("INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by) VALUES($1,$2,$3,$4,'supervisor',1,$4,$4)",[placement,org,site,allocator]);
 const pendingReadId=randomUUID();
 const pendingCloseout=await readVehicleCloseoutWorkspace(runtime,scope(allocator),order,pendingReadId);
 assert.equal(pendingCloseout.canReviewHandover,true);
 assert.equal(pendingCloseout.canHandover,false);
 assert.equal(pendingCloseout.canReviewSettlement,false);
 assert.deepEqual(pendingCloseout.settlementReview,[],'Handover authority alone does not disclose invoice amounts');
 assert.ok(pendingCloseout.handoverBlockers.some(b=>b.code==='REFUND_PENDING'));
 await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,'finance.invoice.read',1,$4,'Synthetic invoice review authority',now()-interval '1 day')`,
   [randomUUID(),org,site,allocator]);
 const reviewReadId=randomUUID();
 const review=await readVehicleCloseoutWorkspace(runtime,scope(allocator),order,reviewReadId);
 assert.equal(review.canReviewSettlement,true);
 assert.equal(review.settlementReview[0]?.invoiceId,issuedRevisionId);
 assert.equal(review.settlementReview[0]?.balance.totalMinor,'30000');
 assert.equal(review.settlementReview[0]?.balance.pendingRefund,true);
 assert.equal(review.settlementReview[0]?.balance.settled,false);
 if(process.env.VMMS_TEST_G5_CF_RESTRICTED==='yes') {
  // Migration 406 supplies the restricted finance and audit privileges.
  const cfUrl=new URL(scopedUrl);cfUrl.username='vmms_cf_runtime';cfUrl.password='';
  const cf=makePool(cfUrl.toString());
  try {
   await scoped(cf,scope(allocator),async c=>{
    const acl=await c.query(`SELECT current_user AS role,
      has_column_privilege(current_user,'public.sensitive_read_events','action','INSERT') AS audit,
      has_table_privilege(current_user,'public.vehicle_invoice_revisions','UPDATE') AS invoice_update,
      has_table_privilege(current_user,'public.sensitive_read_events','SELECT') AS audit_read`);
    assert.deepEqual(acl.rows[0],{role:'vmms_cf_runtime',audit:true,invoice_update:false,audit_read:false});
    const authority=await c.query("SELECT public.lock_vehicle_operation_grant('finance.invoice.read') AS g");
    assert.ok(authority.rows[0].g);
    const invoice=await c.query('SELECT total_minor,currency_code,payer_party_id FROM public.vehicle_invoice_revisions WHERE id=$1',[issuedRevisionId]);
    assert.equal(invoice.rowCount,1);
    const balance=await readG5InvoiceBalance(c,scope(allocator),issuedRevisionId,invoice.rows[0],payer);
    assert.equal(balance.pendingRefund,true);
    await recordSensitiveRead(c,scope(allocator),'vehicle-g5-settlement-read-prepared',1,randomUUID());
   });
   await scoped(cf,{...scope(allocator),siteId:randomUUID()},async c=>{
    assert.equal((await c.query('SELECT id FROM public.vehicle_invoice_revisions WHERE id=$1',[issuedRevisionId])).rowCount,0);
    assert.equal((await c.query("SELECT public.lock_vehicle_operation_grant('finance.invoice.read') AS g")).rows[0].g,null);
   });
   await scoped(cf,scope(head),async c=>{
    assert.equal((await c.query('SELECT id FROM public.vehicle_invoice_revisions WHERE id=$1',[issuedRevisionId])).rowCount,0);
    assert.equal((await c.query("SELECT public.lock_vehicle_operation_grant('finance.invoice.read') AS g")).rows[0].g,null);
   });
   await assert.rejects(()=>scoped(cf,scope(allocator),c=>recordSensitiveRead(c,scope(head),
     'vehicle-g5-settlement-read-prepared',1,randomUUID())),e=>(e as {code?:string}).code==='42501');
   await assert.rejects(()=>scoped(cf,scope(allocator),c=>c.query(
     'UPDATE public.vehicle_invoice_revisions SET total_minor=0 WHERE id=$1',[issuedRevisionId])),
     e=>(e as {code?:string}).code==='42501');
  } finally {await cf.end();}
 }
 const deniedReadId=randomUUID();
 const deniedCloseout=await readVehicleCloseoutWorkspace(runtime,scope(head),order,deniedReadId);
 assert.equal(deniedCloseout.canReviewHandover,false);
 assert.deepEqual(deniedCloseout.handoverBlockers,[]);
 assert.deepEqual(deniedCloseout.invoices,[]);
 const audits=await admin.query(`SELECT actor_id,action,projection_revision,result_count,request_id
   FROM sensitive_read_events WHERE organisation_id=$1 AND site_id=$2 AND request_id=ANY($3::uuid[])
   AND action='vehicle-g5-settlement-read-prepared'`,[org,site,[pendingReadId,reviewReadId,deniedReadId]]);
 assert.deepEqual(audits.rows,[{actor_id:allocator,action:'vehicle-g5-settlement-read-prepared',
   projection_revision:1,result_count:1,request_id:reviewReadId}]);
 // A failed audit insert must prevent disclosure of the financial projection.
 await admin.query(`CREATE FUNCTION synthetic_fail_g5_audit() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN IF NEW.action='vehicle-g5-settlement-read-prepared' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF;
   RETURN NEW; END $$`);
 await admin.query('CREATE TRIGGER synthetic_fail_g5_audit BEFORE INSERT ON sensitive_read_events FOR EACH ROW EXECUTE FUNCTION synthetic_fail_g5_audit()');
 try {
   await assert.rejects(()=>readVehicleCloseoutWorkspace(runtime,scope(allocator),order,randomUUID()),/Synthetic audit failure/);
 } finally {
   await admin.query('DROP TRIGGER synthetic_fail_g5_audit ON sensitive_read_events');
   await admin.query('DROP FUNCTION synthetic_fail_g5_audit()');
 }

 await assert.rejects(()=>verifyVehicleRefund(runtime,scope(verifier),randomUUID(),refundId,{
  id:randomUUID(),externalReference:'TEST-REFUND',evidenceId:evidence,originalRouteVerified:true,creditNote:null,reason:'Missing credit',
 }));
 const key=randomUUID(),verification={id:randomUUID(),externalReference:'TEST-REFUND',evidenceId:evidence,originalRouteVerified:true,
  creditNote:{id:randomUUID(),reference:'TEST-CREDIT',evidenceId:payerEvidence},reason:'Verified external refund'};
 const [posted,replayed]=await Promise.all([
  verifyVehicleRefund(runtime,scope(verifier),key,refundId,verification),
  verifyVehicleRefund(runtime,scope(verifier),key,refundId,verification),
 ]);
 assert.equal(posted.state,'verified');
 assert.deepEqual(replayed,posted);
 const refundHistory=await admin.query(`SELECT
  (SELECT count(*)::int FROM vehicle_refund_postings WHERE refund_id=$1) AS postings,
  (SELECT count(*)::int FROM vehicle_refund_credit_notes WHERE refund_id=$1) AS credits,
  (SELECT count(*)::int FROM command_receipts WHERE actor_id=$2 AND command_id=$3) AS receipts,
  (SELECT count(*)::int FROM domain_events WHERE aggregate_id=$1 AND event_type='refund.verified') AS events`,[refundId,verifier,key]);
 assert.deepEqual(refundHistory.rows[0],{postings:1,credits:1,receipts:1,events:1});
 assert.deepEqual(await verifyVehicleRefund(runtime,scope(verifier),key,refundId,verification),posted);
 assert.equal((await readVehicleRefunds(runtime,scope(verifier))).items[0].state,'verified');
 const report=await readVehicleFinanceReport(runtime,scope(approver));
 assert.equal(report.items[0].invoicedMinor,'25000');
 assert.equal(report.items[0].allocatedMinor,'25000');
 assert.equal(report.items[0].refundedMinor,'5000');
 assert.equal(report.items[0].netVerifiedPaymentMinor,'25000');
 const detail=await readVehicleReceivablesDetail(runtime,scope(approver));
 assert(Array.isArray(detail.openInvoices));
 assert(detail.months.some(m=>m.currency==='GHS'));
 await assert.rejects(()=>readVehicleReceivablesDetail(runtime,scope(head)),/reporting and invoice-read/);
 const payers=await listVehicleStatementPayers(runtime,scope(approver));
 assert(payers.payers.some(p=>p.id===payer));
 const statement=await readVehiclePayerStatement(runtime,scope(approver),payer);
 assert.deepEqual(statement.entries.map(e=>e.kind),['invoice','allocation','credit-note','refund']);
 assert.equal(statement.entries.reduce((n,e)=>n+(e.kind==='invoice'||e.kind==='refund'?1n:-1n)*BigInt(e.amount),0n),0n);
 const commercial=await readWorkOrderBilling(runtime,scope(approver),order);
 assert.equal(commercial.invoices[0]?.revisionId,issuedRevisionId);
 assert.equal(commercial.sources[0]?.id,approvedSourceId);
 assert.equal(commercial.allocations[0]?.id,allocationId);
 await assert.rejects(()=>readVehiclePayerStatement(runtime,scope(head),payer),/reporting and invoice-read/);
 await assert.rejects(()=>readWorkOrderBilling(runtime,scope(head),order),/reporting and invoice-read/);
 await assert.rejects(()=>readVehiclePayerStatement(runtime,{...scope(approver),siteId:randomUUID()},payer));
 const workspace=await readVehicleBillingWorkspace(runtime,scope(issuer));
 assert(workspace.actions.includes('invoice.issue'));
 assert.equal(workspace.invoices.length,1);
 assert.equal(workspace.invoices[0].state,'issued');
 assert(workspace.invoices[0].version>=2);
 const invoiceDetail=await readVehicleBillingRecord(runtime,scope(issuer),'invoice',issuedRevisionId);
 assert.equal(invoiceDetail.title,issued.number);
 assert.equal(invoiceDetail.lines[0].amountMinor,'30000');
 assert.equal((await readVehicleBillingRecord(runtime,scope(issuer),'charge',approvedSourceId)).amountMinor,'30000');
 assert.equal((await readVehicleBillingRecord(runtime,scope(verifier),'payment',paymentId)).status,'Verified');
 assert.equal((await readVehicleBillingRecord(runtime,scope(allocator),'allocation',allocationId)).amountMinor,'30000');
 assert.equal((await readVehicleBillingRecord(runtime,scope(receiptIssuer),'receipt',receipt.receiptId)).title,receipt.number);
 await assert.rejects(()=>readVehicleBillingRecord(runtime,scope(head),'invoice',issuedRevisionId),/Current billing authority/);
 await assert.rejects(()=>readVehicleBillingRecord(runtime,{...scope(issuer),siteId:randomUUID()},'invoice',issuedRevisionId));

 await assert.rejects(()=>readVehicleBillingWorkspace(runtime,scope(head)),/Current billing authority/);
 await assert.rejects(()=>readVehicleBillingWorkspace(runtime,{...scope(issuer),siteId:randomUUID()}));
 const headReport=await readVehicleFinanceReport(runtime,scope(head));
 assert.deepEqual(headReport.items,report.items);
 await scoped(runtime,scope(head),async client=>{
  const raw=await client.query('SELECT id FROM public.vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2',[org,site]);
  assert.equal(raw.rowCount,0,'Head totals do not grant raw invoice access');
 });
 await assert.rejects(()=>readVehicleFinanceReport(runtime,{...scope(head),siteId:randomUUID()}));
 const {scoped:inScope}=await import('../src/db.js');
 const beforeHandover=await inScope(runtime,scope(allocator),c=>workshopDetail(c,order));
 assert.equal(beforeHandover.gates.find(g=>g.code==='G3')?.state,'complete');
 assert.equal(beforeHandover.gates.find(g=>g.code==='G4')?.state,'complete');
 assert.equal(beforeHandover.gates.find(g=>g.code==='G5')?.state,'pending');
 assert.equal(beforeHandover.closeoutPath.find(s=>s.code==='supervisor-completion')?.state,'complete');
 assert.equal(beforeHandover.closeoutPath.find(s=>s.code==='team-lead-release')?.state,'complete');
 assert.equal(beforeHandover.closeoutPath.find(s=>s.code==='head-inspection')?.state,'complete');
 const readyCloseout=await readVehicleCloseoutWorkspace(runtime,scope(allocator),order,randomUUID());
 assert.equal(readyCloseout.canHandover,true);
 assert.deepEqual(readyCloseout.handoverBlockers,[]);
 assert.equal(readyCloseout.settlementReview[0]?.balance.paidMinor,'25000');
 assert.equal(readyCloseout.settlementReview[0]?.balance.dueMinor,'25000');
 assert.equal(readyCloseout.settlementReview[0]?.balance.settled,true);
 const g5={workOrderId:order,expectedWorkOrderVersion:version+2,technicalReleaseId:release,
  invoiceRevisionId:issuedRevisionId,recipientName:'Synthetic recipient',custodyReference:'TEST-CUSTODY',handoverNotes:'Synthetic race'};
 const hazard={expectedVersion:version+2,scope:{kind:'workOrder' as const},category:'safety' as const,
  severity:'stop' as const,reason:'Synthetic post-release hazard',source:'Test fixture'};
 await assert.rejects(()=>openHold(runtime,scope(proposer),randomUUID(),order,hazard),{code:'POST_RELEASE_SAFETY_REQUIRED'});
 const contenders=await Promise.allSettled([
  recordG5CommercialHandover(runtime,scope(allocator),randomUUID(),g5),
  recordG5CommercialHandover(runtime,scope(allocator),randomUUID(),g5),
  openHold(runtime,scope(proposer),randomUUID(),order,{expectedVersion:version+2,scope:{kind:'workOrder'},
   category:'safety',severity:'stop',reason:'Synthetic race hold',source:'Test fixture'},true),
 ]);
 assert.equal(contenders.filter(result=>result.status==='fulfilled').length,1);
 for(const result of contenders) if(result.status==='rejected') assert.equal(result.reason.code,'STALE_VERSION');
 const race=await admin.query(`SELECT (SELECT count(*)::int FROM vehicle_g5_handover_decisions WHERE work_order_id=$1) AS handovers,
  (SELECT count(*)::int FROM holds WHERE work_order_id=$1) AS holds,
  (SELECT version FROM work_orders WHERE id=$1) AS version`,[order]);
 assert.equal(race.rows[0].handovers+race.rows[0].holds,1);
 assert.equal(race.rows[0].version,version+3);
 const afterRace=await inScope(runtime,scope(allocator),c=>workshopDetail(c,order));
 assert.equal(afterRace.gates.find(g=>g.code==='G5')?.state,race.rows[0].handovers?'complete':'pending');
 if(race.rows[0].handovers) {
   assert.equal(afterRace.closeoutPath.find(s=>s.code==='supervisor-completion')?.state,'complete');
   assert.equal(afterRace.closeoutPath.find(s=>s.code==='team-lead-release')?.state,'complete');
   assert.equal(afterRace.closeoutPath.find(s=>s.code==='head-inspection')?.state,'complete');
 }
 if(race.rows[0].holds) assert.equal(afterRace.gates.find(g=>g.code==='G4')?.state,'pending');

 const hazardKey=randomUUID(),laterHazard={...hazard,expectedVersion:version+3};
 const reported=await openHold(runtime,scope(proposer),hazardKey,order,laterHazard,true);
 assert.ok(reported.holds.some(h=>h.postRelease&&!h.resolution));
 const afterHold=await inScope(runtime,scope(allocator),c=>workshopDetail(c,order));
 assert.ok(afterHold.gates.slice(2).every(g=>g.state==='pending'));
 assert.ok(afterHold.closeoutPath.filter(s=>['supervisor-completion','team-lead-release','head-inspection'].includes(s.code))
   .every(s=>s.state!=='complete'));

 const hazardReplay=await openHold(runtime,scope(proposer),hazardKey,order,laterHazard,true);
 assert.deepEqual(hazardReplay,reported);
 const hazardEvent=await admin.query(`SELECT new_state FROM domain_events WHERE aggregate_id=$1
  AND event_type='safety.post-release-hold-opened' AND aggregate_version=$2`,[order,version+4]);
 assert.equal(hazardEvent.rowCount,1);
 assert.equal(hazardEvent.rows[0].new_state.releaseId,release);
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
 const csv=vehicleLedgerCsv(ledger);
 const csvLines=csv.trimEnd().split('\r\n');
 assert.equal(csvLines.length,1+ledger.items.length+ledger.totals.length);
 assert.match(csvLines[0]!,/^currency,unit,revenueMinor,expenseMinor,grossProfitMinor,operatingResultMinor,/);
 assert(csvLines.some(row=>row.startsWith('"GHS","consolidated","25000","1000"')));
 assert(csvLines.some(row=>row.startsWith('"GHS","mobile","0","400"')));
 assert(csv.endsWith('\r\n'));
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
  [approver,'hr.leave.review'],[approver,'hr.attendance.review'],[verifier,'hr.document.manage'],[verifier,'hr.document.read'],
  [proposer,'hr.record.read']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic HR authority',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
 }
 const subject=receiptIssuer;
 const prof=await requestVehicleHr(runtime,scope(proposer),randomUUID(),{kind:'profile',subjectId:subject,reason:'Employment record',
  content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
   displayJobTitle:'Technician',expectedRevision:0}});
 await assert.rejects(()=>decideVehicleHr(runtime,scope(proposer),randomUUID(),prof.id,{decision:'approved',reason:'Self'}));
 await decideVehicleHr(runtime,scope(approver),randomUUID(),prof.id,{decision:'approved',reason:'Verified'});
 const location={consent:true,latitude:5,longitude:-0.2,accuracyMetres:10};
 await assert.rejects(()=>recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in'}),/location/);
 await assert.rejects(()=>recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in',location}),/where you are working/);
 const clockIn=await recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in',location,workContext:{kind:'roadside',reference:'Synthetic job'}});
 await assert.rejects(()=>recordVehicleAttendance(runtime,scope(subject),randomUUID(),{kind:'in'}));
 await assert.rejects(()=>reviewAttendanceLocation(runtime,scope(proposer),randomUUID(),clockIn.id,{decision:'verified',reason:'No review grant'}));
 const locationEvidence=await readVehicleHr(runtime,scope(approver),subject);
 assert.equal(locationEvidence.locationReviews.length,1);
 assert.equal(locationEvidence.locationReviews[0].workContext,'roadside');
 assert.equal(locationEvidence.locationReviews[0].workReference,'Synthetic job');
 await reviewAttendanceLocation(runtime,scope(approver),randomUUID(),clockIn.id,{decision:'verified',reason:'Synthetic job corroborated'});
 await assert.rejects(()=>reviewAttendanceLocation(runtime,scope(approver),randomUUID(),clockIn.id,{decision:'unverified',reason:'Duplicate'}));
 const reviewed=await readVehicleHr(runtime,scope(approver),subject);
 assert.equal(reviewed.locationReviews[0].decision,'verified');
 assert(reviewed.locationReviews[0].reviewerName);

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
 const headHr=await readVehicleHr(runtime,scope(head),subject);
 assert.equal(headHr.canReviewSiteAttendance,true);
 assert.equal(headHr.originalTimesOnly,true);
 assert.equal(headHr.attendance.length,2);
 assert.equal(headHr.profiles[0].subjectId,subject);
 assert.deepEqual(headHr.locationReviews,[]);
 assert.deepEqual(headHr.actions,[]);
 await assert.rejects(()=>readVehicleHrDocuments(runtime,scope(head),subject));
 await assert.rejects(()=>reviewAttendanceLocation(runtime,scope(head),randomUUID(),clockIn.id,{decision:'verified',reason:'No HR grant'}));
 const readOnlyHr=await readVehicleHr(runtime,scope(proposer),subject);
 assert.equal(readOnlyHr.attendance.length,2);
 assert.equal(readOnlyHr.profiles[0].subjectId,subject);
 assert(readOnlyHr.actions.includes('hr.record.read'));
 assert(!readOnlyHr.actions.includes('hr.record.approve'));
 await recordVehicleHrDocument(runtime,scope(verifier),randomUUID(),{subjectId:subject,category:'employment',restrictedReference:'restricted:fixture'});
 assert.equal((await readVehicleHrDocuments(runtime,scope(verifier),subject)).items.length,1);
 await assert.rejects(()=>readVehicleHrDocuments(runtime,scope(subject),subject));
 await assert.rejects(()=>readVehicleHr(runtime,scope(subject),proposer));
 const selfHr=await readVehicleHr(runtime,scope(subject));
 assert.equal(selfHr.attendanceSubjectId,subject);
 assert.deepEqual(selfHr.profiles.map(profile=>profile.subjectId),[subject]);
 assert.equal(selfHr.canReviewSiteAttendance,false);
 assert.deepEqual(selfHr.actions,[]);
 await scoped(runtime,scope(subject),async client=>{
  const other=await client.query('SELECT staff_user_id FROM vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3',[org,site,proposer]);
  assert.equal(other.rowCount,0,'Self access must not expose another staff profile');
 });
 await admin.query('UPDATE memberships SET active=false WHERE user_id=$1 AND site_id=$2',[subject,site]);
 await assert.rejects(()=>readVehicleHr(runtime,scope(subject)),{code:'SITE_FORBIDDEN'});

});
test('tariff attendance uses the current payer scope and approved rate with independent review',async()=>{
 for(const [actor,cap] of [[proposer,'finance.rate-card.prepare'],[approver,'finance.rate-card.approve'],
  [proposer,'finance.rate-card.read'],[proposer,'finance.source.approve']] as const) {
  await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic tariff authority',now()-interval '1 day') ON CONFLICT DO NOTHING`,
   [randomUUID(),org,site,actor,cap]);
 }
 const rate=await proposeVehicleRate(runtime,scope(proposer),randomUUID(),{service:'routine-service',currency:'GHS',
  effectiveFrom:new Date(Date.now()-3600000).toISOString(),effectiveUntil:null,attendanceMinor:'12345',
  includedMinutes:60,hourlyMinor:'30000',diagnosticMinor:'60000',approvalSourceReference:'Synthetic tariff'});
 await decideVehicleRate(runtime,scope(approver),randomUUID(),rate.id,{approved:true,publicVisible:false,reason:'Independent tariff review'});
 const revision=randomUUID(),response=randomUUID();
 const placement=(await admin.query('SELECT id FROM staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3',[org,site,head])).rows[0].id;
 await admin.query(`INSERT INTO work_order_scope_revisions(id,organisation_id,site_id,work_order_id,revision,
  requested_kind,rationale,scope_digest,source_work_order_version,prepared_by,authority_decision,estimate_minor_units,estimate_currency)
  VALUES($1,$2,$3,$4,1,'repair','Synthetic scope',$5,1,$6,'{}',12345,'GHS')`,[revision,org,site,order,'c'.repeat(64),head]);
 await admin.query(`INSERT INTO work_order_scope_payer_responses(id,organisation_id,site_id,work_order_id,scope_revision_id,
  payer_party_id,scope_digest,decision,respondent_name,respondent_relationship,authority_basis,identity_check_summary,
  scope_read_back,response_summary,actor_id,actor_placement_id,authority_snapshot)
  VALUES($1,$2,$3,$4,$5,$6,$7,'approved','Synthetic payer','payer','Synthetic authority','Synthetic check',true,
  'Synthetic response',$8,$9,'{}')`,[response,org,site,order,revision,payer,'c'.repeat(64),head,placement]);
 const input={proposalId:randomUUID(),workOrderId:order,scopeRevisionId:revision,rateVersionId:rate.id,
  evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Synthetic attendance review'};
 const selectable=await readVehicleBillingWorkspace(runtime,scope(proposer));
 assert.deepEqual(selectable.tariffScopes.filter(r=>r.workOrderId===order).map(r=>r.scopeRevisionId),[revision]);
 assert.equal(selectable.tariffScopes.find(r=>r.scopeRevisionId===revision)?.amountMinor,'12345');
 const reviewOnly=await readVehicleBillingWorkspace(runtime,scope(approver));
 assert.deepEqual(reviewOnly.tariffScopes,[]);
 await assert.rejects(()=>proposeVehicleTariffAttendance(runtime,scope(checker),randomUUID(),input));
 await assert.rejects(()=>proposeVehicleTariffAttendance(runtime,scope(proposer),randomUUID(),{...input,scopeRevisionId:randomUUID()}),
  {code:'PAYER_SCOPE_REQUIRED'});
 await assert.rejects(()=>proposeVehicleTariffAttendance(runtime,scope(proposer),randomUUID(),{...input,rateVersionId:randomUUID()}),
  {code:'EFFECTIVE_RATE_REQUIRED'});
 const key=randomUUID();
 const proposed=await proposeVehicleTariffAttendance(runtime,scope(proposer),key,input);
 assert.deepEqual(await proposeVehicleTariffAttendance(runtime,scope(proposer),key,input),proposed);
 const detail=await readVehicleBillingRecord(runtime,scope(approver),'proposal',proposed.id);
 assert.ok(detail.fields.some(f=>f.label==='Attendance fee'&&f.value==='GHS 123.45'));
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
  proposalId:proposed.id,approvedSourceId:randomUUID(),approvalReference:'Self approval'}),{code:'INDEPENDENT_APPROVAL_REQUIRED'});
 const approved=await approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId:proposed.id,approvedSourceId:randomUUID(),approvalReference:'Independent attendance approval'});
 const charge=await admin.query('SELECT amount_minor,currency_code FROM vehicle_billing_approved_sources WHERE id=$1',[approved.id]);
 assert.equal(charge.rows[0].amount_minor,'12345');
 assert.equal(charge.rows[0].currency_code,'GHS');
 const chargeDetail=await readVehicleBillingRecord(runtime,scope(approver),'charge',approved.id);
 assert.ok(chargeDetail.fields.some(f=>f.label==='Attendance fee'&&f.value==='GHS 123.45'));
 assert.ok(chargeDetail.related.some(r=>r.kind==='proposal'&&r.id===proposed.id));
 const workspace=await readVehicleBillingWorkspace(runtime,scope(proposer));
 assert.ok(workspace.tariffRates.some(r=>r.id===rate.id));
 const event=await admin.query("SELECT new_state FROM domain_events WHERE aggregate_id=$1 AND event_type='finance.tariff-attendance.proposed'",[proposed.id]);
 assert.equal(event.rows[0].new_state.payerResponseId,response);
 assert.equal(event.rows[0].new_state.tariffSnapshot.price.versionId,rate.id);
 const pending=await proposeVehicleTariffAttendance(runtime,scope(proposer),randomUUID(),{...input,proposalId:randomUUID()});
 const nextRevision=randomUUID();
 await admin.query(`INSERT INTO work_order_scope_revisions(id,organisation_id,site_id,work_order_id,revision,
  requested_kind,rationale,scope_digest,source_work_order_version,prepared_by,authority_decision,estimate_minor_units,estimate_currency)
  VALUES($1,$2,$3,$4,2,'repair','Changed synthetic scope',$5,1,$6,'{}',999,'GHS')`,
  [nextRevision,org,site,order,'d'.repeat(64),head]);
 await admin.query(`INSERT INTO work_order_scope_payer_responses(id,organisation_id,site_id,work_order_id,scope_revision_id,
  payer_party_id,scope_digest,decision,respondent_name,respondent_relationship,authority_basis,identity_check_summary,
  scope_read_back,response_summary,actor_id,actor_placement_id,authority_snapshot)
  VALUES($1,$2,$3,$4,$5,$6,$7,'approved','Synthetic payer','payer','Synthetic authority','Synthetic check',true,
  'Synthetic response',$8,$9,'{}')`,[randomUUID(),org,site,order,nextRevision,payer,'d'.repeat(64),head,placement]);
 await assert.rejects(()=>approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{
  proposalId:pending.id,approvedSourceId:randomUUID(),approvalReference:'Stale scope'}),{code:'SCOPE_SUPERSEDED'});
 const refreshed=await readVehicleBillingWorkspace(runtime,scope(proposer));
 assert.deepEqual(refreshed.tariffScopes.filter(r=>r.workOrderId===order).map(r=>r.scopeRevisionId),[nextRevision]);
 await assert.rejects(()=>proposeVehicleTariffAttendance(runtime,scope(proposer),randomUUID(),{
  ...input,proposalId:randomUUID(),scopeRevisionId:nextRevision}),{code:'PAYER_AMOUNT_MISMATCH'});

});

}
