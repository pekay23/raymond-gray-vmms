import {SharedAuthProvisioningClient} from './shared-auth-provisioning-client.js';
import {processNextStaffAccountProvisioningRequest,processNextStaffInvitationAction,reconcileNextStaffEnrollment} from './staff-account-worker.js';
import {makePool,type Database} from './db.js';
import {staffUiProof,staffUiProofConfig,type StaffUiProofEnv} from './staff-ui-proof-config.js';

/** Scheduled only in the bounded isolated staging Worker. All queue selection
 * stays under the existing worker functions and the owner-installed guard. */
export async function processStaffUiProofInvitations(env:StaffUiProofEnv,authFetch:typeof fetch) {
 const config=staffUiProofConfig(env);
 if(!env.EMPLOYEE_WORKER_DB?.connectionString||!env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET
   ||env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET.length<32)throw Error('Synthetic processor unavailable.');
 const origin=new URL(staffUiProof.issuer).origin;
 const client=new SharedAuthProvisioningClient({endpoint:origin,identityIssuer:staffUiProof.issuer,fetch:authFetch,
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
 // The dedicated Hyperdrive login cannot read the queue directly. The guard
 // holds a short, nonblocking lock while the existing functions select work.
 const pool=makePool(env.EMPLOYEE_WORKER_DB.connectionString);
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
 // The config validation is deliberately performed before opening the worker DB.
 void config;
}
