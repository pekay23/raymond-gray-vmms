import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { makePool } from './db.js';
import { SharedAuthProvisioningClient } from './shared-auth-provisioning-client.js';
import { processNextStaffAccountProvisioningRequest, processNextStaffInvitationAction, reconcileNextStaffEnrollment } from './staff-account-worker.js';

const env=z.object({
  VMMS_PROVISIONING_WORKER_ENABLED:z.literal('true'),
  VMMS_PROVISIONING_DATABASE_URL:z.url(),
  VMMS_PROVISIONING_AUTH_ORIGIN:z.url(),
  VMMS_PROVISIONING_TOKEN_URL:z.url(),
  VMMS_PROVISIONING_CLIENT_ID:z.string().min(1),
  VMMS_PROVISIONING_CLIENT_SECRET:z.string().min(32),
  OIDC_ISSUER:z.url(),
}).parse(process.env);
const origin=new URL(env.VMMS_PROVISIONING_AUTH_ORIGIN);
const tokenUrl=new URL(env.VMMS_PROVISIONING_TOKEN_URL);
if(origin.protocol!=='https:'||tokenUrl.protocol!=='https:'||origin.origin!==tokenUrl.origin
  ||tokenUrl.username||tokenUrl.password||tokenUrl.hash||new URL(env.OIDC_ISSUER).protocol!=='https:') {
  throw new Error('The provisioning service requires canonical HTTPS endpoints.');
}
const pool=makePool(env.VMMS_PROVISIONING_DATABASE_URL);
const client=new SharedAuthProvisioningClient({
  endpoint:origin.origin,identityIssuer:env.OIDC_ISSUER,
  accessToken:async()=>{
    const credentials=Buffer.from(encodeURIComponent(env.VMMS_PROVISIONING_CLIENT_ID)+':'+
      encodeURIComponent(env.VMMS_PROVISIONING_CLIENT_SECRET)).toString('base64');
    const response=await fetch(tokenUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{authorization:'Basic '+credentials,'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'client_credentials'})});
    if(!response.ok) throw new Error('Worker authentication failed.');
    return z.object({access_token:z.string().min(1).max(16384),token_type:z.string()})
      .refine(v=>v.token_type.toLowerCase()==='bearer').parse(await response.json()).access_token;
  },
});
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});
process.on('SIGINT',()=>{stopping=true;});
try {
  const privilege=(await pool.query(`SELECT pg_has_role(session_user,'vmms_staff_account_worker','member') AS worker,
    NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole) AS restricted,
    NOT has_table_privilege(current_user,'public.staff_account_provisioning_requests','SELECT') AS no_direct_read
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  if(!privilege?.worker||!privilege.restricted||!privilege.no_direct_read) throw new Error('A restricted worker login is required.');
  const actionsAvailable=(await pool.query("SELECT to_regprocedure('public.claim_staff_invitation_action(integer)') IS NOT NULL AS available")).rows[0]?.available===true;
  while(!stopping) {
    try {
      const processed=await processNextStaffAccountProvisioningRequest(pool,client);
      const action=actionsAvailable?await processNextStaffInvitationAction(pool,client):false;
      const observed=await reconcileNextStaffEnrollment(pool,client);
      if(!processed&&!action&&!observed) await delay(5000);
    } catch {
      console.error('Staff provisioning operation failed; retrying.');
      await delay(5000);
    }
  }
} finally { await pool.end(); }
