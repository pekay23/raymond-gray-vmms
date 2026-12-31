import { z } from 'zod';
import {receiveSyntheticCatchment,type CatchmentStageEnv} from './cloudflare-catchment-stage.js';
import {createHmac} from 'node:crypto';
import {receiveSyntheticStaffRevocation} from './cloudflare-staff-realm-receiver.js';
import { makePool } from './db.js';
import {localMigrationLedger} from './local-migration-ledger.js';
import { SharedAuthProvisioningClient } from './shared-auth-provisioning-client.js';
import { processNextStaffAccountProvisioningRequest,processNextStaffInvitationAction,reconcileNextStaffEnrollment,
  type StaffAccountProvisioningAdapter } from './staff-account-worker.js';

type StageEnv=CatchmentStageEnv & {
  VMMS_REALM_STAGE_ENABLED?:string;
  VMMS_REALM_STAGE_UNTIL?:string;
  VMMS_REALM_STAGE_CLIENT_SECRET?:string;
  VMMS_EMPLOYEE_STAGE_ENABLED?:string;
  VMMS_EMPLOYEE_STAGE_UNTIL?:string;
  EMPLOYEE_STAGE_DB?:{connectionString:string};
  AUTH_EMPLOYEE_STAGE?:{fetch(request:Request):Promise<Response>};
  VMMS_EMPLOYEE_STAGE_CLIENT_ID?:string;
  VMMS_EMPLOYEE_STAGE_CLIENT_SECRET?:string;
  AUTH_STAGING_ACCESS_TOKEN?:string;
  VMMS_EMPLOYEE_STAGE_PROOF_REQUEST?:string;
  VMMS_EMPLOYEE_STAGE_PROOF_EMAIL?:string;
  VMMS_EMPLOYEE_STAGE_SYNTHETIC_PASSWORD?:string;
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
    const expected=localMigrationLedger.filter(name=>name<='401_staff_invitation_actions.sql');
    if(ledger.length!==expected.length||ledger.some((name,i)=>name!==expected[i]))throw new Error('Synthetic migration ledger differs.');
    const accessToken=async()=>{
        const response=await authFetch(new Request(stageIssuer+'/oauth2/token',{method:'POST',redirect:'error',
          headers:{'content-type':'application/x-www-form-urlencoded'},
          body:new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:secret,
            scope:'employee.invitations',resource:stageAuthOrigin+'/internal/v1/vmms/invitations'})}));
        if(!response.ok)throw new Error('Synthetic service authentication failed.');
        return z.object({access_token:z.string().min(1).max(16384),token_type:z.string()})
          .refine(v=>v.token_type.toLowerCase()==='bearer').parse(await response.json()).access_token;
    };
    const client=new SharedAuthProvisioningClient({endpoint:stageAuthOrigin,identityIssuer:stageIssuer,
      fetch:async(input,init)=>authFetch(new Request(input,init)),accessToken});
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
    if(env.VMMS_EMPLOYEE_STAGE_PROOF_REQUEST||env.VMMS_EMPLOYEE_STAGE_PROOF_EMAIL||env.VMMS_EMPLOYEE_STAGE_SYNTHETIC_PASSWORD){
      await proveSyntheticEnrollment(env,pool,authFetch,accessToken);
      await reconcileNextStaffEnrollment(pool,adapter);
    }
  }finally{await pool.end();}
}

