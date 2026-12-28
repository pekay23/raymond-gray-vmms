// One-off synthetic examples for a disposable local VMMS browser database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { makePool } from '../apps/api/src/db.js';
import { approveVehicleBillingPolicy, proposeVehicleBillingSource, approveVehicleBillingSource,
  checkVehicleInvoice, issueVehicleInvoice, allocateVehicleInvoicePayment, issueVehicleReceipt } from '../apps/api/src/vehicle-billing-commands.js';
import { recordVerifiedExternalPayment } from '../apps/api/src/external-payment.js';

assert(process.argv.includes('--run-local-synthetic'), 'Explicit local synthetic seed flag required.');
const container='vmms-journey-1202eecd7e2b9e3836551652ad409486';
const database='vmms_evidence_browser_7980_a736b09390';
const site='3a9821b9-fdd1-45bd-b232-babfa6579b9f';
const inspect=JSON.parse(execFileSync('docker',['inspect',container],{encoding:'utf8'}))[0];
assert.equal(inspect.Config.Image,'postgres:17');
const env: string[]=inspect.Config.Env;
const password=env.find(v=>v.startsWith('POSTGRES_PASSWORD='))?.slice('POSTGRES_PASSWORD='.length);
assert(password);
const binding=inspect.NetworkSettings.Ports['5432/tcp'][0];
assert.equal(binding.HostIp,'127.0.0.1');
const ownerUrl=new URL('postgresql://fixture_owner@127.0.0.1');
ownerUrl.password=password;ownerUrl.port=binding.HostPort;ownerUrl.pathname='/'+database;
const admin=new pg.Pool({connectionString:ownerUrl.toString()});
const login='vmms_seed_'+randomBytes(6).toString('hex'), loginPassword=randomBytes(24).toString('hex');
let runtime: ReturnType<typeof makePool>|undefined, created=false;
try {
 const siteRow=await admin.query("SELECT organisation_id,name FROM public.sites WHERE id=$1",[site]);
 assert.equal(siteRow.rowCount,1);assert.equal(siteRow.rows[0].name,'Synthetic Browser Site');
 const org=siteRow.rows[0].organisation_id as string;
 const existing=await admin.query("SELECT 1 FROM public.vehicle_billing_policies WHERE organisation_id=$1 AND site_id=$2 LIMIT 1",[org,site]);
 assert.equal(existing.rowCount,0,'Finance examples already exist; refusing to duplicate.');
 const users=await admin.query(`SELECT u.id,u.username FROM public.staff_users u JOIN public.memberships m ON m.user_id=u.id
   WHERE m.site_id=$1 AND m.active AND u.active`,[site]);
 const actor=(name:string)=>{const row=users.rows.find(r=>r.username===name);assert(row,name);return row.id as string;};
 const approver=actor('browser-role-finance-approver'), proposer=actor('browser-role-billing'),
  checker=actor('browser-supervisor'),issuer=actor('browser-role-finance-billing'),
  verifier=actor('browser-advisor'),allocator=actor('browser-team-lead'),receiptIssuer=actor('browser-technician');
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 await admin.query(`CREATE ROLE ${login} LOGIN PASSWORD '${loginPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
 created=true;
 await admin.query(`GRANT vmms_runtime TO ${login}`);
 const runtimeUrl=new URL(ownerUrl);runtimeUrl.username=login;runtimeUrl.password=loginPassword;
 runtimeUrl.searchParams.set('options','-c role=vmms_runtime');
 runtime=makePool(runtimeUrl.toString());
 const role=await runtime.query('SELECT current_user');assert.equal(role.rows[0].current_user,'vmms_runtime');
 for(const [person,cap] of [[approver,'finance.policy.approve'],[proposer,'finance.source.propose'],
  [approver,'finance.source.approve'],[checker,'invoice.check'],[issuer,'invoice.issue'],
  [verifier,'payment.verify'],[allocator,'payment.allocate'],[receiptIssuer,'receipt.issue']] as const) {
  await admin.query(`INSERT INTO public.staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,
    grant_revision,granted_by,basis_reference,valid_from,valid_until)
    VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic local example only',now()-interval '1 minute',now()+interval '8 hours')`,
    [randomUUID(),org,site,person,cap,approver]);
 }
 const policyId=randomUUID();
 await approveVehicleBillingPolicy(runtime,scope(approver),randomUUID(),{
  policyId,currency:'GHS',legalEntityReference:'SYNTHETIC TEST ENTITY',taxRuleReference:'SYNTHETIC TEST ONLY',
  invoiceNumberRuleReference:'Synthetic invoice sequence',receiptNumberRuleReference:'Synthetic receipt sequence',
  paymentTermsReference:'Synthetic example only',invoicePrefix:'TEST-INV-',receiptPrefix:'TEST-RCT-',
  invoiceFirstNumber:1,receiptFirstNumber:1,effectiveFrom:'2020-01-01T00:00:00Z',effectiveUntil:null,
  approvalReference:'Synthetic local verification only',
 });
 await admin.query(`INSERT INTO public.finance_payment_source_policies
  (id,organisation_id,site_id,source_reference,method_category,effective_from,approved_by,approval_grant_id)
  SELECT $1,$2,$3,'Synthetic bank source','bank-transfer',now()-interval '1 day',$4,id
  FROM public.staff_authority_grants WHERE organisation_id=$2 AND site_id=$3 AND staff_user_id=$4
    AND capability='finance.policy.approve' ORDER BY grant_revision DESC LIMIT 1`,[randomUUID(),org,site,approver]);
 const orders=await admin.query(`SELECT id,client_party_id FROM public.work_orders
  WHERE organisation_id=$1 AND site_id=$2 ORDER BY created_at,id LIMIT 2`,[org,site]);
 assert.equal(orders.rowCount,2);
 for(const [index,order] of orders.rows.entries()) {
  assert(order.client_party_id);
  const evidence=randomUUID(),payerEvidence=randomUUID();
  for(const [id,hash] of [[evidence,'a'],[payerEvidence,'b']]) {
   await admin.query(`INSERT INTO public.evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by)
    VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5)`,[id,org,site,hash.repeat(64),proposer]);
  }
  const proposalId=randomUUID(),sourceId=randomUUID(),invoiceId=randomUUID(),issuedRevisionId=randomUUID();
  const amount=index===0?'30000':'75000';
  await proposeVehicleBillingSource(runtime,scope(proposer),randomUUID(),{
   proposalId,workOrderId:order.id,kind:'approved-labour',sourceRecordId:randomUUID(),
   currency:'GHS',amountMinor:amount,evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Synthetic test labour',
  });
  await approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{proposalId,approvedSourceId:sourceId,approvalReference:'Synthetic test review'});
  await checkVehicleInvoice(runtime,scope(checker),randomUUID(),{invoiceId,checkedRevisionId:randomUUID(),
   workOrderId:order.id,payerPartyId:order.client_party_id,policyId,sourceIds:[sourceId],reason:'Synthetic test check'});
  await issueVehicleInvoice(runtime,scope(issuer),randomUUID(),{invoiceId,issuedRevisionId,expectedRevision:1,reason:'Synthetic test issue'});
  if(index===0) {
   const paymentId=randomUUID(),allocationId=randomUUID();
   await recordVerifiedExternalPayment(runtime,scope(verifier),randomUUID(),{paymentId,payerPartyId:order.client_party_id,
    amountMinor:amount,currency:'GHS',paidAt:new Date().toISOString(),methodCategory:'bank-transfer',
    externalReference:'SYNTHETIC-'+paymentId,evidenceId:evidence});
   await allocateVehicleInvoicePayment(runtime,scope(allocator),randomUUID(),{invoiceId,issuedRevisionId,paymentId,allocationId,
    expectedVersion:2,amountMinor:amount,reason:'Synthetic test allocation'});
   await issueVehicleReceipt(runtime,scope(receiptIssuer),randomUUID(),{invoiceId,issuedRevisionId,allocationId,
    receiptId:randomUUID(),expectedVersion:3,reason:'Synthetic test receipt'});
  }
 }
 console.log('Created two synthetic invoices, one verified payment and one receipt in the local fixture.');
} finally {
 await runtime?.end();
 if(created) { await admin.query(`REVOKE vmms_runtime FROM ${login}`); await admin.query(`DROP ROLE ${login}`); }
 await admin.end();
}
