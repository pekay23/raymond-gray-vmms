import { z } from 'zod';
import { runStaffCommand, lockAdvisoryRoots } from './commands.js';
import { type Database, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';

const inputSchema=z.object({
 paymentId:uuid,
 payerPartyId:uuid,
 amountMinor:z.string().regex(/^[1-9][0-9]{0,17}$/),
 currency:z.string().regex(/^[A-Z]{3}$/),
 paidAt:z.iso.datetime({offset:true}),
 methodCategory:z.enum(['bank-transfer','mobile-money','cash','other-external']),
 externalReference:z.string().trim().min(1).max(500),
 evidenceId:uuid,
}).strict();
const responseSchema=z.object({
 paymentId:uuid,
 payerPartyId:uuid,
 amountMinor:z.string(),
 currency:z.string(),
 state:z.literal('externally-verified-unallocated'),
}).strict();

/** Records an externally confirmed payment. It creates no invoice allocation or receipt. */
export async function recordVerifiedExternalPayment(pool:Database,scope:Scope,commandId:string,raw:unknown) {
 const input=inputSchema.parse(raw);
 let grantId:string|undefined;
 let policyId:string|undefined;
 return runStaffCommand(pool,{
  scope,commandId,operation:'payment.external-verified',targetAggregateId:input.paymentId,payload:input,
  responseSchema,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[
   `external-payment:${scope.organisationId}:${scope.siteId}:${input.paymentId}`,
   `external-payment-reference:${scope.organisationId}:${scope.siteId}:${input.externalReference}`,
   `payment-verify-grant:${scope.organisationId}:${scope.siteId}:${scope.actorId}`,
  ]),
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','This site membership cannot record payments.');
   const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['payment.verify']);
   if(!grant.rows[0]?.snapshot) throw new ApiError(403,'PAYMENT_VERIFY_GRANT_REQUIRED','A current payment verification grant is required.');
   grantId=uuid.parse(grant.rows[0].snapshot.id);
  },
  apply:async client=>{
   const policy=await client.query(`SELECT id FROM public.finance_payment_source_policies
     WHERE organisation_id=$1 AND site_id=$2 AND method_category=$3
       AND effective_from<=$4::timestamptz AND
         (effective_until IS NULL OR effective_until>$4::timestamptz)
     ORDER BY effective_from DESC,id DESC LIMIT 1`,
     [scope.organisationId,scope.siteId,input.methodCategory,input.paidAt]);
   if(!policy.rowCount) throw new ApiError(409,'PAYMENT_SOURCE_UNCONFIGURED','No approved external verification source is configured for this method and date.');
   policyId=uuid.parse(policy.rows[0].id);
   const evidence=await client.query(`SELECT id FROM public.evidence_records
     WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'`,
     [scope.organisationId,scope.siteId,input.evidenceId]);
   if(!evidence.rowCount) throw new ApiError(409,'PAYMENT_EVIDENCE_REQUIRED','Accepted payment evidence is required.');
   const payer=await client.query(`SELECT id FROM public.parties WHERE organisation_id=$1 AND id=$2`,
     [scope.organisationId,input.payerPartyId]);
   if(!payer.rowCount) throw new ApiError(404,'PAYER_NOT_FOUND','The paying client is not available.');
   await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
     VALUES($1,$2,$3,'external-payment')`,[input.paymentId,scope.organisationId,scope.siteId]);
   await client.query(`INSERT INTO public.finance_verified_external_payments
     (id,organisation_id,site_id,payer_party_id,amount_minor,currency_code,paid_at,
      method_category,source_policy_id,external_reference,evidence_id,verified_by,verifier_grant_id,command_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
     [input.paymentId,scope.organisationId,scope.siteId,input.payerPartyId,input.amountMinor,input.currency,input.paidAt,
      input.methodCategory,policyId,input.externalReference,input.evidenceId,scope.actorId,grantId,commandId]);
   return {aggregateId:input.paymentId,aggregateType:'external-payment',version:1,
    previous:{state:'unrecorded'},next:{state:'externally-verified-unallocated',amountMinor:input.amountMinor,currency:input.currency},
    reason:'External payment verified against accepted evidence'};
  },
  project:async()=>responseSchema.parse({paymentId:input.paymentId,payerPartyId:input.payerPartyId,
   amountMinor:input.amountMinor,currency:input.currency,state:'externally-verified-unallocated'}),
 });
}
