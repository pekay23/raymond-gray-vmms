import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Database } from '../../src/db.js';
import { approveVehicleBillingPolicy,proposeVehicleBillingSource,approveVehicleBillingSource,
 checkVehicleInvoice,issueVehicleInvoice,allocateVehicleInvoicePayment,issueVehicleReceipt } from '../../src/vehicle-billing-commands.js';
import { proposeVehicleDocument,decideVehicleDocument } from '../../src/vehicle-financial-documents.js';
import { recordVerifiedExternalPayment } from '../../src/external-payment.js';

/** Disposable browser fixture only. Never imported by production code. */
export async function seedBillingExamples(admin:Pool,runtime:Database,org:string,site:string,users:{id:string;username:string}[]) {
 const actor=(name:string)=>{const user=users.find(u=>u.username===name);assert(user,name);return user.id;};
 const finance=actor('browser-role-finance-billing'),billing=actor('browser-role-billing'),
  approver=actor('browser-role-finance-approver'),checker=actor('browser-supervisor');
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 const grants: [string,string][]=[
  [approver,'finance.policy.approve'],[billing,'finance.source.propose'],[approver,'finance.source.approve'],
  [checker,'invoice.check'],[approver,'invoice.issue'],[finance,'payment.verify'],[finance,'payment.allocate'],
  [finance,'receipt.issue'],[finance,'finance.invoice.read'],[finance,'finance.report.read'],
  [approver,'finance.invoice.read'],[approver,'finance.report.read'],
  [finance,'finance.document.read'],[finance,'finance.document.prepare'],
  [approver,'finance.document.read'],[approver,'finance.document.approve'],[approver,'finance.contact.verify'],
 ];
 for(const [person,cap] of grants) await admin.query(`INSERT INTO public.staff_authority_grants
  (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from,valid_until)
  VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic browser fixture only',now()-interval '1 minute',now()+interval '8 hours')`,
  [randomUUID(),org,site,person,cap,approver]);
 const policyId=randomUUID();
 await approveVehicleBillingPolicy(runtime,scope(approver),randomUUID(),{
  policyId,currency:'GHS',legalEntityReference:'Synthetic test entity',taxRuleReference:'Synthetic test reference',
  invoiceNumberRuleReference:'Synthetic invoice numbering',receiptNumberRuleReference:'Synthetic receipt numbering',
  paymentTermsReference:'Synthetic terms',invoicePrefix:'TEST-INV-',receiptPrefix:'TEST-RCT-',
  invoiceFirstNumber:1,receiptFirstNumber:1,effectiveFrom:'2020-01-01T00:00:00Z',effectiveUntil:null,
  approvalReference:'Synthetic fixture only',
 });
 await admin.query(`INSERT INTO public.finance_payment_source_policies
  (id,organisation_id,site_id,source_reference,method_category,effective_from,approved_by,approval_grant_id)
  SELECT $1,$2,$3,'Synthetic bank source','bank-transfer',now()-interval '1 day',$4,id
  FROM public.staff_authority_grants WHERE organisation_id=$2 AND site_id=$3 AND staff_user_id=$4
  AND capability='finance.policy.approve' LIMIT 1`,[randomUUID(),org,site,approver]);
 const profile=await proposeVehicleDocument(runtime,scope(finance),randomUUID(),{kind:'profile',reason:'Synthetic profile',
  content:{legalName:'Synthetic Raymond Gray test entity',legalAddress:'Synthetic test address',
   registrationReference:'TEST ONLY',currency:'GHS',precision:2,taxPolicyReference:'Synthetic tax reference',
   terms:'Synthetic terms',senderReference:null}});
 await decideVehicleDocument(runtime,scope(approver),randomUUID(),profile.id,{approved:true,reason:'Synthetic independent review'});
 const records:{order:string;invoice:string}[]=[];
 for(let index=0;index<2;index++) {
  const customer=randomUUID(),vehicle=randomUUID(),visit=randomUUID(),order=randomUUID(),payer=randomUUID();
  await admin.query('INSERT INTO public.customers(id,organisation_id,name,phone,email) VALUES($1,$2,$3,$4,$5)',
   [customer,org,'Synthetic Finance Client '+(index+1),'+233200000000','finance@example.invalid']);
  await admin.query(`INSERT INTO public.vehicles(id,organisation_id,customer_id,vin,registration,make,model)
   VALUES($1,$2,$3,$4,$5,'Synthetic','Finance test')`,
   [vehicle,org,customer,'WVWZZZ1JZXW77890'+index,'FIN-TEST-'+index]);
  await admin.query("INSERT INTO public.parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'person',$3)",
   [payer,org,'Synthetic Finance Payer '+(index+1)]);
  await admin.query('INSERT INTO public.visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[visit,org,site,vehicle]);
  await admin.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order')",[order,org,site]);
  await admin.query(`INSERT INTO public.work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,
   reference,odometer_km,client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking,service_kind)
   VALUES($1,$2,$3,$4,$5,$6,$7,100,$8,'FINTEST',1,'ICE','unknown','routine-maintenance')`,
   [order,org,site,visit,customer,vehicle,'SYN-FIN-'+order.slice(0,8),payer]);
  const evidence=randomUUID(),payerEvidence=randomUUID();
  for(const [e,hash] of [[evidence,'a'],[payerEvidence,'b']]) await admin.query(`INSERT INTO public.evidence_records
   (id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id)
   VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,$6,$7)`,[e,org,site,hash!.repeat(64),billing,e===evidence?'work-order':'vehicle-owner-approval',order]);
  const proposalId=randomUUID(),sourceId=randomUUID(),invoiceId=randomUUID(),issuedRevisionId=randomUUID();
  records.push({order,invoice:issuedRevisionId});
  const amount=index===0?'30000':'75000';
  await proposeVehicleBillingSource(runtime,scope(billing),randomUUID(),{proposalId,workOrderId:order,
   kind:'approved-labour',sourceRecordId:randomUUID(),currency:'GHS',amountMinor:amount,
   evidenceId:evidence,payerApprovalEvidenceId:payerEvidence,reason:'Synthetic labour'});
  await approveVehicleBillingSource(runtime,scope(approver),randomUUID(),{proposalId,approvedSourceId:sourceId,approvalReference:'Synthetic review'});
  await checkVehicleInvoice(runtime,scope(checker),randomUUID(),{invoiceId,checkedRevisionId:randomUUID(),
   workOrderId:order,payerPartyId:payer,policyId,sourceIds:[sourceId],reason:'Synthetic check'});
  await issueVehicleInvoice(runtime,scope(approver),randomUUID(),{invoiceId,issuedRevisionId,expectedRevision:1,reason:'Synthetic issue'});
  const contact=await proposeVehicleDocument(runtime,scope(finance),randomUUID(),{kind:'contact',reason:'Synthetic contact',
   content:{payerId:payer,billingName:'Synthetic Finance Payer '+(index+1),billingAddress:'Synthetic test address',
    email:'finance@example.invalid',verificationEvidenceId:payerEvidence,consentReference:'Synthetic consent',validUntil:'2099-01-01'}});
  await decideVehicleDocument(runtime,scope(approver),randomUUID(),contact.id,{approved:true,reason:'Synthetic contact review'});
  const invoiceDoc=await proposeVehicleDocument(runtime,scope(finance),randomUUID(),{kind:'document',reason:'Synthetic invoice PDF',
   content:{sourceKind:'invoice',sourceId:issuedRevisionId,profileId:profile.id,contactId:contact.id,
    lines:[{sourceId,description:'Synthetic approved labour'}],netMinor:amount,taxes:[]}});
  await decideVehicleDocument(runtime,scope(approver),randomUUID(),invoiceDoc.id,{approved:true,reason:'Synthetic invoice document review'});
  if(index===0) {
   const paymentId=randomUUID(),allocationId=randomUUID();
   await recordVerifiedExternalPayment(runtime,scope(finance),randomUUID(),{paymentId,payerPartyId:payer,
    amountMinor:amount,currency:'GHS',paidAt:new Date().toISOString(),methodCategory:'bank-transfer',
    externalReference:'SYNTHETIC-'+paymentId,evidenceId:evidence});
   await allocateVehicleInvoicePayment(runtime,scope(finance),randomUUID(),{invoiceId,issuedRevisionId,paymentId,
    allocationId,expectedVersion:2,amountMinor:amount,reason:'Synthetic allocation'});
   const receipt=await issueVehicleReceipt(runtime,scope(finance),randomUUID(),{invoiceId,issuedRevisionId,allocationId,
    receiptId:randomUUID(),expectedVersion:3,reason:'Synthetic receipt'});
   const receiptDoc=await proposeVehicleDocument(runtime,scope(finance),randomUUID(),{kind:'document',reason:'Synthetic receipt PDF',
    content:{sourceKind:'receipt',sourceId:receipt.receiptId,profileId:profile.id,contactId:contact.id,lines:[],netMinor:amount,taxes:[]}});
   await decideVehicleDocument(runtime,scope(approver),randomUUID(),receiptDoc.id,{approved:true,reason:'Synthetic receipt document review'});
  }
 }
 return records;
}
