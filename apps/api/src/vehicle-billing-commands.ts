import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { lockAdvisoryRoots, lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { type Database, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';
import { lockVehicleFinancePeriod,requireOpenVehicleFinancePeriod } from './vehicle-refunds.js';
import { calculateServicePriceSnapshot } from './service-pricing.js';

const money=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const text=z.string().trim().min(1).max(500);
const policyInput=z.object({
 policyId:uuid,currency:z.string().regex(/^[A-Z]{3}$/),
 legalEntityReference:text,taxRuleReference:text,invoiceNumberRuleReference:text,
 invoicePrefix:z.string().regex(/^[A-Z0-9-]{1,40}$/),receiptPrefix:z.string().regex(/^[A-Z0-9-]{1,40}$/),
 invoiceFirstNumber:z.number().int().positive(),receiptFirstNumber:z.number().int().positive(),
 receiptNumberRuleReference:text,paymentTermsReference:text,
 effectiveFrom:z.iso.datetime({offset:true}),effectiveUntil:z.iso.datetime({offset:true}).nullable(),
 approvalReference:text,
}).strict();
const sourceInput=z.object({
 proposalId:uuid,workOrderId:uuid,
 kind:z.enum(['authorised-attendance','approved-labour','issued-part','authorised-diagnostic','approved-external']),
 sourceRecordId:uuid,currency:z.string().regex(/^[A-Z]{3}$/),amountMinor:money,
 evidenceId:uuid,payerApprovalEvidenceId:uuid,reason:z.string().trim().min(1).max(1000),
}).strict().refine(value=>value.evidenceId.toLowerCase()!==value.payerApprovalEvidenceId.toLowerCase(),
 {message:'Customer approval needs its own accepted evidence record.'});
const approvalInput=z.object({proposalId:uuid,approvedSourceId:uuid,approvalReference:text}).strict();
const resultSchema=z.object({id:uuid,state:z.enum(['approved-policy','proposed-source','approved-source'])}).strict();

async function grant(client:PoolClient,_scope:Scope,capability:string) {
 const result=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
 if(!result.rows[0]?.snapshot) throw new ApiError(403,'FINANCE_GRANT_REQUIRED',`Current ${capability} authority is required.`);
 return uuid.parse(result.rows[0].snapshot.id);
}
function roots(scope:Scope,id:string) {return [`vehicle-billing:${scope.organisationId}:${scope.siteId}:${id}`];}
async function requireEvidence(client:PoolClient,scope:Scope,id:string,workOrderId:string) {
 const result=await client.query(`SELECT id FROM public.evidence_records WHERE organisation_id=$1
  AND site_id=$2 AND id=$3 AND target_id=$4 AND scan_state='accepted'
  AND purpose_kind IN ('work-order','vehicle-owner-approval','diagnostic')`,[scope.organisationId,scope.siteId,id,workOrderId]);
 if(!result.rowCount) throw new ApiError(409,'ACCEPTED_EVIDENCE_REQUIRED','Accepted evidence for this work order is required.');
}
// An issued-part source is the immutable stock issue movement, never a
// catalogue item, reservation, request or an issue from another work order.
async function requireIssuedParts(client:PoolClient,scope:Scope,workOrderId:string,
 lines:{kind:string;sourceId:string}[]) {
 const ids=[...new Set(lines.filter(line=>line.kind==='issued-part').map(line=>line.sourceId))];
 if(!ids.length) return;
 const result=await client.query(`SELECT id,receipt_id,reservation_id FROM public.parts_stock_movements
  WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=ANY($4::uuid[]) AND kind='issue'`,
  [scope.organisationId,scope.siteId,workOrderId,ids]);
 if(result.rowCount!==ids.length) throw new ApiError(409,'ISSUED_PART_REQUIRED',
  'Select a stock issue recorded against this work order at this site.');
 // Stock movements use the same receipt lock. Acquire all locks in a stable
 // order so a concurrent return cannot invalidate the check before commit.
 await lockAdvisoryRoots(client,result.rows.map(row=>`parts-inventory:${scope.organisationId}:${row.receipt_id}`));
 for(const row of result.rows) {
  const balance=await client.query(`SELECT coalesce(sum(CASE WHEN kind='issue' THEN quantity
    WHEN kind='return' THEN -quantity ELSE 0 END),0)>0 AS outstanding
   FROM public.parts_stock_movements WHERE organisation_id=$1 AND site_id=$2
    AND receipt_id=$3 AND reservation_id=$4 AND kind IN ('issue','return')`,
   [scope.organisationId,scope.siteId,row.receipt_id,row.reservation_id]);
  if(!balance.rows[0]?.outstanding) throw new ApiError(409,'PARTS_RETURNED',
   'The issued stock for this reservation has been fully returned. Review the charge.');
 }
}
async function requireIssuedPart(client:PoolClient,scope:Scope,workOrderId:string,kind:string,sourceId:string) {
 await requireIssuedParts(client,scope,workOrderId,[{kind,sourceId}]);
}
export async function approveVehicleBillingPolicy(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=policyInput.parse(raw);
 let grantId:string;
 return runStaffCommand(pool,{scope,commandId,operation:'finance.policy.approved',
  targetAggregateId:input.policyId,payload:input,responseSchema:resultSchema,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,roots(scope,input.policyId)),
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'finance.policy.approve');},
  apply:async client=>{
   if(input.effectiveUntil && Date.parse(input.effectiveUntil)<=Date.parse(input.effectiveFrom))
    throw new ApiError(409,'INVALID_POLICY_PERIOD','The policy end must follow its start.');
   await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
      VALUES($1,$2,$3,'vehicle-billing-policy')`,[input.policyId,scope.organisationId,scope.siteId]);
   await client.query(`INSERT INTO public.vehicle_billing_policies
      (id,organisation_id,site_id,currency_code,legal_entity_reference,tax_rule_reference,
       invoice_prefix,receipt_prefix,invoice_first_number,receipt_first_number,
       invoice_number_rule_reference,receipt_number_rule_reference,payment_terms_reference,
       effective_from,effective_until,approved_by,approval_grant_id,approval_reference,command_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [input.policyId,scope.organisationId,scope.siteId,input.currency,input.legalEntityReference,
     input.taxRuleReference,input.invoicePrefix,input.receiptPrefix,input.invoiceFirstNumber,input.receiptFirstNumber,
     input.invoiceNumberRuleReference,input.receiptNumberRuleReference,input.paymentTermsReference,input.effectiveFrom,input.effectiveUntil,scope.actorId,grantId!,
     input.approvalReference,commandId]);
   for(const [kind,first] of [['invoice',input.invoiceFirstNumber],['receipt',input.receiptFirstNumber]] as const) {
    await client.query(`INSERT INTO public.vehicle_billing_number_sequences
      (organisation_id,site_id,kind,next_number) VALUES($1,$2,$3,$4)
      ON CONFLICT (organisation_id,site_id,kind) DO NOTHING`,
      [scope.organisationId,scope.siteId,kind,first]);
   }
   return {aggregateId:input.policyId,aggregateType:'vehicle-billing-policy',version:1,
    previous:{},next:{currency:input.currency,effectiveFrom:input.effectiveFrom},reason:input.approvalReference};
  },
  project:async()=>({id:input.policyId,state:'approved-policy' as const}),
 });
}
export async function proposeVehicleBillingSource(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=sourceInput.parse(raw);
 let grantId:string;
 return runStaffCommand(pool,{scope,commandId,operation:'finance.source.proposed',
  targetAggregateId:input.proposalId,payload:input,responseSchema:resultSchema,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,roots(scope,input.proposalId)),
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'finance.source.propose');},
  apply:async client=>{
   const work=await client.query(`SELECT id FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
    [scope.organisationId,scope.siteId,input.workOrderId]);
   if(!work.rowCount) throw new ApiError(404,'WORK_ORDER_NOT_FOUND','The work order is not available.');
   await requireIssuedPart(client,scope,input.workOrderId,input.kind,input.sourceRecordId);
   const catchment=await client.query(`SELECT x.snapshot,c.work_order_id,c.payer_party_id,c.state,a.evidence_id
    FROM catchment_actuals x JOIN service_catchment_cases c ON c.organisation_id=x.organisation_id AND c.site_id=x.site_id AND c.id=x.case_id
    LEFT JOIN catchment_actual_approvals a ON a.organisation_id=x.organisation_id AND a.site_id=x.site_id AND a.actual_id=x.id
    WHERE x.organisation_id=$1 AND x.site_id=$2 AND x.id=$3`,[scope.organisationId,scope.siteId,input.sourceRecordId]);
   if(catchment.rowCount){
    const row=catchment.rows[0];
    if(input.kind!=='approved-external'||row.state!=='completed'||!row.evidence_id||row.work_order_id!==input.workOrderId||
      row.snapshot.price.currency!==input.currency||row.snapshot.price.totalMinor!==input.amountMinor||
      row.evidence_id!==input.payerApprovalEvidenceId)
     throw new ApiError(409,'CATCHMENT_SOURCE_MISMATCH','Use the completed approved recovery actuals and payer evidence.');
   }
   await requireEvidence(client,scope,input.evidenceId,input.workOrderId);
   await requireEvidence(client,scope,input.payerApprovalEvidenceId,input.workOrderId);
   await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
     VALUES($1,$2,$3,'vehicle-billing-source-proposal')`,[input.proposalId,scope.organisationId,scope.siteId]);
   await client.query(`INSERT INTO public.vehicle_billing_source_proposals
    (id,organisation_id,site_id,work_order_id,source_kind,source_record_id,currency_code,
     amount_minor,evidence_id,payer_approval_evidence_id,proposed_by,proposal_grant_id,reason,command_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [input.proposalId,scope.organisationId,scope.siteId,input.workOrderId,input.kind,input.sourceRecordId,
     input.currency,input.amountMinor,input.evidenceId,input.payerApprovalEvidenceId,scope.actorId,grantId!,input.reason,commandId]);
   return {aggregateId:input.proposalId,aggregateType:'vehicle-billing-source-proposal',version:1,
    previous:{},next:{state:'proposed',kind:input.kind},reason:input.reason};
  },
  project:async()=>({id:input.proposalId,state:'proposed-source' as const}),
 });
}
// An attendance proposal uses the approved tariff and the recorded payer response.
// The two evidence records and independent Finance approval remain mandatory.
const tariffSourceInput=z.object({
 proposalId:uuid,workOrderId:uuid,scopeRevisionId:uuid,rateVersionId:uuid,
 evidenceId:uuid,payerApprovalEvidenceId:uuid,reason:z.string().trim().min(1).max(1000),
}).strict().refine(v=>v.evidenceId.toLowerCase()!==v.payerApprovalEvidenceId.toLowerCase(),
 {message:'Customer approval needs its own accepted evidence record.'});

export async function proposeVehicleTariffAttendance(db:Database,s:Scope,key:string,raw:unknown) {
 const i=tariffSourceInput.parse(raw);
 let grantId:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'finance.tariff-attendance.proposed',
  targetAggregateId:i.proposalId,payload:i,responseSchema:resultSchema,
  lockSerializationRoots:async c=>{
   await lockAdvisoryRoots(c,roots(s,i.proposalId));
   await lockWorkOrderRoot(c,s,i.workOrderId);
  },
  authorize:async(c,m)=>{
   if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(c,s,'finance.source.propose');
   const rateGrant=await c.query('SELECT public.lock_vehicle_rate_grant($1) AS g',['finance.rate-card.read']);
   if(!rateGrant.rows[0]?.g)throw new ApiError(403,'RATE_GRANT_REQUIRED','Current rate-read authority is required.');
  },
  apply:async c=>{
   const response=await c.query(`SELECT r.id,r.created_at,r.scope_digest,p.estimate_minor_units::text,p.estimate_currency FROM public.work_order_scope_payer_responses r
    JOIN public.work_order_scope_revisions p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id
      AND p.work_order_id=r.work_order_id AND p.id=r.scope_revision_id AND p.scope_digest=r.scope_digest
    JOIN public.work_orders w ON w.organisation_id=r.organisation_id AND w.site_id=r.site_id AND w.id=r.work_order_id
    WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.work_order_id=$3 AND r.scope_revision_id=$4
      AND r.decision='approved' AND r.payer_party_id=w.client_party_id
      AND r.scope_revision_id=(SELECT p.id FROM public.work_order_scope_revisions p
       WHERE p.organisation_id=r.organisation_id AND p.site_id=r.site_id AND p.work_order_id=r.work_order_id
       ORDER BY p.revision DESC LIMIT 1)`,[s.organisationId,s.siteId,i.workOrderId,i.scopeRevisionId]);
   if(!response.rowCount)throw new ApiError(409,'PAYER_SCOPE_REQUIRED','The current scope needs an approved paying-client response.');
   const rate=await c.query(`SELECT id,service_code,currency_code,effective_from,effective_until,
     attendance_minor::text, included_minutes,additional_hour_minor::text,diagnostic_minor::text
    FROM public.service_rate_card_versions WHERE organisation_id=$1 AND site_id=$2 AND id=$3
      AND state='approved' AND approved_at<=$4 AND effective_from<=$4 AND (effective_until IS NULL OR effective_until>$4)`,
     [s.organisationId,s.siteId,i.rateVersionId,response.rows[0].created_at]);
   if(!rate.rowCount)throw new ApiError(409,'EFFECTIVE_RATE_REQUIRED','An approved tariff effective when the payer response was recorded is required.');
   const r=rate.rows[0];
   const matching=await c.query(`SELECT count(*)::int AS count FROM public.service_rate_card_versions
    WHERE organisation_id=$1 AND site_id=$2 AND service_code=$3 AND currency_code=$4 AND state='approved'
      AND approved_at<=$5 AND effective_from<=$5 AND (effective_until IS NULL OR effective_until>$5)`,
    [s.organisationId,s.siteId,r.service_code,r.currency_code,response.rows[0].created_at]);
   if(matching.rows[0]?.count!==1)throw new ApiError(409,'AMBIGUOUS_RATE','Exactly one approved effective tariff is required.');
   const snapshot=calculateServicePriceSnapshot({rate:{versionId:r.id,service:r.service_code,currency:r.currency_code,
    state:'approved',effectiveFrom:r.effective_from.toISOString(),effectiveUntil:r.effective_until?.toISOString()??null,
    attendanceMinor:r.attendance_minor,includedMinutes:r.included_minutes,hourlyMinor:r.additional_hour_minor,
    diagnosticMinor:r.diagnostic_minor},authorisedAt:response.rows[0].created_at.toISOString(),
    actualMinutes:0,authorisedAdditionalMinutes:0,diagnosticAuthorised:false,diagnosticRequested:false});
   if(response.rows[0].estimate_currency!==snapshot.price.currency||response.rows[0].estimate_minor_units!==snapshot.price.totalMinor)
    throw new ApiError(409,'PAYER_AMOUNT_MISMATCH','The recorded payer-approved estimate must match the attendance tariff.');
   if(!money.safeParse(snapshot.price.totalMinor).success)throw new ApiError(409,'AMOUNT_LIMIT','The tariff exceeds the supported amount.');
   await requireEvidence(c,s,i.evidenceId,i.workOrderId);
   await requireEvidence(c,s,i.payerApprovalEvidenceId,i.workOrderId);
   await c.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-billing-source-proposal')",
    [i.proposalId,s.organisationId,s.siteId]);
   await c.query(`INSERT INTO public.vehicle_billing_source_proposals
    (id,organisation_id,site_id,work_order_id,source_kind,source_record_id,currency_code,amount_minor,
     evidence_id,payer_approval_evidence_id,proposed_by,proposal_grant_id,reason,command_id)
    VALUES($1,$2,$3,$4,'authorised-attendance',$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [i.proposalId,s.organisationId,s.siteId,i.workOrderId,i.scopeRevisionId,snapshot.price.currency,
     snapshot.price.totalMinor,i.evidenceId,i.payerApprovalEvidenceId,s.actorId,grantId!,i.reason,key]);
   return {aggregateId:i.proposalId,aggregateType:'vehicle-billing-source-proposal',version:1,previous:{},
    next:{state:'proposed',kind:'authorised-attendance',scopeRevisionId:i.scopeRevisionId,
     payerResponseId:response.rows[0].id,scopeDigest:response.rows[0].scope_digest,tariffSnapshot:snapshot},reason:i.reason};
  },project:async()=>({id:i.proposalId,state:'proposed-source' as const})});
}

