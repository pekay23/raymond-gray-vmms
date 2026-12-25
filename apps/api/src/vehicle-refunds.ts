import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid,scoped } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead,requireActiveReadMembership } from './sensitive-read-audit.js';
import { randomUUID } from 'node:crypto';

const ref=z.string().trim().min(1).max(500);
const reason=z.string().trim().min(1).max(1000);
const amount=z.string().regex(/^[1-9][0-9]{0,17}$/);
const date=z.iso.date();
const kind=z.enum(['full-reversal','partial-refund','overpayment','duplicate-payment','cancelled-service','dispute-correction']);
const policy=z.object({id:uuid,currency:z.string().regex(/^[A-Z]{3}$/),maxMinor:amount,
 allowedReasons:z.array(kind).min(1).max(6),taxReference:ref,recipientRuleReference:ref,
 effectiveFrom:date,effectiveUntil:date.nullable(),reason}).strict();
const approval=z.object({reference:ref}).strict();
const close=z.object({id:uuid,startsOn:date,endsOn:date,reason}).strict();
const proposal=z.object({id:uuid,policyId:uuid,paymentId:uuid,allocationId:uuid.nullable(),amountMinor:amount,
 currency:z.string().regex(/^[A-Z]{3}$/),reasonKind:kind,accountingDate:date,recipientPartyId:uuid,
 recipientEvidenceId:uuid,reason}).strict();
const approve=z.object({evidenceId:uuid,reason}).strict();
const credit=z.object({id:uuid,reference:ref,evidenceId:uuid}).strict();
const verify=z.object({id:uuid,externalReference:ref,evidenceId:uuid,originalRouteVerified:z.literal(true),creditNote:credit.nullable(),reason}).strict();
const result=z.object({id:uuid,state:z.enum(['policy-proposed','policy-approved','period-closed','proposed','approved','verified'])}).strict();
const params=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
const root=(s:Scope)=>`vehicle-refund-period:${s.organisationId}:${s.siteId}`;
export async function lockVehicleFinancePeriod(c:PoolClient,s:Scope) {
 await lockAdvisoryRoots(c,[root(s)]);
}
export async function requireOpenVehicleFinancePeriod(c:PoolClient,s:Scope,date=new Date().toISOString().slice(0,10)) {
 const closed=await c.query('SELECT 1 FROM vehicle_finance_closed_periods WHERE organisation_id=$1 AND site_id=$2 AND $3::date BETWEEN starts_on AND ends_on',
  [s.organisationId,s.siteId,date]);
 if(closed.rowCount) throw new ApiError(409,'PERIOD_CLOSED','The accounting period is closed.');
}
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_vehicle_refund_grant($1) AS g',[cap]);
 if(!r.rows[0]?.g) throw new ApiError(403,'REFUND_GRANT_REQUIRED','Current financial correction authority is required.');
 return uuid.parse(r.rows[0].g.id);
}
async function evidence(c:PoolClient,s:Scope,id:string) {
 const r=await c.query("SELECT 1 FROM public.evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",params(s,id));
 if(!r.rowCount) throw new ApiError(409,'ACCEPTED_EVIDENCE_REQUIRED','Accepted evidence is required.');
}
function authorize(_s:Scope,cap:string,save:(id:string)=>void=()=>{}) {
 return async(c:PoolClient,m:{canWrite:boolean})=>{
  if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
  save(await grant(c,cap));
 };
}
const locks=(s:Scope,id:string)=> (c:PoolClient)=>lockAdvisoryRoots(c,[root(s),`vehicle-refund:${s.organisationId}:${s.siteId}:${id}`]);
const mutation=(id:string,state:string,why:string,version=1)=>({aggregateId:id,aggregateType:'vehicle-refund-control',
 version,previous:{},next:{state},reason:why});
