import { z } from 'zod';
import { type Database, uuid } from './db.js';

const claimSchema=z.object({
  request_id:uuid,
  operation_id:uuid,
  organisation_id:uuid,
  site_id:uuid,
  email:z.email(),
  display_name:z.string().min(1).max(120),
  attempt_no:z.number().int().positive(),
  lease_token:uuid,
}).strict();

const providerReference=z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
const errorCode=z.enum(['provider-unavailable','identity-already-exists','provider-rejected','invalid-request']);

export type StaffAccountProvisioningInput={operationId:string;email:string;displayName:string};
export type StaffAccountProvisioningResult=
  |{kind:'invitation-issued';providerReference:string}
  |{kind:'pending';state:'queued'|'identity_created'|'delivery_uncertain'}
  |{kind:'retryable-failure';errorCode:z.infer<typeof errorCode>}
  |{kind:'permanent-failure';errorCode:z.infer<typeof errorCode>};

/** Adapter boundary for a private shared-identity service. Never expose it to HTTP handlers. */
export interface StaffAccountProvisioningAdapter {
  createInvitation(input:StaffAccountProvisioningInput):Promise<StaffAccountProvisioningResult>;
  resendInvitation?(operationId:string,actionId:string):Promise<{state:string}>;
  cancelInvitation?(operationId:string,actionId:string):Promise<{state:string}>;
  readEnrollment?(operationId:string):Promise<{
    state:'queued'|'identity_created'|'invitation_sent'|'delivery_uncertain'|'enrolled'|'manual_review'|'expired'|'failed';
    identity?:{issuer:string;subject:string};
  }>;
}

export type StaffAccountWorkerOptions={
  leaseSeconds?:number;
  retryDelaySeconds?:number;
  maxAttempts?:number;
};

/** Process one durable request using a dedicated account-worker database connection. */
export async function processNextStaffAccountProvisioningRequest(
  workerPool:Database,
  adapter:StaffAccountProvisioningAdapter,
  options:StaffAccountWorkerOptions={},
):Promise<boolean>{
  const leaseSeconds=z.number().int().min(10).max(600).default(120).parse(options.leaseSeconds);
  const retryDelaySeconds=z.number().int().min(1).max(3600).default(30).parse(options.retryDelaySeconds);
  const maxAttempts=z.number().int().min(1).max(20).default(8).parse(options.maxAttempts);
  const claimed=await workerPool.query('SELECT * FROM public.claim_staff_account_provisioning_request($1)',[leaseSeconds]);
  const raw=claimed.rows[0] as Record<string,unknown>|undefined;
  if(!raw)return false;
  const request=claimSchema.parse(raw);

  let result:StaffAccountProvisioningResult;
  try{
    result=await adapter.createInvitation({
      operationId:request.operation_id,
      email:request.email,
      displayName:request.display_name,
    });
  }catch{
    result={kind:'retryable-failure',errorCode:'provider-unavailable'};
  }

  const parsed=z.discriminatedUnion('kind',[
    z.object({kind:z.literal('invitation-issued'),providerReference}).strict(),
    z.object({kind:z.literal('pending'),state:z.enum(['queued','identity_created','delivery_uncertain'])}).strict(),
    z.object({kind:z.literal('retryable-failure'),errorCode}).strict(),
    z.object({kind:z.literal('permanent-failure'),errorCode}).strict(),
  ]).parse(result);
  if(parsed.kind==='pending') {
    const deferred=await workerPool.query('SELECT public.defer_staff_enrollment($1,$2,$3,$4) AS completed',
      [request.request_id,request.lease_token,parsed.state,retryDelaySeconds]);
    if(deferred.rows[0]?.completed!==true) throw new Error('The provisioning request lease is no longer current.');
    return true;
  }
  const completed=await workerPool.query(`SELECT public.complete_staff_account_provisioning_request(
    $1,$2,$3,$4,$5,$6,$7) AS completed`,[
    request.request_id,
    request.lease_token,
    parsed.kind,
    parsed.kind==='invitation-issued'?parsed.providerReference:null,
    parsed.kind==='invitation-issued'?null:parsed.errorCode,
    retryDelaySeconds,
    maxAttempts,
  ]);
  if(completed.rows[0]?.completed!==true)throw new Error('The provisioning request lease is no longer current.');
  return true;
}

/** Reconcile one dispatched invitation. A verified subject is stored for explicit VMMS approval. */
export async function reconcileNextStaffEnrollment(workerPool:Database,adapter:StaffAccountProvisioningAdapter) {
  if(!adapter.readEnrollment) throw new Error('The shared Auth enrollment reader is required.');
  const selected=await workerPool.query('SELECT * FROM public.next_staff_enrollment_observation()');
  if(!selected.rows.length) return false;
  const id=uuid.parse(selected.rows[0].request_id);
  const result=await adapter.readEnrollment(id);
  const state=z.enum(['queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','failed']).parse(result.state);
  const identity=state==='enrolled'?z.object({issuer:z.string().url().max(2048),subject:z.string().min(1).max(255)}).parse(result.identity):undefined;
  try {
    await workerPool.query('SELECT public.observe_staff_enrollment($1,$2,$3,$4)',
      [id,state,identity?.issuer??null,identity?.subject??null]);
  } catch(error) {
    if((error as {code?:string}).code!=='23505') throw error;
    await workerPool.query('SELECT public.observe_staff_enrollment($1,$2,NULL,NULL)',[id,'manual_review']);
  }
  return true;
}

/** Replay the same durable action ID after transport loss. Never issue a new resend automatically. */
export async function processNextStaffInvitationAction(pool:Database,adapter:StaffAccountProvisioningAdapter){
  if(!adapter.resendInvitation||!adapter.cancelInvitation)throw new Error('Invitation action support is required.');
  const claimed=await pool.query('SELECT * FROM public.claim_staff_invitation_action($1)',[120]);
  if(!claimed.rows.length)return false;
  const a=z.object({action_id:uuid,request_id:uuid,action:z.enum(['resend','cancel']),lease_token:uuid}).strict().parse(claimed.rows[0]);
  let result:'invitation_sent'|'delivery_uncertain'|'cancelled'|'retry'|'failed';
  try{
    const response=await (a.action==='resend'?adapter.resendInvitation:adapter.cancelInvitation).call(adapter,a.request_id,a.action_id);
    const allowed=a.action==='resend'?['invitation_sent','delivery_uncertain']:['cancelled'];
    result=allowed.includes(response.state)?response.state as typeof result:'failed';
  }catch(error){
    result=error instanceof Error&&'status' in error&&typeof error.status==='number'&&error.status>=400&&error.status<500?'failed':'retry';
  }
  const completed=await pool.query('SELECT public.complete_staff_invitation_action($1,$2,$3) AS completed',
    [a.action_id,a.lease_token,result]);
  if(completed.rows[0]?.completed!==true)throw new Error('The invitation action lease is no longer current.');
  return true;
}
