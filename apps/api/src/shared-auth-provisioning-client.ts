import { z } from 'zod';
import { uuid } from './db.js';
import type { StaffAccountProvisioningAdapter, StaffAccountProvisioningInput } from './staff-account-worker.js';

const statusSchema=z.object({
  operationId:uuid,
  state:z.enum(['queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','cancelled','failed']),
  expiresAt:z.iso.datetime({offset:true}),
  resendCount:z.number().int().min(0).max(1),
  identity:z.object({issuer:z.string().url().max(2048),subject:z.string().min(1).max(255)}).strict().optional(),
  failureCode:z.string().optional(),
}).strict();

/** Server-side client for the private shared Auth provisioning API.
 * The token supplier must obtain a short lived token for the dedicated worker audience.
 */
export class SharedAuthProvisioningClient implements StaffAccountProvisioningAdapter {
  constructor(private readonly options:{
    endpoint:string;
    identityIssuer:string;
    accessToken:()=>Promise<string>;
    fetch?:typeof fetch;
    allowLoopbackHttp?:boolean;
  }) {
    const url=new URL(options.endpoint);
    if(url.username||url.password||url.search||url.hash||url.pathname!=='/'
      ||(url.protocol!=='https:'&&!(options.allowLoopbackHttp&&url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))) {
      throw new Error('A canonical private Auth origin is required.');
    }
    new URL(options.identityIssuer);
  }

  private async call(id:string,input?:StaffAccountProvisioningInput,action?:'resend'|'cancel',actionId?:string) {
    uuid.parse(id);
    if(action)uuid.parse(actionId);
    const token=await this.options.accessToken();
    if(!token||token.length>16384) throw new Error('A worker access token is required.');
    const response=await (this.options.fetch??fetch)(
      new URL('/internal/v1/vmms/invitations'+(input?'':'/'+id)+(action?'/'+action:''),this.options.endpoint),
      {method:input||action?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{authorization:'Bearer '+token,...(input?{'content-type':'application/json','idempotency-key':id}:action?{'idempotency-key':actionId!}:{})},
        ...(input?{body:JSON.stringify(input)}:{})},
    );
    if(!response.ok) throw Object.assign(new Error('The shared Auth operation could not be read.'),{status:response.status});
    const status=statusSchema.parse(await response.json());
    if(status.operationId!==id||((status.state==='enrolled')!==Boolean(status.identity))
      ||(status.identity&&status.identity.issuer!==this.options.identityIssuer)) {
      throw new Error('The shared Auth operation did not match the requested identity boundary.');
    }
    return status;
  }

  async createInvitation(input:StaffAccountProvisioningInput) {
    const status=await this.call(input.operationId,input);
    switch(status.state) {
      case 'queued': case 'identity_created':
        return {kind:'pending' as const,state:status.state};
      case 'invitation_sent': case 'delivery_uncertain': case 'enrolled':
        return {kind:'invitation-issued' as const,providerReference:status.operationId};
      case 'manual_review':
        return {kind:'permanent-failure' as const,errorCode:'identity-already-exists' as const};
      default:
        return {kind:'permanent-failure' as const,errorCode:'provider-rejected' as const};
    }
  }

  /** Explicit operator actions only. Reuse the same action ID after a lost response. */
  async resendInvitation(operationId:string,actionId:string) {
    return this.call(operationId,undefined,'resend',actionId);
  }

  async cancelInvitation(operationId:string,actionId:string) {
    return this.call(operationId,undefined,'cancel',actionId);
  }

  async readEnrollment(operationId:string) {
    const status=await this.call(operationId);
    // Cancelled invitations are terminal and cannot activate a local membership.
    const state=status.state==='cancelled'?'failed':status.state;
    return {state,...(status.identity?{identity:status.identity}:{})};
  }
}