export async function approveVehicleBillingSource(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=approvalInput.parse(raw);
 let grantId:string;
 return runStaffCommand(pool,{scope,commandId,operation:'finance.source.approved',
  targetAggregateId:input.proposalId,payload:input,responseSchema:resultSchema,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,roots(scope,input.proposalId)),
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'finance.source.approve');},
  apply:async client=>{
   const found=await client.query(`SELECT * FROM public.vehicle_billing_source_proposals
     WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
     [scope.organisationId,scope.siteId,input.proposalId]);
   const row=found.rows[0];
   if(!row) throw new ApiError(404,'PROPOSAL_NOT_FOUND','The source proposal is not available.');
   const tariff=await client.query(`SELECT new_state FROM public.domain_events WHERE organisation_id=$1 AND site_id=$2
     AND aggregate_id=$3 AND aggregate_type='vehicle-billing-source-proposal'
     AND event_type='finance.tariff-attendance.proposed' AND aggregate_version=1`,
     [scope.organisationId,scope.siteId,input.proposalId]);
   if(tariff.rowCount) {
    await lockWorkOrderRoot(client,scope,row.work_order_id);
    const snapshot=tariff.rows[0].new_state;
    const current=await client.query(`SELECT id FROM public.work_order_scope_revisions
      WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 ORDER BY revision DESC LIMIT 1`,
      [scope.organisationId,scope.siteId,row.work_order_id]);
    if(current.rows[0]?.id!==snapshot.scopeRevisionId)
     throw new ApiError(409,'SCOPE_SUPERSEDED','The payer scope changed. Prepare a new tariff proposal.');
   }
   if(row.proposed_by===scope.actorId) throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A different authorised person must approve this charge.');
   if(row.evidence_id===row.payer_approval_evidence_id)
    throw new ApiError(409,'DISTINCT_EVIDENCE_REQUIRED','Customer approval needs its own accepted evidence record.');
   await requireIssuedPart(client,scope,row.work_order_id,row.source_kind,row.source_record_id);
   await requireEvidence(client,scope,row.evidence_id,row.work_order_id);
   await requireEvidence(client,scope,row.payer_approval_evidence_id,row.work_order_id);
   const prior=await client.query(`SELECT id FROM public.vehicle_billing_approved_sources
     WHERE organisation_id=$1 AND site_id=$2 AND source_kind=$3 AND source_record_id=$4`,
     [scope.organisationId,scope.siteId,row.source_kind,row.source_record_id]);
   if(prior.rowCount) throw new ApiError(409,'SOURCE_ALREADY_APPROVED','This source already has an approved charge.');
   await client.query(`INSERT INTO public.vehicle_billing_approved_sources
    (id,organisation_id,site_id,work_order_id,source_kind,source_record_id,currency_code,
     amount_minor,source_evidence_id,payer_approval_evidence_id,approved_by,approval_grant_id,approval_reference,command_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [input.approvedSourceId,scope.organisationId,scope.siteId,row.work_order_id,row.source_kind,
     row.source_record_id,row.currency_code,row.amount_minor,row.evidence_id,row.payer_approval_evidence_id,scope.actorId,grantId!,
     input.approvalReference,commandId]);
   return {aggregateId:input.proposalId,aggregateType:'vehicle-billing-source-proposal',version:2,
    previous:{state:'proposed'},next:{state:'approved',sourceId:input.approvedSourceId},reason:input.approvalReference};
  },
  project:async()=>({id:input.approvedSourceId,state:'approved-source' as const}),
 });
}
const checkInput=z.object({invoiceId:uuid,checkedRevisionId:uuid,workOrderId:uuid,
 payerPartyId:uuid,policyId:uuid,sourceIds:z.array(uuid).min(1).max(100),
 reason:z.string().trim().min(1).max(1000)}).strict();