async function createRoot(c:PoolClient,s:Scope,id:string) {
 await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-refund-control')",
  [id,s.organisationId,s.siteId]);
}
export async function proposeRefundPolicy(db:Database,s:Scope,key:string,raw:unknown) {
 const i=policy.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'refund.policy.proposed',targetAggregateId:i.id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,i.id),authorize:authorize(s,'refund.policy.propose'),
 apply:async c=>{
  if(i.effectiveUntil&&i.effectiveUntil<=i.effectiveFrom) throw new ApiError(409,'INVALID_PERIOD','Invalid policy period.');
  await createRoot(c,s,i.id);
  await c.query(`INSERT INTO vehicle_refund_policy_proposals(id,organisation_id,site_id,currency_code,max_minor,allowed_reasons,
   tax_reference,recipient_rule_reference,effective_from,effective_until,proposed_by,command_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
   [i.id,s.organisationId,s.siteId,i.currency,i.maxMinor,i.allowedReasons,i.taxReference,i.recipientRuleReference,
    i.effectiveFrom,i.effectiveUntil,s.actorId,key]);
  return mutation(i.id,'policy-proposed',i.reason);
 },project:async()=>({id:i.id,state:'policy-proposed' as const})});
}
export async function approveRefundPolicy(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=approval.parse(raw);let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'refund.policy.approved',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,id),authorize:authorize(s,'refund.policy.approve',v=>g=v),
 apply:async c=>{
  const p=await c.query('SELECT proposed_by FROM vehicle_refund_policy_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',params(s,id));
  if(!p.rowCount) throw new ApiError(404,'POLICY_NOT_FOUND','Policy proposal unavailable.');
  if(p.rows[0].proposed_by===s.actorId) throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','Independent policy approval required.');
  const prior=await c.query('SELECT 1 FROM vehicle_refund_policy_approvals WHERE organisation_id=$1 AND site_id=$2 AND policy_id=$3',params(s,id));
  if(prior.rowCount) throw new ApiError(409,'ALREADY_APPROVED','Policy is already approved.');
  await c.query('INSERT INTO vehicle_refund_policy_approvals(organisation_id,site_id,policy_id,approved_by,grant_id,command_id,approval_reference) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [...params(s,id),s.actorId,g!,key,i.reference]);
  return mutation(id,'policy-approved',i.reference,2);
 },project:async()=>({id,state:'policy-approved' as const})});
}
export async function closeVehicleFinancePeriod(db:Database,s:Scope,key:string,raw:unknown) {
 const i=close.parse(raw);let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'finance.period.closed',targetAggregateId:i.id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,i.id),authorize:authorize(s,'finance.period.close',v=>g=v),
 apply:async c=>{
  if(i.endsOn<i.startsOn||i.endsOn>new Date().toISOString().slice(0,10)) throw new ApiError(409,'INVALID_PERIOD','Invalid closing period.');
  await createRoot(c,s,i.id);
  await c.query(`INSERT INTO vehicle_finance_closed_periods(id,organisation_id,site_id,starts_on,ends_on,closed_by,grant_id,command_id,reason)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[i.id,s.organisationId,s.siteId,i.startsOn,i.endsOn,s.actorId,g!,key,i.reason]);
  return mutation(i.id,'period-closed',i.reason);
 },project:async()=>({id:i.id,state:'period-closed' as const})});
}
type Proposal=z.infer<typeof proposal>;
async function validate(c:PoolClient,s:Scope,i:Proposal) {
 await lockAdvisoryRoots(c,[`vehicle-payment:${s.organisationId}:${s.siteId}:${i.paymentId}`]);
 const p=await c.query(`SELECT p.* FROM vehicle_refund_policy_proposals p JOIN vehicle_refund_policy_approvals a
  ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.policy_id=p.id
  WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.id=$3 AND p.effective_from<=$4::date AND (p.effective_until IS NULL OR p.effective_until>$4::date)`,
  [...params(s,i.policyId),i.accountingDate]);
 if(!p.rowCount||p.rows[0].currency_code!==i.currency||!p.rows[0].allowed_reasons.includes(i.reasonKind)||BigInt(i.amountMinor)>BigInt(p.rows[0].max_minor))
  throw new ApiError(409,'REFUND_POLICY_REQUIRED','An effective approved policy covering this refund is required.');
 if(i.accountingDate>new Date().toISOString().slice(0,10)) throw new ApiError(409,'FUTURE_ACCOUNTING_DATE','Future posting is unavailable.');
 const closed=await c.query('SELECT 1 FROM vehicle_finance_closed_periods WHERE organisation_id=$1 AND site_id=$2 AND $3::date BETWEEN starts_on AND ends_on',
  [s.organisationId,s.siteId,i.accountingDate]);
 if(closed.rowCount) throw new ApiError(409,'PERIOD_CLOSED','The accounting period is closed.');
 const pay=await c.query('SELECT * FROM finance_verified_external_payments WHERE organisation_id=$1 AND site_id=$2 AND id=$3',params(s,i.paymentId));
 if(!pay.rowCount||pay.rows[0].currency_code!==i.currency||pay.rows[0].payer_party_id!==i.recipientPartyId)
  throw new ApiError(409,'VERIFIED_PAYMENT_REQUIRED','A matching verified payment and original payer are required.');
 if(i.reasonKind==='full-reversal'&&BigInt(i.amountMinor)!==BigInt(pay.rows[0].amount_minor))
  throw new ApiError(409,'FULL_REVERSAL_AMOUNT_REQUIRED','A full reversal must match the original verified payment.');
 await evidence(c,s,i.recipientEvidenceId);
 const sums=await c.query(`SELECT
  (SELECT coalesce(sum(amount_minor),0) FROM vehicle_payment_allocations WHERE organisation_id=$1 AND site_id=$2 AND payment_id=$3) AS allocated,
  (SELECT coalesce(sum(amount_minor),0) FROM vehicle_refund_postings WHERE organisation_id=$1 AND site_id=$2 AND payment_id=$3 AND allocation_id IS NULL) AS unallocated_refunded,
  (SELECT coalesce(sum(amount_minor),0) FROM vehicle_refund_postings WHERE organisation_id=$1 AND site_id=$2 AND allocation_id=$4) AS allocation_refunded`,
  [...params(s,i.paymentId),i.allocationId]);
 const a=sums.rows[0];
 if(i.allocationId) {
  const allocation=await c.query('SELECT * FROM vehicle_payment_allocations WHERE organisation_id=$1 AND site_id=$2 AND id=$3',params(s,i.allocationId));
  if(!allocation.rowCount||allocation.rows[0].payment_id!==i.paymentId||
   BigInt(a.allocation_refunded)+BigInt(i.amountMinor)>BigInt(allocation.rows[0].amount_minor))
   throw new ApiError(409,'REFUND_EXCEEDS_BALANCE','Refund exceeds the matching allocation.');
 } else if(BigInt(a.allocated)+BigInt(a.unallocated_refunded)+BigInt(i.amountMinor)>BigInt(pay.rows[0].amount_minor))
  throw new ApiError(409,'REFUND_EXCEEDS_BALANCE','Refund exceeds the unallocated verified payment.');
 return p.rows[0];
}
export async function proposeVehicleRefund(db:Database,s:Scope,key:string,raw:unknown) {
 const i=proposal.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'refund.proposed',targetAggregateId:i.id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,i.id),authorize:authorize(s,'refund.propose'),
 apply:async c=>{
  await validate(c,s,i);
  await createRoot(c,s,i.id);
  await c.query(`INSERT INTO vehicle_refund_proposals(id,organisation_id,site_id,policy_id,payment_id,allocation_id,amount_minor,currency_code,
   reason_kind,accounting_date,recipient_party_id,recipient_evidence_id,reason,proposed_by,command_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
   [i.id,s.organisationId,s.siteId,i.policyId,i.paymentId,i.allocationId,i.amountMinor,i.currency,i.reasonKind,i.accountingDate,
    i.recipientPartyId,i.recipientEvidenceId,i.reason,s.actorId,key]);
  return mutation(i.id,'proposed',i.reason);
 },project:async()=>({id:i.id,state:'proposed' as const})});
}
async function load(c:PoolClient,s:Scope,id:string) {
 const r=await c.query('SELECT *,accounting_date::text AS date_text FROM vehicle_refund_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',params(s,id));
 if(!r.rowCount) throw new ApiError(404,'REFUND_NOT_FOUND','Refund proposal unavailable.');
 const p=r.rows[0];
 const input:Proposal={id:p.id,policyId:p.policy_id,paymentId:p.payment_id,allocationId:p.allocation_id,
 amountMinor:String(p.amount_minor),currency:p.currency_code,reasonKind:p.reason_kind,accountingDate:p.date_text,
 recipientPartyId:p.recipient_party_id,recipientEvidenceId:p.recipient_evidence_id,reason:p.reason};
 return {p,input};
}
export async function approveVehicleRefund(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=approve.parse(raw);let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'refund.approved',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,id),authorize:authorize(s,'refund.approve',v=>g=v),
 apply:async c=>{
  const {p,input}=await load(c,s,id);await validate(c,s,input);await evidence(c,s,i.evidenceId);
  if(p.proposed_by===s.actorId) throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','Independent refund approval required.');
  const prior=await c.query('SELECT 1 FROM vehicle_refund_approvals WHERE organisation_id=$1 AND site_id=$2 AND refund_id=$3',params(s,id));
  if(prior.rowCount) throw new ApiError(409,'ALREADY_APPROVED','Refund already approved.');
  await c.query('INSERT INTO vehicle_refund_approvals(organisation_id,site_id,refund_id,approved_by,grant_id,command_id,evidence_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [...params(s,id),s.actorId,g!,key,i.evidenceId,i.reason]);
  return mutation(id,'approved',i.reason,2);
 },project:async()=>({id,state:'approved' as const})});
}
export async function verifyVehicleRefund(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=verify.parse(raw);let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'refund.verified',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:locks(s,id),authorize:authorize(s,'refund.verify',v=>g=v),
 apply:async c=>{
  const {p,input}=await load(c,s,id);const policy=await validate(c,s,input);await evidence(c,s,i.evidenceId);
  const a=await c.query('SELECT approved_by FROM vehicle_refund_approvals WHERE organisation_id=$1 AND site_id=$2 AND refund_id=$3',params(s,id));
  if(!a.rowCount) throw new ApiError(409,'APPROVAL_REQUIRED','Independent approval is required.');
  if(p.proposed_by===s.actorId||a.rows[0].approved_by===s.actorId) throw new ApiError(403,'INDEPENDENT_VERIFICATION_REQUIRED','Independent verification required.');
  const prior=await c.query('SELECT 1 FROM vehicle_refund_postings WHERE organisation_id=$1 AND site_id=$2 AND refund_id=$3',params(s,id));
  if(prior.rowCount) throw new ApiError(409,'ALREADY_VERIFIED','Refund already verified.');
  if(Boolean(input.allocationId)!==Boolean(i.creditNote)) throw new ApiError(409,'CREDIT_NOTE_REQUIRED','Allocated refunds require a verified credit note.');
  if(i.creditNote) {
   if(i.creditNote.evidenceId===i.evidenceId) throw new ApiError(409,'CREDIT_EVIDENCE_REQUIRED','Credit note requires separate evidence.');
   await evidence(c,s,i.creditNote.evidenceId);
   await c.query(`INSERT INTO vehicle_refund_credit_notes(id,organisation_id,site_id,refund_id,allocation_id,amount_minor,currency_code,external_reference,evidence_id,tax_reference)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[i.creditNote.id,s.organisationId,s.siteId,id,input.allocationId,input.amountMinor,input.currency,
     i.creditNote.reference,i.creditNote.evidenceId,policy.tax_reference]);
  }
  await c.query(`INSERT INTO vehicle_refund_postings(id,organisation_id,site_id,refund_id,payment_id,allocation_id,credit_note_id,amount_minor,
   currency_code,external_reference,evidence_id,verified_by,grant_id,command_id,original_route_verified) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
   [i.id,s.organisationId,s.siteId,id,input.paymentId,input.allocationId,i.creditNote?.id??null,input.amountMinor,input.currency,
    i.externalReference,i.evidenceId,s.actorId,g!,key,i.originalRouteVerified]);
  return mutation(id,'verified',i.reason,3);
 },project:async()=>({id:i.id,state:'verified' as const})});
}
export async function readVehicleRefunds(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const actions:string[]=[];
  for(const cap of ['refund.read','refund.policy.propose','refund.policy.approve','refund.propose','refund.approve','refund.verify','finance.period.close']) {
   const g=await c.query('SELECT public.lock_vehicle_refund_grant($1) AS g',[cap]);if(g.rows[0]?.g) actions.push(cap);
  }
  if(!actions.length) throw new ApiError(403,'REFUND_GRANT_REQUIRED','Current financial correction authority is required.');
  const rows=await c.query(`SELECT p.id,p.payment_id AS "paymentId",p.allocation_id AS "allocationId",p.amount_minor::text AS "amountMinor",
   p.currency_code AS currency,p.reason_kind AS "reasonKind",p.accounting_date::text AS "accountingDate",
   CASE WHEN t.id IS NOT NULL THEN 'verified' WHEN a.refund_id IS NOT NULL THEN 'approved' ELSE 'proposed' END AS state
   FROM vehicle_refund_proposals p LEFT JOIN vehicle_refund_approvals a ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.refund_id=p.id
   LEFT JOIN vehicle_refund_postings t ON t.organisation_id=p.organisation_id AND t.site_id=p.site_id AND t.refund_id=p.id
   WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.accounting_date DESC,p.id LIMIT 100`,[s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'vehicle-refunds-read-prepared',rows.rowCount??0,randomUUID());
  const policies=await c.query(`SELECT p.id,p.currency_code AS currency,p.max_minor::text AS "maxMinor",p.allowed_reasons AS "allowedReasons",
   p.effective_from::text AS "effectiveFrom",p.effective_until::text AS "effectiveUntil",a.policy_id IS NOT NULL AS approved
   FROM vehicle_refund_policy_proposals p LEFT JOIN vehicle_refund_policy_approvals a
   ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.policy_id=p.id
   WHERE p.organisation_id=$1 AND p.site_id=$2 LIMIT 100`,[s.organisationId,s.siteId]);
  return {items:rows.rows,policies:policies.rows,actions};
 });
}