// Hosted pilot only. A durable reservation prevents repeated login or claim attempts.
async function proveSyntheticEnrollment(env:StageEnv,pool:ReturnType<typeof makePool>,
  authFetch:(request:Request)=>Promise<Response>,accessToken:()=>Promise<string>){
  const id=z.uuid().parse(env.VMMS_EMPLOYEE_STAGE_PROOF_REQUEST);
  const email=z.email().regex(/^[^\s@]+@[^\s@]+\.test$/i).parse(env.VMMS_EMPLOYEE_STAGE_PROOF_EMAIL);
  const password=z.string().min(32).max(256).parse(env.VMMS_EMPLOYEE_STAGE_SYNTHETIC_PASSWORD);
  const token=await accessToken();
  const inbox=await authFetch(new Request(stageAuthOrigin+'/internal/v1/vmms/invitations/'+id+'/synthetic-inbox',
    {headers:{authorization:'Bearer '+token}}));
  if(inbox.status===404)return;
  if(!inbox.ok)throw new Error('Synthetic inbox unavailable.');
  const message=z.object({email:z.email(),token:z.string().min(32).max(256)}).strict().parse(await inbox.json());
  if(message.email!==email)throw new Error('Synthetic recipient mismatch.');
  const reserved=await pool.query('INSERT INTO employee_stage_proof.attempts(request_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);
  if(reserved.rowCount!==1)return;
  const cookies=new Map<string,string>();
  const post=async(path:string,body:unknown)=>{
    const headers=new Headers({'content-type':'application/json',origin:stageAuthOrigin});
    if(cookies.size)headers.set('cookie',[...cookies].map(([k,v])=>k+'='+v).join('; '));
    const response=await authFetch(new Request(stageAuthOrigin+path,{method:'POST',headers,body:JSON.stringify(body)}));
    for(const raw of response.headers.getSetCookie()){
      const pair=raw.split(';',1)[0]??'',at=pair.indexOf('=');
      if(at<1)continue;
      const name=pair.slice(0,at),value=pair.slice(at+1);
      if(!value||/max-age=0(?:;|$)/i.test(raw))cookies.delete(name);else cookies.set(name,value);
    }
    if(!response.ok)throw new Error('Synthetic authentication step rejected.');
    return response;
  };
  let step='initial-sign-in';
  try{
    await post('/api/auth/sign-in/email',{email,password});
    step='totp-enrollment';
    const enabled=await post('/api/auth/two-factor/enable',{password});
    const uri=z.object({totpURI:z.string().url()}).passthrough().parse(await enabled.json()).totpURI;
    const secret=new URL(uri).searchParams.get('secret')??'';
    const code=syntheticTotp(secret);
    await post('/api/auth/two-factor/verify-totp',{code});
    cookies.clear();
    step='mfa-sign-in';
    const login=await post('/api/auth/sign-in/email',{email,password});
    if((await login.json() as {twoFactorRedirect?:boolean}).twoFactorRedirect!==true)throw new Error('MFA challenge required.');
    await post('/api/auth/two-factor/verify-totp',{code:syntheticTotp(secret)});
    step='consent-claim';
    const claim=await post('/employee-invitations/'+id+'/claim',{consent:true,token:message.token});
    if((await claim.json() as {state?:string}).state!=='enrolled')throw new Error('Synthetic claim not confirmed.');
    step='sign-out';
    await post('/api/auth/sign-out',{});
  }catch{
    throw new Error('One-shot synthetic enrollment proof failed at '+step+'. Review protected staging evidence before retrying.');
  }
}

// RFC 6238 SHA-1, 30-second interval, six digits. Used only with the ephemeral pilot TOTP secret.
export function syntheticTotp(base32:string){
  if(!/^[A-Z2-7]+=*$/i.test(base32)||base32.length<16)throw new Error('Invalid synthetic TOTP secret.');
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits=0,value=0;const bytes:number[]=[];
  for(const char of base32.toUpperCase().replace(/=+$/,'')){
    value=(value<<5)|alphabet.indexOf(char);bits+=5;
    if(bits>=8){bits-=8;bytes.push((value>>bits)&255);}
  }
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=createHmac('sha1',Buffer.from(bytes)).update(counter).digest(),offset=digest[digest.length-1]!&15;
  return ((digest.readUInt32BE(offset)&0x7fffffff)%1000000).toString().padStart(6,'0');
}
const employeeStageWorker:{
  fetch:(request:Request,env:StageEnv)=>Promise<Response>;
  scheduled:(event:unknown,env:StageEnv)=>Promise<void>;
}={
  async fetch(request,env){
    if(new URL(request.url).pathname.startsWith('/api/v1/integrations/vehicle-services/v2/'))
      return receiveSyntheticCatchment(request,env);
    return receiveSyntheticStaffRevocation(request,env);
  },
  async scheduled(_event:unknown,env:StageEnv){
    // An explicitly bounded pilot cannot continue after its review window.
    const until=Date.parse(env.VMMS_EMPLOYEE_STAGE_UNTIL??'');
    const now=Date.now();
    if(env.VMMS_EMPLOYEE_STAGE_ENABLED!=='synthetic-only'||!Number.isFinite(until)||until<=now||until-now>30*60*1000)return;
    console.log('employee-stage scheduled start');
    try{
      await runSyntheticEmployeeStage(env);
      console.log('employee-stage scheduled complete');
    }catch(error){
      const message=error instanceof Error?error.message:'';
      const known=['Synthetic employee database boundary failed.','Synthetic migration ledger differs.',
        'Synthetic service authentication failed.','Synthetic inbox unavailable.','Synthetic recipient mismatch.'];
      const reason=known.includes(message)?message:message.startsWith('One-shot synthetic enrollment proof failed at ')?message:'unclassified failure';
      console.error('employee-stage '+reason);
      // eslint-disable-next-line preserve-caught-error -- Provider errors may contain protected values.
      throw new Error('Private synthetic staging execution failed.');
    }
  }
};
export default employeeStageWorker;
