import {createHash} from 'node:crypto';
import {scoped,type Scope} from './db.js';
import {ApiError} from './errors.js';
import {SharedAuthProvisioningClient} from './shared-auth-provisioning-client.js';
import {processNextStaffAccountProvisioningRequest,processNextStaffInvitationAction,reconcileNextStaffEnrollment} from './staff-account-worker.js';
import {makePool,type Database} from './db.js';
import {staffUiProof,staffUiProofConfig,type StaffUiProofEnv} from './staff-ui-proof-config.js';

function proofClient(env:StaffUiProofEnv,authFetch:typeof fetch) {
 staffUiProofConfig(env);
 if(!env.EMPLOYEE_WORKER_DB?.connectionString||!env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET
   ||env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET.length<32)throw Error('Synthetic processor unavailable.');
 const origin=new URL(staffUiProof.issuer).origin;
 return new SharedAuthProvisioningClient({endpoint:origin,identityIssuer:staffUiProof.issuer,fetch:authFetch,
  accessToken:async()=>{
   const r=await authFetch(staffUiProof.issuer+'/oauth2/token',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(5000),headers:{'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'client_credentials',client_id:'rg-vmms-employee-pilot-v1',
     client_secret:env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET!,scope:'employee.invitations',
     resource:origin+'/internal/v1/vmms/invitations'})});
   if(!r.ok)throw Error('Synthetic service authentication failed.');
   const data=await r.json() as {access_token?:unknown;token_type?:unknown};
   if(typeof data.access_token!=='string'||data.access_token.length>16384||String(data.token_type).toLowerCase()!=='bearer')
    throw Error('Invalid synthetic service token.');
   return data.access_token;
  }});
}

/** Scheduled only in the bounded isolated staging Worker. All queue selection
 * stays under the existing worker functions and the owner-installed guard. */
export async function processStaffUiProofInvitations(env:StaffUiProofEnv,authFetch:typeof fetch) {
 const client=proofClient(env,authFetch);
 // The dedicated Hyperdrive login cannot read the queue directly. The guard
 // holds a short, nonblocking lock while the existing functions select work.
 const pool=makePool(env.EMPLOYEE_WORKER_DB!.connectionString);
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL idle_in_transaction_session_timeout='30s'");
  await c.query('SELECT public.staff_ui_proof_queue_guard()');
  const queryOnly=c as unknown as Database;
  await processNextStaffAccountProvisioningRequest(queryOnly,client,{leaseSeconds:30,maxAttempts:2});
  await processNextStaffInvitationAction(queryOnly,client);
  await reconcileNextStaffEnrollment(queryOnly,client);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}
 finally{c.release();await pool.end();}
}

/** One-time staging fixture cleanup, unavailable to any other actor or request.
 * The caller must have already verified CSRF, fresh MFA and active site access.
 * This never activates or changes a VMMS membership. Auth retains its audit.
 */
async function requireProofInvitation(pool:Database,scope:Scope,id:string) {
 if(scope.siteId!==staffUiProof.site||scope.actorId!==staffUiProof.adminUser)
  throw new ApiError(403,'PROOF_SCOPE_REQUIRED','This cleanup is limited to the synthetic fixture.');
 const permitted=await scoped(pool,scope,async c=>(await c.query(`SELECT 1 FROM staff_account_provisioning_requests r
  JOIN staff_role_placements p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id
   AND p.staff_user_id=$3 AND p.role_code='system-administrator' AND p.state='active'
  WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$4 AND r.requested_by=$3
   AND r.email=$5 AND r.state='invitation-issued' AND r.remote_state IN ('invitation_sent','delivery_uncertain')`,
  [scope.organisationId,scope.siteId,scope.actorId,id,staffUiProof.invitationEmail])).rowCount===1);
 if(!permitted)throw new ApiError(403,'PROOF_SCOPE_REQUIRED','This cleanup is limited to the synthetic fixture.');
}

export async function readStaffUiProofInbox(pool:Database,scope:Scope,id:string,
 env:StaffUiProofEnv,authFetch:typeof fetch) {
 await requireProofInvitation(pool,scope,id);
 staffUiProofConfig(env);
 if(!env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET||env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET.length<32)
  throw new ApiError(503,'PROOF_UNAVAILABLE','Synthetic inbox unavailable.');
 const origin=new URL(staffUiProof.issuer).origin;
 const tokenResponse=await authFetch(staffUiProof.issuer+'/oauth2/token',{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(5000),headers:{'content-type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({grant_type:'client_credentials',client_id:'rg-vmms-employee-pilot-v1',
   client_secret:env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET!,scope:'employee.invitations',
   resource:origin+'/internal/v1/vmms/invitations'})});
 staffUiProofConfig(env);
 if(!tokenResponse.ok)throw new ApiError(503,'PROOF_UNAVAILABLE','Synthetic inbox unavailable.');
 const credentials=await tokenResponse.json() as {access_token?:unknown;token_type?:unknown};
 if(typeof credentials.access_token!=='string'||credentials.access_token.length>16384||String(credentials.token_type).toLowerCase()!=='bearer')
  throw new ApiError(503,'PROOF_UNAVAILABLE','Synthetic inbox unavailable.');
 const response=await authFetch(origin+'/internal/v1/vmms/invitations/'+id+'/synthetic-inbox',{
  headers:{authorization:'Bearer '+credentials.access_token},redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw new ApiError(409,'PROOF_UNAVAILABLE','Synthetic inbox unavailable.');
 const message=await response.json() as {operationId?:unknown;token?:unknown;email?:unknown};
 if(message.operationId!==id||message.email!==staffUiProof.invitationEmail||typeof message.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(message.token))
  throw new ApiError(409,'PROOF_UNAVAILABLE','Synthetic inbox unavailable.');
 return {operationId:id,token:message.token};
}

export async function cancelStaffUiProofInvitation(pool:Database,scope:Scope,id:string,
 env:StaffUiProofEnv,authFetch:typeof fetch) {
 await requireProofInvitation(pool,scope,id);
 // Stable action key permits a retry after a lost response without a second action.
 const bytes=createHash('sha256').update('vmms-ui-proof-cancel\0'+id).digest().subarray(0,16);
 bytes[6]=(bytes[6]!&15)|80;bytes[8]=(bytes[8]!&63)|128;
 const h=bytes.toString('hex'),key=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
 const result=await proofClient(env,authFetch).cancelInvitation(id,key);
 if(result.state!=='cancelled')throw new ApiError(409,'PROOF_CANCEL_UNAVAILABLE','The synthetic invitation could not be cancelled.');
 return {id,state:'cancelled'};
}
