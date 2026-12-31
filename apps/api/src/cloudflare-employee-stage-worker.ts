import { z } from 'zod';
import { makePool } from './db.js';
import {localMigrationLedger} from './local-migration-ledger.js';
import { SharedAuthProvisioningClient } from './shared-auth-provisioning-client.js';
import { processNextStaffAccountProvisioningRequest,processNextStaffInvitationAction,reconcileNextStaffEnrollment,
  type StaffAccountProvisioningAdapter } from './staff-account-worker.js';

type StageEnv={
  VMMS_EMPLOYEE_STAGE_ENABLED?:string;
  VMMS_EMPLOYEE_STAGE_UNTIL?:string;
  EMPLOYEE_STAGE_DB?:{connectionString:string};
  AUTH_EMPLOYEE_STAGE?:{fetch(request:Request):Promise<Response>};
  VMMS_EMPLOYEE_STAGE_CLIENT_ID?:string;
  VMMS_EMPLOYEE_STAGE_CLIENT_SECRET?:string;
  AUTH_STAGING_ACCESS_TOKEN?:string;
};
/** Staging-only worker. No public routes, production bindings or default activation. */
export const stageAuthOrigin='https://raymond-gray-auth-staging.mazisiparkes.workers.dev';
export const stageIssuer=stageAuthOrigin+'/api/auth';
export async function runSyntheticEmployeeStage(env:StageEnv){
  if(env.VMMS_EMPLOYEE_STAGE_ENABLED!=='synthetic-only'||!env.EMPLOYEE_STAGE_DB?.connectionString||
    !env.AUTH_EMPLOYEE_STAGE?.fetch||!env.VMMS_EMPLOYEE_STAGE_CLIENT_ID||!env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET||!env.AUTH_STAGING_ACCESS_TOKEN||
    env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET.length<32)throw new Error('Synthetic employee staging is not configured.');
  const auth=env.AUTH_EMPLOYEE_STAGE,clientId=env.VMMS_EMPLOYEE_STAGE_CLIENT_ID,secret=env.VMMS_EMPLOYEE_STAGE_CLIENT_SECRET;
  const stageGate=env.AUTH_STAGING_ACCESS_TOKEN;
  const authFetch=(request:Request)=>{
    if(new URL(request.url).origin!==stageAuthOrigin)throw new Error('Unexpected staging origin.');
    const headers=new Headers(request.headers);headers.set('x-rg-staging-token',stageGate);
    return auth.fetch(new Request(request,{headers,redirect:'error'}));
  };
  const pool=makePool(env.EMPLOYEE_STAGE_DB.connectionString);
  try{
    const gate=(await pool.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
      current_user='vmms_employee_stage_worker' AS role,
      pg_has_role(session_user,'vmms_staff_account_worker','member') AS worker,
      NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AS restricted,
      NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,
      NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
        WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND r.rolname<>'vmms_staff_account_worker') AS limited_membership,
      NOT has_table_privilege(current_user,'public.staff_account_provisioning_requests','SELECT') AS no_direct_read,
      NOT has_table_privilege(current_user,'public.staff_invitation_actions','SELECT') AS no_queue_read,
      to_regclass('public.staff_invitation_actions') IS NOT NULL AS migrated
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    if(!gate||Object.values(gate).some(x=>x!==true))throw new Error('Synthetic employee database boundary failed.');
    const ledger=(await pool.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name as string);
    const expected=[...localMigrationLedger,'401_staff_invitation_actions.sql'];
    if(ledger.length!==expected.length||ledger.some((name,i)=>name!==expected[i]))throw new Error('Synthetic migration ledger differs.');
    const client=new SharedAuthProvisioningClient({endpoint:stageAuthOrigin,identityIssuer:stageIssuer,
      fetch:async(input,init)=>authFetch(new Request(input,init)),
      accessToken:async()=>{
        const response=await authFetch(new Request(stageIssuer+'/oauth2/token',{method:'POST',redirect:'error',
          headers:{'content-type':'application/x-www-form-urlencoded'},
          body:new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:secret,
            scope:'employee.invitations',resource:stageAuthOrigin+'/internal/v1/vmms/invitations'})}));
        if(!response.ok)throw new Error('Synthetic service authentication failed.');
        return z.object({access_token:z.string().min(1).max(16384),token_type:z.string()})
          .refine(v=>v.token_type.toLowerCase()==='bearer').parse(await response.json()).access_token;
      }});
    const adapter:StaffAccountProvisioningAdapter={
      createInvitation:input=>/^[^\s@]+@[^\s@]+\.test$/i.test(input.email)?client.createInvitation(input):
        Promise.resolve({kind:'permanent-failure',errorCode:'invalid-request'}),
      readEnrollment:id=>client.readEnrollment(id),
      resendInvitation:(id,key)=>client.resendInvitation(id,key),
      cancelInvitation:(id,key)=>client.cancelInvitation(id,key)
    };
    await processNextStaffAccountProvisioningRequest(pool,adapter);
    await processNextStaffInvitationAction(pool,adapter);
    await reconcileNextStaffEnrollment(pool,adapter);
  }finally{await pool.end();}
}
export default{
  async fetch(){return new Response('Not found',{status:404});},
  async scheduled(_event:unknown,env:StageEnv){
    // An explicitly bounded pilot cannot continue after its review window.
    const until=Date.parse(env.VMMS_EMPLOYEE_STAGE_UNTIL??'');
    const now=Date.now();
    if(env.VMMS_EMPLOYEE_STAGE_ENABLED!=='synthetic-only'||!Number.isFinite(until)||until<=now||until-now>30*60*1000)return;
    await runSyntheticEmployeeStage(env);
  }
};
