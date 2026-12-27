import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { type Database, type Scope, scoped, uuid } from './db.js';
import { lockAdvisoryRoots, runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

const money=z.string().regex(/^[1-9][0-9]{0,17}$/);
export const submitPartnerClaimSchema=z.object({
 claimId:uuid,agreementId:uuid,reservationId:uuid,amountMinor:money,currency:z.string().regex(/^[A-Z]{3}$/),
 reason:z.string().trim().min(1).max(1000),
}).strict();
export const reviewPartnerClaimSchema=z.object({
 expectedVersion:z.number().int().positive(),decision:z.enum(['approve','reject']),evidenceId:uuid.nullable(),reason:z.string().trim().min(1).max(1000),
}).strict();
export const settlePartnerClaimSchema=z.object({
 expectedVersion:z.number().int().positive(),evidenceId:uuid,reference:z.string().trim().min(1).max(500),
 reason:z.string().trim().min(1).max(1000),
}).strict();
const response=z.object({id:uuid,version:z.number().int().positive(),state:z.enum(['submitted','approved','rejected','settled'])});
const root=(scope:Scope,id:string)=>`partner-claim:${scope.organisationId}:${scope.siteId}:${id}`;
async function grant(client:import('pg').PoolClient,capability:string) {
 const result=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
 if(!result.rows[0]?.snapshot) throw new ApiError(403,'PARTNER_GRANT_REQUIRED','Current partner claim authority is required.');
 return uuid.parse(result.rows[0].snapshot.id);
}
async function manager(client:import('pg').PoolClient,_scope:Scope,agreementId:string) {
 const result=await client.query('SELECT public.lock_partner_claim_agreement($1,true) AS agreement',[agreementId]);
 if(!result.rows[0]?.agreement) throw new ApiError(403,'PARTNER_MANAGER_REQUIRED','A current named manager and agreement are required.');
}
async function agreement(client:import('pg').PoolClient,_scope:Scope,id:string) {
 const result=await client.query('SELECT public.lock_partner_claim_agreement($1,false) AS agreement',[id]);
 if(!result.rows[0]?.agreement) throw new ApiError(409,'AGREEMENT_INACTIVE','An effective approved partner agreement is required.');
 return z.object({payee_kind:z.string(),payee_reference:z.string(),currency_code:z.string(),
  maximum_minor:z.union([z.string(),z.number()]).transform(String)}).parse(result.rows[0].agreement);
}
export async function submitPartnerClaim(pool:Database,scope:Scope,key:string,raw:unknown) {
 const body=submitPartnerClaimSchema.parse(raw);
 return runStaffCommand(pool,{scope,commandId:key,operation:'partner-claim.submitted',targetAggregateId:body.claimId,
  payload:body,responseSchema:response,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[root(scope,body.claimId),root(scope,body.reservationId)]),
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
   await manager(client,scope,body.agreementId);
  },
  apply:async client=>{
   const terms=await agreement(client,scope,body.agreementId);
   if(terms.currency_code!==body.currency||BigInt(body.amountMinor)>BigInt(terms.maximum_minor))
    throw new ApiError(409,'CLAIM_OUTSIDE_AGREEMENT','The claim exceeds the approved agreement or uses another currency.');
   const reservation=await client.query(`SELECT payee_kind,payee_reference,state FROM technician_reservations
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,body.reservationId]);
   const r=reservation.rows[0];
   if(!r||r.payee_kind!==terms.payee_kind||r.payee_reference!==terms.payee_reference||r.state!=='released')
    throw new ApiError(409,'RESERVATION_NOT_CLAIMABLE','A released reservation matching the agreement is required.');
   await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'partner-claim')",
    [body.claimId,scope.organisationId,scope.siteId]);
   const inserted=await client.query(`INSERT INTO partner_claims(id,organisation_id,site_id,agreement_id,reservation_id,
     amount_minor,currency_code,state,version,submitted_by) VALUES($1,$2,$3,$4,$5,$6,$7,'submitted',1,$8)
     ON CONFLICT (organisation_id,site_id,reservation_id) DO NOTHING RETURNING id`,
     [body.claimId,scope.organisationId,scope.siteId,body.agreementId,body.reservationId,body.amountMinor,body.currency,scope.actorId]);
   if(!inserted.rowCount) throw new ApiError(409,'RESERVATION_ALREADY_CLAIMED','This reservation already has a claim. Review the existing claim.');
   return {aggregateId:body.claimId,aggregateType:'partner-claim',version:1,previous:{},
    next:{id:body.claimId,version:1,state:'submitted'},reason:body.reason};
  },project:async(_c,m)=>response.parse(m.next)});
}
async function lockClaim(client:import('pg').PoolClient,scope:Scope,id:string) {
 const result=await client.query(`SELECT * FROM partner_claims WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
  [scope.organisationId,scope.siteId,id]);
 if(!result.rowCount) throw new ApiError(404,'CLAIM_NOT_FOUND','The claim is unavailable.');
 return result.rows[0] as {version:number;state:string;submitted_by:string;reviewed_by:string|null;agreement_id:string;amount_minor:string;currency_code:string};
}
export async function reviewPartnerClaim(pool:Database,scope:Scope,key:string,id:string,raw:unknown) {
 const body=reviewPartnerClaimSchema.parse(raw);
 let current:Awaited<ReturnType<typeof lockClaim>>,grantId:string;
 return runStaffCommand(pool,{scope,commandId:key,operation:'partner-claim.reviewed',targetAggregateId:id,payload:body,responseSchema:response,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[root(scope,id)]),
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
   grantId=await grant(client,'partner.claim.review');
  },
  apply:async client=>{
   current=await lockClaim(client,scope,id);
   if(current.version!==body.expectedVersion||current.state!=='submitted') throw new ApiError(409,'STALE_CLAIM','Refresh the claim before reviewing.');
   if(current.submitted_by===scope.actorId) throw new ApiError(409,'INDEPENDENT_REVIEW_REQUIRED','A different reviewer is required.');
   if(body.decision==='approve') {
    await agreement(client,scope,current.agreement_id);
    if(!body.evidenceId) throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted work evidence is required for approval.');
    const evidence=await client.query("SELECT 1 FROM evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",
      [scope.organisationId,scope.siteId,body.evidenceId]);
    if(!evidence.rowCount) throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted work evidence is required for approval.');
   }
   const state=body.decision==='approve'?'approved':'rejected',version=current.version+1;
   await client.query(`UPDATE partner_claims SET state=$4,version=$5,reviewed_by=$6,review_grant_id=$7,review_reason=$8,review_evidence_id=$9
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id,state,version,scope.actorId,grantId,body.reason,body.evidenceId]);
   return {aggregateId:id,aggregateType:'partner-claim',version,previous:{state:current.state},next:{id,version,state},reason:body.reason};
  },project:async(_c,m)=>response.parse(m.next)});
}
/** Records an externally settled payable. It never initiates a payment. */
export async function settlePartnerClaim(pool:Database,scope:Scope,key:string,id:string,raw:unknown) {
 const body=settlePartnerClaimSchema.parse(raw);
 return runStaffCommand(pool,{scope,commandId:key,operation:'partner-claim.settled',targetAggregateId:id,payload:body,responseSchema:response,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[root(scope,id),root(scope,'settlement-'+body.reference)]),
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
   await grant(client,'partner.claim.settle');
  },
  apply:async client=>{
   const current=await lockClaim(client,scope,id);
   if(current.version!==body.expectedVersion||current.state!=='approved') throw new ApiError(409,'STALE_CLAIM','Refresh the approved claim before settlement.');
   if(current.submitted_by===scope.actorId||current.reviewed_by===scope.actorId) throw new ApiError(409,'INDEPENDENT_SETTLEMENT_REQUIRED','A separate settlement verifier is required.');
   const evidence=await client.query("SELECT 1 FROM evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",
    [scope.organisationId,scope.siteId,body.evidenceId]);
   if(!evidence.rowCount) throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted settlement evidence is required.');
   const version=current.version+1;
   await client.query(`UPDATE partner_claims SET state='settled',version=$4,settled_by=$5,settlement_evidence_id=$6,settlement_reference=$7
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id,version,scope.actorId,body.evidenceId,body.reference]);
   return {aggregateId:id,aggregateType:'partner-claim',version,previous:{state:'approved'},next:{id,version,state:'settled'},reason:body.reason};
  },project:async(_c,m)=>response.parse(m.next)});
}
export async function listPartnerClaims(pool:Database,scope:Scope) {
 return scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  const result=await client.query(`SELECT id,agreement_id AS "agreementId",reservation_id AS "reservationId",
    amount_minor::text AS "amountMinor",currency_code AS currency,state,version FROM partner_claims
    WHERE organisation_id=$1 AND site_id=$2 ORDER BY created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId]);
  const rights=await client.query(`SELECT DISTINCT ON(capability) capability,revoked_at,valid_from<=clock_timestamp()
    AND (valid_until IS NULL OR valid_until>clock_timestamp()) AS effective FROM staff_authority_grants
    WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3
      AND capability IN ('partner.claim.review','partner.claim.settle')
    ORDER BY capability,grant_revision DESC`,[scope.organisationId,scope.siteId,scope.actorId]);
  const actions=rights.rows.filter(r=>r.revoked_at===null&&r.effective).map(r=>r.capability as string);
  const choices=await client.query(`SELECT a.id AS "agreementId",r.id AS "reservationId",
    a.currency_code AS currency,a.maximum_minor::text AS "maximumMinor"
    FROM partner_claim_agreements a JOIN partner_claim_managers m
      ON m.organisation_id=a.organisation_id AND m.site_id=a.site_id AND m.agreement_id=a.id
    JOIN technician_reservations r ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id
      AND r.payee_kind=a.payee_kind AND r.payee_reference=a.payee_reference AND r.state='released'
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND m.staff_user_id=$3
      AND a.revoked_at IS NULL AND a.effective_from<=clock_timestamp()
      AND (a.effective_until IS NULL OR a.effective_until>clock_timestamp())
      AND m.revoked_at IS NULL AND m.effective_from<=clock_timestamp()
      AND (m.effective_until IS NULL OR m.effective_until>clock_timestamp())
      AND NOT EXISTS(SELECT 1 FROM partner_claims c WHERE c.organisation_id=r.organisation_id
        AND c.site_id=r.site_id AND c.reservation_id=r.id)
    ORDER BY r.created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId,scope.actorId]);
  const named=await client.query(`SELECT 1 FROM partner_claim_managers WHERE organisation_id=$1 AND site_id=$2
   AND staff_user_id=$3 AND revoked_at IS NULL AND effective_from<=clock_timestamp()
   AND (effective_until IS NULL OR effective_until>clock_timestamp()) LIMIT 1`,[scope.organisationId,scope.siteId,scope.actorId]);
  const canAccess=!!named.rowCount||actions.length>0;
  if(canAccess) await recordSensitiveRead(client,scope,'partner-claims-read-prepared',result.rowCount??0,randomUUID());
  return {items:result.rows,actions,choices:choices.rows,canAccess};
 });
}

