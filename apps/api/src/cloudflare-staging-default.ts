// Staging-only read-only default; original source provenance and runtime probe are documented.
import { httpServerHandler } from 'cloudflare:node';
import { createHash } from 'node:crypto';
import Fastify, {type FastifyInstance} from 'fastify';
import { createApp, fastifyServerOptions } from './routes.js';
import type { Config } from './config.js';
import { makePool } from './db.js';
import type { EvidenceServices } from './evidence.js';
import type { OidcProvider } from './oidc-client.js';

type Env={HYPERDRIVE:{connectionString:string};SESSION_SECRET:string;STAGE_DEFAULT_SCOPE_PROBE_ID?:string;STAGE_DEFAULT_SCOPE_PROBE_SHA256?:string};
const frontOrigin='https://raymond-gray-vmms-staging.mazisiparkes.workers.dev';
const internalOrigin='https://vmms-staging-api.internal';
const off=async():Promise<never>=>{throw new Error('OIDC is not configured for this read-only staging validation.');};
const provider:OidcProvider={createAuthorizationUrl:off,exchangeAuthorizationCode:off,createLogoutUrl:off};
const evidence:EvidenceServices={store:null,scanner:null,maxUploadBytes:10*1024*1024,allowedMediaTypes:new Set(),async close(){}};
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export default {
 async fetch(request:Request,env:Env):Promise<Response>{
  const u=new URL(request.url);
  if(u.origin!==internalOrigin||u.search||request.method!=='GET'||!['/api/v1/session','/api/v1/owner/session','/api/v1/stage-health'].includes(u.pathname)||request.headers.has('cookie')||request.headers.has('authorization'))
   return new Response('Not Found',{status:404,headers});
  if(!env.SESSION_SECRET||env.SESSION_SECRET.length<48||!env.HYPERDRIVE?.connectionString)
   return Response.json({error:{code:'STAGE_CONFIG_UNAVAILABLE'}},{status:503,headers});
  const scopeProbe=env.STAGE_DEFAULT_SCOPE_PROBE_ID;
  const expectedProbe=env.STAGE_DEFAULT_SCOPE_PROBE_SHA256;
  if(!scopeProbe||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(scopeProbe)||!expectedProbe||!/^[0-9a-f]{64}$/.test(expectedProbe)||createHash('sha256').update(scopeProbe,'utf8').digest('hex')!==expectedProbe)
   return Response.json({error:{code:'STAGE_CONFIG_UNAVAILABLE'}},{status:503,headers});
  const connection=new URL(env.HYPERDRIVE.connectionString);
  // Hosted Hyperdrive issues a proxy connection string; its URL username/path may be synthetic.
  // The pinned binding is checked on deployment, and actual current_user/database + RLS are checked below.
  if(!['postgres:','postgresql:'].includes(connection.protocol))
   return Response.json({error:{code:'STAGE_DB_SCOPE_INVALID'}},{status:503,headers});
  const pool=makePool(env.HYPERDRIVE.connectionString);let app:FastifyInstance|undefined; let phase="connect";
  try {
   const client=await pool.connect();
   try{
    phase='begin-read-only'; await client.query('BEGIN READ ONLY');
    phase='role-and-rls'; const result=await client.query(`SELECT current_user='vmms_runtime' as restricted_role,current_database()='raymond_gray_vmms' as expected_db,
      NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) as unprivileged,
      NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') as password_hash_denied,
      NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) as nonowner,
      NOT EXISTS (SELECT 1 FROM public.staff_users) as unscoped_staff_denied,
      NOT EXISTS (SELECT 1 FROM public.work_orders) as unscoped_orders_empty,
      current_setting('transaction_read_only')='on' as read_only`);
    if(Object.values(result.rows[0]??{}).length!==8||Object.values(result.rows[0]).some(v=>v!==true))throw Error('Restricted DB scope check failed');
    phase='set-local-scope'; await client.query("SELECT set_config('app.site_id',$1,true)",[scopeProbe]);
    const check=await client.query("SELECT current_setting('app.site_id',true)=$1 AS scoped",[scopeProbe]);
    if(check.rows[0]?.scoped!==true)throw Error('Transaction local scope failed');
    phase='rollback'; await client.query('ROLLBACK');
   }catch(e){await client.query('ROLLBACK').catch(()=>undefined);throw e;}
   finally{client.release();}
   phase='create-app'; const config:Config={DATABASE_URL:env.HYPERDRIVE.connectionString,SESSION_SECRET:env.SESSION_SECRET,WEB_ORIGIN:frontOrigin,OIDC_ISSUER:'https://oidc-stage-disabled.invalid',OIDC_CLIENT_ID:'vmms-stage-disabled',OIDC_REQUIRE_MFA_ASSURANCE:true,OIDC_CALLBACK_URL:frontOrigin+'/api/v1/auth/oidc/callback',OIDC_LOGOUT_CALLBACK_URL:frontOrigin+'/api/v1/auth/oidc/logout/callback',TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'staging',VMMS_DEPLOYMENT_STAGE:'staging',STAFF_MESSAGES_ENABLED:false};
   phase='fastify-init'; app=Fastify({...fastifyServerOptions(config),logger:false,routerOptions:{compile:false}});
   phase='app-registration'; await createApp(config,pool,provider,evidence,undefined,undefined,app);phase='app-ready'; await app.ready();
   if(u.pathname==='/api/v1/stage-health')return Response.json({status:'ok',runtime:'cloudflare-worker',database:'integration-restricted',rls:'unscoped-denied',transaction:'read-only-local-scope-passed',oidc:'disabled',evidence:'disabled'},{headers});
   // Request has no cookies or authorization. Real Fastify session contract
   // is exercised but no external identity provider or fixture login is exposed.
   const adapter=httpServerHandler(app.server);
   const resp=await adapter.fetch!(request,{} as never,{} as never);
   const body=await resp.text();
   const out=new Headers(headers);out.set('Content-Type','application/json; charset=utf-8');
   return new Response(body,{status:resp.status,headers:out});
  }catch(error){
   const e=error as {code?:unknown;message?:unknown};
   const state=typeof e.code==='string'&&/^[0-9A-Z_]{1,24}$/.test(e.code)?e.code:'none';
   const reason=typeof e.message==='string'&&e.message.includes('Restricted DB scope check failed')?'scope-check':typeof e.message==='string'&&/timeout/i.test(e.message)?'timeout':typeof e.message==='string'&&/unsupported|not supported/i.test(e.message)?'unsupported':'other';
   console.warn('VMMS staging API validation failed',phase,state,reason);
   return Response.json({error:{code:'STAGE_BACKEND_UNAVAILABLE',phase,state,reason}},{status:503,headers});
  }finally{
   if(app) await app.close().catch(()=>undefined);else await pool.end().catch(()=>undefined);
  }
 }
};