const issueInput=z.object({invoiceId:uuid,issuedRevisionId:uuid,expectedRevision:z.literal(1),
 reason:z.string().trim().min(1).max(1000)}).strict();
const invoiceResult=z.object({invoiceId:uuid,revisionId:uuid,revision:z.number().int().positive(),
 state:z.enum(['checked','issued']),totalMinor:z.string(),currency:z.string(),number:z.string().nullable()}).strict();
export async function checkVehicleInvoice(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=checkInput.parse(raw);let grantId:string;
 return runStaffCommand(pool,{scope,commandId,operation:'invoice.checked',targetAggregateId:input.invoiceId,
  payload:input,responseSchema:invoiceResult,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,roots(scope,input.invoiceId)),
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'invoice.check');},
  apply:async client=>{
   const work=await client.query(`SELECT client_party_id FROM public.work_orders
     WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.workOrderId]);
   if(!work.rowCount)throw new ApiError(409,'WORK_ORDER_NOT_FOUND','Work order unavailable.');
   const policy=await client.query(`SELECT * FROM public.vehicle_billing_policies
     WHERE organisation_id=$1 AND site_id=$2 AND id=$3
       AND effective_from<=clock_timestamp() AND (effective_until IS NULL OR effective_until>clock_timestamp())`,
     [scope.organisationId,scope.siteId,input.policyId]);
   if(!policy.rowCount) throw new ApiError(409,'FINANCE_POLICY_REQUIRED','Effective Finance policy is required.');
   const source=await client.query(`SELECT id,source_kind,source_record_id,amount_minor,currency_code
     FROM public.vehicle_billing_approved_sources
     WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=ANY($4::uuid[])
     ORDER BY id`,[scope.organisationId,scope.siteId,input.workOrderId,input.sourceIds]);
   if(source.rowCount!==new Set(input.sourceIds).size||source.rowCount!==input.sourceIds.length)
    throw new ApiError(409,'CHARGE_SOURCE_MISSING','Every charge must have a distinct approved source.');
   const recovery=await client.query(`SELECT x.id,c.payer_party_id,c.state FROM catchment_actuals x
     JOIN service_catchment_cases c ON c.organisation_id=x.organisation_id AND c.site_id=x.site_id AND c.id=x.case_id
     WHERE x.organisation_id=$1 AND x.site_id=$2 AND x.id=ANY($3::uuid[])`,
     [scope.organisationId,scope.siteId,source.rows.map(r=>r.source_record_id)]);
   const matched=new Map(recovery.rows.map(r=>[r.id,r]));
   if(recovery.rows.some(r=>r.payer_party_id!==input.payerPartyId||r.state!=='completed')||
      (work.rows[0].client_party_id!==input.payerPartyId&&source.rows.some(r=>!matched.has(r.source_record_id))))
    throw new ApiError(409,'PAYER_UNCONFIRMED','The payer must match the approved charge sources.');
   let total=0n;
   await requireIssuedParts(client,scope,input.workOrderId,source.rows.map(row=>({kind:row.source_kind,sourceId:row.source_record_id})));
   for(const row of source.rows){
    if(row.currency_code!==policy.rows[0].currency_code)
     throw new ApiError(409,'CURRENCY_MISMATCH','Source currency differs from Finance policy.');
    total+=BigInt(row.amount_minor);}
   if(total>9223372036854775807n) throw new ApiError(409,'AMOUNT_LIMIT','Invoice total is outside the database range.');
   await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
     VALUES($1,$2,$3,'vehicle-invoice')`,[input.invoiceId,scope.organisationId,scope.siteId]);
   const snapshot=JSON.stringify(source.rows);
   await client.query(`INSERT INTO public.vehicle_invoice_revisions
    (id,organisation_id,site_id,work_order_id,invoice_id,revision,state,payer_party_id,
     currency_code,total_minor,source_snapshot,configuration_revision_id,checker_id,checker_grant_id,checker_command_id)
    VALUES($1,$2,$3,$4,$5,1,'checked',$6,$7,$8,$9,$10,$11,$12,$13)`,
    [input.checkedRevisionId,scope.organisationId,scope.siteId,input.workOrderId,input.invoiceId,input.payerPartyId,
     policy.rows[0].currency_code,total.toString(),snapshot,input.policyId,scope.actorId,grantId!,commandId]);
   for(const id of input.sourceIds) await client.query(`INSERT INTO public.vehicle_invoice_source_links
      (organisation_id,site_id,source_id,invoice_id) VALUES($1,$2,$3,$4)`,
      [scope.organisationId,scope.siteId,id,input.invoiceId]);
   return {aggregateId:input.invoiceId,aggregateType:'vehicle-invoice',version:1,
    previous:{},next:{state:'checked',totalMinor:total.toString()},reason:input.reason};
  },
  project:async client=>{
   const row=await client.query(`SELECT total_minor,currency_code FROM public.vehicle_invoice_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.checkedRevisionId]);
   return {invoiceId:input.invoiceId,revisionId:input.checkedRevisionId,revision:1,
    state:'checked' as const,totalMinor:String(row.rows[0].total_minor),currency:row.rows[0].currency_code,number:null};
  },
 });
}
export async function issueVehicleInvoice(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=issueInput.parse(raw);let grantId:string;
 return runStaffCommand(pool,{scope,commandId,operation:'invoice.issued',targetAggregateId:input.invoiceId,
  payload:input,responseSchema:invoiceResult,
  lockSerializationRoots:async client=>{await lockVehicleFinancePeriod(client,scope);await lockAdvisoryRoots(client,[...roots(scope,input.invoiceId),
   `vehicle-billing-number:${scope.organisationId}:${scope.siteId}:invoice`]);},
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'invoice.issue');},
  apply:async client=>{
   await requireOpenVehicleFinancePeriod(client,scope);
   const row=await client.query(`SELECT * FROM public.vehicle_invoice_revisions
     WHERE organisation_id=$1 AND site_id=$2 AND invoice_id=$3 AND revision=1 AND state='checked'`,
    [scope.organisationId,scope.siteId,input.invoiceId]);
   const checked=row.rows[0];
   if(!checked) throw new ApiError(409,'CHECKED_INVOICE_REQUIRED','An independently checked invoice is required.');
   await lockWorkOrderRoot(client,scope,checked.work_order_id);
   await requireIssuedParts(client,scope,checked.work_order_id,
    (checked.source_snapshot as {source_kind:string;source_record_id:string}[])
     .map(line=>({kind:line.source_kind,sourceId:line.source_record_id})));
   const work=await client.query('SELECT service_kind,version FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
     [scope.organisationId,scope.siteId,checked.work_order_id]);
   if(work.rows[0]?.service_kind==='repair-maintenance'){
    const inspection=await client.query(`SELECT h.outcome,h.work_order_version FROM public.vehicle_post_release_inspections h
      JOIN public.vehicle_technical_release_decisions r ON r.organisation_id=h.organisation_id AND r.site_id=h.site_id
       AND r.work_order_id=h.work_order_id AND r.id=h.release_id
      WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
      ORDER BY h.work_order_version DESC LIMIT 1`,[scope.organisationId,scope.siteId,checked.work_order_id]);
    if(inspection.rows[0]?.outcome!=='passed'||inspection.rows[0]?.work_order_version!==work.rows[0].version-1)
     throw new ApiError(409,'POST_RELEASE_INSPECTION_REQUIRED','A current passing post-release inspection is required before issuing this repair invoice.');
   }

   if(checked.checker_id===scope.actorId) throw new ApiError(403,'INDEPENDENT_ISSUER_REQUIRED','The checker cannot issue this invoice.');
   const prior=await client.query(`SELECT 1 FROM public.vehicle_invoice_revisions WHERE organisation_id=$1
     AND site_id=$2 AND invoice_id=$3 AND revision>1`,[scope.organisationId,scope.siteId,input.invoiceId]);
   if(prior.rowCount) throw new ApiError(409,'INVOICE_ALREADY_ISSUED','This invoice has already been issued.');
   const policy=await client.query(`SELECT invoice_prefix FROM public.vehicle_billing_policies WHERE id=$1
     AND organisation_id=$2 AND site_id=$3 AND effective_from<=clock_timestamp()
     AND (effective_until IS NULL OR effective_until>clock_timestamp())`,
     [checked.configuration_revision_id,scope.organisationId,scope.siteId]);
   if(!policy.rowCount) throw new ApiError(409,'FINANCE_POLICY_EXPIRED','Finance policy is no longer effective.');
   const number=await client.query(`UPDATE public.vehicle_billing_number_sequences SET next_number=next_number+1
     WHERE organisation_id=$1 AND site_id=$2 AND kind='invoice' RETURNING next_number-1 AS value`,
     [scope.organisationId,scope.siteId]);
   if(!number.rowCount) throw new ApiError(409,'NUMBER_RULE_UNCONFIGURED','Approved invoice numbering is required.');
   const numberText=`${policy.rows[0].invoice_prefix}${number.rows[0].value}`;
   const sha=createHash('sha256').update(JSON.stringify({
    number:numberText,invoiceId:input.invoiceId,payer:checked.payer_party_id,
    currency:checked.currency_code,total:String(checked.total_minor),sources:checked.source_snapshot,
   })).digest('hex');
   await client.query(`INSERT INTO public.vehicle_invoice_revisions
    (id,organisation_id,site_id,work_order_id,invoice_id,revision,state,payer_party_id,
     currency_code,total_minor,source_snapshot,configuration_revision_id,checker_id,checker_grant_id,
     checker_command_id,issuer_id,issuer_grant_id,issuer_command_id,number_text,content_sha256)
    VALUES($1,$2,$3,$4,$5,2,'issued',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [input.issuedRevisionId,scope.organisationId,scope.siteId,checked.work_order_id,input.invoiceId,
     checked.payer_party_id,checked.currency_code,checked.total_minor,JSON.stringify(checked.source_snapshot),
     checked.configuration_revision_id,checked.checker_id,checked.checker_grant_id,checked.checker_command_id,
     scope.actorId,grantId!,commandId,numberText,sha]);
   return {aggregateId:input.invoiceId,aggregateType:'vehicle-invoice',version:2,
    previous:{state:'checked'},next:{state:'issued',number:numberText},reason:input.reason};
  },
  project:async client=>{
   const row=await client.query(`SELECT total_minor,currency_code,number_text FROM public.vehicle_invoice_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.issuedRevisionId]);
   return {invoiceId:input.invoiceId,revisionId:input.issuedRevisionId,revision:2,
    state:'issued' as const,totalMinor:String(row.rows[0].total_minor),currency:row.rows[0].currency_code,
    number:row.rows[0].number_text};
  },
 });
}
const allocateInput=z.object({invoiceId:uuid,issuedRevisionId:uuid,paymentId:uuid,allocationId:uuid,
 expectedVersion:z.number().int().min(2),amountMinor:z.string().regex(/^[1-9][0-9]{0,17}$/),
 reason:z.string().trim().min(1).max(1000)}).strict();
const allocateResult=z.object({allocationId:uuid,invoiceId:uuid,paymentId:uuid,
 amountMinor:z.string(),currency:z.string(),version:z.number().int().positive()}).strict();
async function invoiceVersion(client:PoolClient,scope:Scope,invoiceId:string) {
 const result=await client.query(`SELECT max(aggregate_version)::int AS version FROM public.domain_events
  WHERE organisation_id=$1 AND site_id=$2 AND aggregate_id=$3 AND aggregate_type='vehicle-invoice'`,
  [scope.organisationId,scope.siteId,invoiceId]);
 return Number(result.rows[0]?.version ?? 0);
}
export async function allocateVehicleInvoicePayment(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=allocateInput.parse(raw);let grantId:string;let nextVersion=0;
 return runStaffCommand(pool,{scope,commandId,operation:'payment.allocated',targetAggregateId:input.invoiceId,
  payload:input,responseSchema:allocateResult,
  lockSerializationRoots:async client=>{await lockVehicleFinancePeriod(client,scope);await lockAdvisoryRoots(client,[...roots(scope,input.invoiceId),
   `vehicle-payment:${scope.organisationId}:${scope.siteId}:${input.paymentId}`]);},
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'payment.allocate');},
  apply:async client=>{
   await requireOpenVehicleFinancePeriod(client,scope);
   const current=await invoiceVersion(client,scope,input.invoiceId);
   if(current!==input.expectedVersion) throw new ApiError(409,'STALE_INVOICE','Invoice changed. Reload its balance.',current);
   const invoice=await client.query(`SELECT * FROM public.vehicle_invoice_revisions WHERE organisation_id=$1
    AND site_id=$2 AND invoice_id=$3 AND id=$4 AND state='issued'`,
    [scope.organisationId,scope.siteId,input.invoiceId,input.issuedRevisionId]);
   if(!invoice.rowCount) throw new ApiError(409,'ISSUED_INVOICE_REQUIRED','An issued invoice revision is required.');
   const row=invoice.rows[0];
   const payment=await client.query(`SELECT * FROM public.finance_verified_external_payments WHERE
    organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.paymentId]);
   if(!payment.rowCount) throw new ApiError(409,'VERIFIED_PAYMENT_REQUIRED','Externally verified payment is required.');
   const paid=payment.rows[0];
   if(paid.payer_party_id!==row.payer_party_id||paid.currency_code!==row.currency_code)
    throw new ApiError(409,'PAYMENT_PAYER_CURRENCY_MISMATCH','Payment payer and currency must match the invoice.');
   const sums=await client.query(`SELECT
    (SELECT coalesce(sum(amount_minor),0) FROM public.vehicle_payment_allocations
      WHERE organisation_id=$1 AND site_id=$2 AND payment_id=$3)
    + (SELECT coalesce(sum(amount_minor),0) FROM public.vehicle_refund_postings
      WHERE organisation_id=$1 AND site_id=$2 AND payment_id=$3 AND allocation_id IS NULL) AS payment_allocated,
    (SELECT coalesce(sum(amount_minor),0) FROM public.vehicle_payment_allocations
      WHERE organisation_id=$1 AND site_id=$2 AND invoice_revision_id=$4) AS invoice_allocated`,
    [scope.organisationId,scope.siteId,input.paymentId,input.issuedRevisionId]);
   const amount=BigInt(input.amountMinor);
   if(BigInt(sums.rows[0].payment_allocated)+amount>BigInt(paid.amount_minor)
      || BigInt(sums.rows[0].invoice_allocated)+amount>BigInt(row.total_minor))
    throw new ApiError(409,'ALLOCATION_EXCEEDS_BALANCE','Allocation exceeds verified payment or invoice balance.');
   await client.query(`INSERT INTO public.vehicle_payment_allocations
    (id,organisation_id,site_id,payment_id,invoice_revision_id,amount_minor,currency_code,
     allocated_by,allocation_grant_id,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [input.allocationId,scope.organisationId,scope.siteId,input.paymentId,input.issuedRevisionId,
     input.amountMinor,row.currency_code,scope.actorId,grantId!,commandId]);
   nextVersion=current+1;
   return {aggregateId:input.invoiceId,aggregateType:'vehicle-invoice',version:nextVersion,
    previous:{version:current},next:{allocationId:input.allocationId,amountMinor:input.amountMinor},reason:input.reason};
  },
  project:async client=>{
   const row=await client.query(`SELECT currency_code FROM public.vehicle_payment_allocations WHERE
    organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.allocationId]);
   return {allocationId:input.allocationId,invoiceId:input.invoiceId,paymentId:input.paymentId,
    amountMinor:input.amountMinor,currency:row.rows[0].currency_code,version:nextVersion};
  },
 });
}
const receiptInput=z.object({invoiceId:uuid,issuedRevisionId:uuid,allocationId:uuid,receiptId:uuid,
 expectedVersion:z.number().int().min(3),reason:z.string().trim().min(1).max(1000)}).strict();