export const approvePartnerAgreementSchema=z.object({
 payeeKind:z.enum(['facility','individual']),payeeReference:z.string().trim().min(1).max(160),
 currency:z.string().regex(/^[A-Z]{3}$/),maximumMinor:money,
 effectiveFrom:z.iso.datetime({offset:true}),effectiveUntil:z.iso.datetime({offset:true}).nullable(),
 approvalReference:z.string().trim().min(1).max(500),
}).strict();
export const assignPartnerManagerSchema=z.object({
 agreementId:uuid,staffId:uuid,effectiveFrom:z.iso.datetime({offset:true}),
 effectiveUntil:z.iso.datetime({offset:true}).nullable(),approvalReference:z.string().trim().min(1).max(500),
}).strict();
const adminReply=z.object({id:uuid,state:z.enum(['approved','assigned'])});
function validPeriod(from:string,until:string|null) {
 if(until&&Date.parse(until)<=Date.parse(from)) throw new ApiError(400,'INVALID_PERIOD','The effective end must follow the start.');
}
export async function approvePartnerAgreement(pool:Database,scope:Scope,key:string,raw:unknown) {
 const body=approvePartnerAgreementSchema.parse(raw);validPeriod(body.effectiveFrom,body.effectiveUntil);
 return runStaffCommand(pool,{scope,commandId:key,operation:'partner-agreement.approved',targetAggregateId:key,
  payload:body,responseSchema:adminReply,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[root(scope,'agreement-'+key)]),
  authorize:async(client,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');await grant(client,'partner.agreement.approve');},
  apply:async client=>{
   await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'partner-agreement')",[key,scope.organisationId,scope.siteId]);
   await client.query(`INSERT INTO partner_claim_agreements(id,organisation_id,site_id,payee_kind,payee_reference,currency_code,
    maximum_minor,approval_reference,approved_by,effective_from,effective_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [key,scope.organisationId,scope.siteId,body.payeeKind,body.payeeReference,body.currency,body.maximumMinor,
     body.approvalReference,scope.actorId,body.effectiveFrom,body.effectiveUntil]);
   return {aggregateId:key,aggregateType:'partner-agreement',version:1,previous:{},next:{id:key,state:'approved'},reason:body.approvalReference};
  },project:async(_c,m)=>adminReply.parse(m.next)});
}
export async function assignPartnerManager(pool:Database,scope:Scope,key:string,raw:unknown) {
 const body=assignPartnerManagerSchema.parse(raw);validPeriod(body.effectiveFrom,body.effectiveUntil);
 return runStaffCommand(pool,{scope,commandId:key,operation:'partner-manager.assigned',targetAggregateId:key,
  payload:body,responseSchema:adminReply,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[root(scope,'manager-'+body.agreementId+'-'+body.staffId)]),
  authorize:async(client,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');await grant(client,'partner.manager.assign');},
  apply:async client=>{
   if(body.staffId===scope.actorId)throw new ApiError(403,'INDEPENDENT_ASSIGNMENT_REQUIRED','A different person must assign the manager.');
   const terms=await agreement(client,scope,body.agreementId);
   if(!terms)throw new ApiError(409,'AGREEMENT_INACTIVE','An active agreement is required.');
   const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[body.staffId,scope.siteId]);
   if(membership.rows[0]?.can_write!==true)throw new ApiError(409,'MANAGER_MEMBERSHIP_REQUIRED','The named manager needs writable site membership.');
   await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'partner-manager-assignment')",[key,scope.organisationId,scope.siteId]);
   await client.query(`INSERT INTO partner_claim_managers(organisation_id,site_id,agreement_id,staff_user_id,effective_from,
    effective_until,approved_by,approval_reference) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [scope.organisationId,scope.siteId,body.agreementId,body.staffId,body.effectiveFrom,body.effectiveUntil,scope.actorId,body.approvalReference]);
   return {aggregateId:key,aggregateType:'partner-manager-assignment',version:1,previous:{},next:{id:key,state:'assigned'},reason:body.approvalReference};
  },project:async(_c,m)=>adminReply.parse(m.next)});
}
