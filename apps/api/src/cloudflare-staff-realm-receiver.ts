import {createHash} from 'node:crypto';
import {makePool} from './db.js';
import {verifyBackchannelLogout} from './oidc-logout.js';
import {StaffRealmGuard} from './staff-realm.js';

type ReceiverEnv={
  VMMS_REALM_STAGE_ENABLED?:string;
  VMMS_REALM_STAGE_UNTIL?:string;
  EMPLOYEE_STAGE_DB?:{connectionString:string};
  AUTH_EMPLOYEE_STAGE?:{fetch(request:Request):Promise<Response>};
  AUTH_STAGING_ACCESS_TOKEN?:string;
  VMMS_REALM_STAGE_CLIENT_SECRET?:string;
};
const receiverUrl='https://raymond-gray-vmms-employee-stage.workers.dev/api/v1/auth/oidc/backchannel-logout';
const syntheticSubject='rg-employee-pilot-head-7dfd58ac';
const authOrigin='https://raymond-gray-auth-staging.mazisiparkes.workers.dev';
const config={OIDC_ISSUER:authOrigin+'/api/auth',OIDC_CLIENT_ID:'rg-vmms-employee-pilot-oidc-v1',
  NODE_ENV:'staging' as const,VMMS_AUTH_REALM_REQUIRED:true,VMMS_AUTH_REALM_ID:'rg-vmms-employee-pilot'};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');

// Private service binding only. The Worker configuration has no public route.
export async function receiveSyntheticStaffRevocation(request:Request,env:ReceiverEnv):Promise<Response> {
  const until=Date.parse(env.VMMS_REALM_STAGE_UNTIL??''),now=Date.now();
  if(env.VMMS_REALM_STAGE_ENABLED!=='synthetic-only'||!Number.isFinite(until)||until<=now||until-now>30*60*1000
    ||!env.EMPLOYEE_STAGE_DB?.connectionString||!env.AUTH_EMPLOYEE_STAGE||!env.AUTH_STAGING_ACCESS_TOKEN
    ||!env.VMMS_REALM_STAGE_CLIENT_SECRET||env.VMMS_REALM_STAGE_CLIENT_SECRET.length<32
    ||request.url!==receiverUrl||request.method!=='POST')return new Response(null,{status:404});
  if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/x-www-form-urlencoded')
    return new Response(null,{status:415});
  const reader=request.body?.getReader();
  if(!reader)return new Response(null,{status:400});
  const chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;
      if(size>17000){await reader.cancel();return new Response(null,{status:413});}chunks.push(part.value);}
  }catch{return new Response(null,{status:400});}
  const form=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const fields=[...form.keys()];
  if(fields.length!==1||fields[0]!=='logout_token'||!form.get('logout_token'))return new Response(null,{status:400});
  const auth=env.AUTH_EMPLOYEE_STAGE,gate=env.AUTH_STAGING_ACCESS_TOKEN;
  const issuerFetch=async(input:string|URL,init?:RequestInit)=>{
    const target=new URL(input);
    if(target.origin!==authOrigin||target.username||target.password)throw Error('Unexpected Auth origin.');
    const headers=new Headers(init?.headers);headers.set('x-rg-staging-token',gate);
    const response=await auth.fetch(new Request(target,{...init,headers,redirect:'error'}));
    if(!response.ok)throw Error('Auth keys unavailable.');
    return response;
  };
  let event;
  try {event=await verifyBackchannelLogout(form.get('logout_token')!,config,issuerFetch);}
  catch{return new Response(null,{status:400});}
  if(!event.realmRevocation||event.subject!==syntheticSubject||event.sessionId)return new Response(null,{status:400});
  const authFetch:typeof fetch=async(input,init)=>{
    const req=new Request(input,init),target=new URL(req.url);
    if(target.origin!==authOrigin)throw Error('Unexpected Auth destination.');
    const headers=new Headers(req.headers);headers.set('x-rg-staging-token',gate);
    return auth.fetch(new Request(req,{headers,redirect:'error'}));
  };
  const guard=new StaffRealmGuard({OIDC_ISSUER:config.OIDC_ISSUER,OIDC_CLIENT_ID:config.OIDC_CLIENT_ID,
    VMMS_AUTH_REALM_ID:config.VMMS_AUTH_REALM_ID,VMMS_AUTH_REALM_CLIENT_ID:'rg-vmms-membership-read-pilot-v1',
    VMMS_AUTH_REALM_CLIENT_SECRET:env.VMMS_REALM_STAGE_CLIENT_SECRET},authFetch);
  try {
    const membership=await guard.check(event.subject);
    if(membership.status==='absent'||membership.version<event.realmRevocation.version)return new Response(null,{status:503});
  }catch{return new Response(null,{status:503});}
  const pool=makePool(env.EMPLOYEE_STAGE_DB.connectionString);
  try {
    const boundary=(await pool.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
      current_user='vmms_employee_stage_worker' AS role,
      NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AS restricted,
      NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,
      NOT has_table_privilege(current_user,'public.staff_realm_revocations','SELECT,INSERT,UPDATE,DELETE') AS no_direct
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    if(!boundary||Object.values(boundary).some(v=>v!==true))throw Error('Stage boundary failed.');
    const r=event.realmRevocation;
    await pool.query('SELECT public.process_scoped_oidc_revocation($1,$2,$3,$4,$5,$6,$7)',
      [event.issuer,event.clientId,hash(event.subject),r.realmId,r.version,r.revokedAt,event.jtiHash]);
    return new Response(null,{status:204});
  }catch{return new Response(null,{status:503});}finally{await pool.end();}
}