const receiptResult=z.object({receiptId:uuid,invoiceId:uuid,allocationId:uuid,
 number:z.string(),amountMinor:z.string(),currency:z.string(),version:z.number().int().positive()}).strict();
export async function issueVehicleReceipt(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=receiptInput.parse(raw);let grantId:string;let nextVersion=0;
 return runStaffCommand(pool,{scope,commandId,operation:'receipt.issued',targetAggregateId:input.invoiceId,
  payload:input,responseSchema:receiptResult,
  lockSerializationRoots:async client=>{await lockVehicleFinancePeriod(client,scope);await lockAdvisoryRoots(client,[...roots(scope,input.invoiceId),
   `vehicle-billing-number:${scope.organisationId}:${scope.siteId}:receipt`]);},
  authorize:async(client,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
   grantId=await grant(client,scope,'receipt.issue');},
  apply:async client=>{
   await requireOpenVehicleFinancePeriod(client,scope);
   const current=await invoiceVersion(client,scope,input.invoiceId);
   if(current!==input.expectedVersion) throw new ApiError(409,'STALE_INVOICE','Invoice changed. Reload its balance.',current);
   const invoice=await client.query(`SELECT id,currency_code,configuration_revision_id FROM public.vehicle_invoice_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND invoice_id=$3 AND id=$4 AND state='issued'`,
    [scope.organisationId,scope.siteId,input.invoiceId,input.issuedRevisionId]);
   if(!invoice.rowCount) throw new ApiError(409,'ISSUED_INVOICE_REQUIRED','An issued invoice is required.');
   const alloc=await client.query(`SELECT amount_minor,currency_code FROM public.vehicle_payment_allocations
    WHERE organisation_id=$1 AND site_id=$2 AND invoice_revision_id=$3 AND id=$4`,
    [scope.organisationId,scope.siteId,input.issuedRevisionId,input.allocationId]);
   if(!alloc.rowCount||alloc.rows[0].currency_code!==invoice.rows[0].currency_code)
    throw new ApiError(409,'VERIFIED_ALLOCATION_REQUIRED','A matching verified allocation is required.');
   const existing=await client.query(`SELECT id FROM public.vehicle_receipts WHERE
    organisation_id=$1 AND site_id=$2 AND allocation_id=$3`,
    [scope.organisationId,scope.siteId,input.allocationId]);
   if(existing.rowCount) throw new ApiError(409,'RECEIPT_ALREADY_ISSUED','This allocation already has a receipt.');
   const number=await client.query(`UPDATE public.vehicle_billing_number_sequences SET next_number=next_number+1
    WHERE organisation_id=$1 AND site_id=$2 AND kind='receipt' RETURNING next_number-1 AS value`,
    [scope.organisationId,scope.siteId]);
   if(!number.rowCount) throw new ApiError(409,'NUMBER_RULE_UNCONFIGURED','Approved receipt numbering is required.');
   const policy=await client.query(`SELECT receipt_prefix FROM public.vehicle_billing_policies
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
    [scope.organisationId,scope.siteId,invoice.rows[0].configuration_revision_id]);
   if(!policy.rowCount) throw new ApiError(409,'RECEIPT_POLICY_REQUIRED','The approved receipt policy is unavailable.');
   const numberText=`${policy.rows[0].receipt_prefix}${number.rows[0].value}`;
   const sha=createHash('sha256').update(JSON.stringify({
    number:numberText,invoiceId:input.invoiceId,allocationId:input.allocationId,
    amount:String(alloc.rows[0].amount_minor),currency:alloc.rows[0].currency_code,
   })).digest('hex');
   await client.query(`INSERT INTO public.vehicle_receipts
    (id,organisation_id,site_id,invoice_revision_id,allocation_id,amount_minor,currency_code,
     receipt_number,content_sha256,issued_by,issue_grant_id,command_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [input.receiptId,scope.organisationId,scope.siteId,input.issuedRevisionId,input.allocationId,
     alloc.rows[0].amount_minor,alloc.rows[0].currency_code,numberText,sha,scope.actorId,grantId!,commandId]);
   nextVersion=current+1;
   return {aggregateId:input.invoiceId,aggregateType:'vehicle-invoice',version:nextVersion,
    previous:{version:current},next:{receiptId:input.receiptId,number:numberText},reason:input.reason};
  },
  project:async client=>{
   const row=await client.query(`SELECT receipt_number,amount_minor,currency_code FROM public.vehicle_receipts WHERE
    organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,input.receiptId]);
   return {receiptId:input.receiptId,invoiceId:input.invoiceId,allocationId:input.allocationId,
    number:row.rows[0].receipt_number,amountMinor:String(row.rows[0].amount_minor),
    currency:row.rows[0].currency_code,version:nextVersion};
  },
 });
}
