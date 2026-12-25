import {httpServerHandler} from 'cloudflare:node';
import Fastify,{type FastifyInstance} from 'fastify';
import {isIP} from 'node:net';
import {createApp,fastifyServerOptions} from './routes.js';
import {makePool} from './db.js';
import {OidcClient} from './oidc-client.js';
import {verifyBackchannelLogout} from './oidc-logout.js';
import {productionConfig,type ProductionIdentityEnv} from './cloudflare-production-config.js';
import {evidencePathBlocked} from './cloudflare-ingress.js';
import type {EvidenceServices} from './evidence.js';
type Env=ProductionIdentityEnv&{HYPERDRIVE:{connectionString:string};AUTH_PRODUCTION:{fetch(request:Request):Promise<Response>};VMMS_EDGE_TOKEN:string};
const internal='https://vmms-production-api.internal';
const issuerOrigin='https://auth.raymond-gray.org';
const frontOrigin='https://vmms.raymond-gray.org';
const backchannel='/api/v1/auth/oidc/backchannel-logout';
const noStore={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const disabledEvidence:EvidenceServices={store:null,scanner:null,maxUploadBytes:10*1024*1024,allowedMediaTypes:new Set(),async close(){}};
const fail=(code:string,status=503)=>Response.json({error:{code,message:'The VMMS service is unavailable.'}},{status,headers:noStore});
async function equalSecret(candidate:string|null,secret:string|undefined){
 if(!candidate||!secret||secret.length<48)return false;
 const a=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(candidate)));
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret)));
 let equal=0;for(let i=0;i<a.length;i++)equal|=(a[i]??0)^(b[i]??0);return equal===0;
}
export default{
 async fetch(request:Request,env:Env):Promise<Response>{
  const u=new URL(request.url);
  if(u.origin!==internal||(!u.pathname.startsWith('/api/v1/')&&u.pathname!='/api/v1')||!await equalSecret(request.headers.get('x-vmms-edge-to-api'),env.VMMS_EDGE_TOKEN))return fail('VERIFIED_INGRESS_REQUIRED',403);
  const clientKey=request.headers.get('x-vmms-verified-client-ip');
  if(!clientKey||(!isIP(clientKey)&&!(clientKey==='auth-backchannel'&&u.pathname===backchannel&&request.method==='POST')))return fail('VERIFIED_INGRESS_REQUIRED',403);
  // Evidence explicitly disabled in this candidate; no storage, scanner or
  // background scan worker is configured and no acceptance can occur.
  if(evidencePathBlocked(u.pathname))return fail('EVIDENCE_FEATURE_DISABLED',503);
  let config;try{config=productionConfig(env,env.HYPERDRIVE.connectionString);}catch{return fail('PRODUCTION_CONFIG_NOT_READY');}
  const pool=makePool(env.HYPERDRIVE.connectionString);let app:FastifyInstance|undefined;
  try{
   const c=await pool.connect();
   try{
    await c.query('BEGIN READ ONLY');
    const checked=await c.query(`SELECT current_user='vmms_cf_runtime' AS role,current_database()='raymond_gray_vmms' AS db,
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) AS restricted,
      NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,
      NOT has_table_privilege(current_user,'public.staff_users','TRUNCATE') AS no_truncate_staff,
      NOT has_table_privilege(current_user,'public.work_orders','TRUNCATE') AS no_truncate_orders,
      NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,
      (SELECT count(*) FROM public.schema_migrations)=107 AS migrated,
      EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='106_service_request_visit_preferences.sql') AS exact_latest`);
    if(Object.values(checked.rows[0]??{}).length!==9||Object.values(checked.rows[0]).some(x=>x!==true))throw Error('Production ACL/schema gate failed.');
    await c.query('ROLLBACK');
   }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
   if(typeof env.AUTH_PRODUCTION?.fetch!=='function')throw Error('Auth service binding is missing.');
   const issuerFetch=async(input:string|URL,init?:RequestInit):Promise<Response>=>{
    const target=new URL(input);
    if(target.origin!==issuerOrigin||target.username||target.password)throw Error('Noncanonical Auth destination.');
    const response=await env.AUTH_PRODUCTION.fetch(new Request(target,{...init,redirect:'manual'}));
    if(response.status>=300&&response.status<400)throw Error('Auth service unexpected redirect.');
    return response;
   };
   const oidc=new OidcClient(config,async(input,options)=>{const {body,...rest}=options;return issuerFetch(input,{...rest,...(body!==undefined?{body}:{})});});
   app=Fastify({...fastifyServerOptions(config),trustProxy:false,logger:false,routerOptions:{compile:false}});
   app.addHook('onResponse',async(req,reply)=>{console.log('VMMS API',req.method,req.routeOptions.url??'unmatched',reply.statusCode,req.id);});
   app.addHook('onError',async(req,_reply,error)=>{const detail=error as {code?:unknown};const code=typeof detail.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(detail.code)?detail.code:'none';console.warn('VMMS API failure',req.id,req.routeOptions.url??'unmatched',code);});
   await createApp(config,pool,oidc,disabledEvidence,(token,c)=>verifyBackchannelLogout(token,c,issuerFetch),undefined,app);
   await app.ready();
   const headers=new Headers(request.headers);headers.delete('x-vmms-edge-to-api');
   for(const name of ['x-forwarded-for','x-real-ip','cf-connecting-ip','cf-worker','forwarded'])headers.delete(name);
   const bodyAllowed=request.method!=='GET'&&request.method!=='HEAD';
   const forwarded=new Request(request.url,{method:request.method,headers,...(bodyAllowed&&request.body?{body:request.body,duplex:'half'} as RequestInit:{})});
   const adapter=httpServerHandler(app.server);const response=await adapter.fetch!(forwarded,{} as never,{} as never);
   const out=new Headers(response.headers);out.set('Cache-Control','no-store');out.set('X-Content-Type-Options','nosniff');
   if(out.has('location')){const target=new URL(out.get('location')!,frontOrigin);if(![frontOrigin,issuerOrigin].includes(target.origin)){await app.close();return fail('OIDC_REDIRECT_INVALID',502);}}
   const close=()=>app!.close().catch(()=>undefined);
   if(!response.body){await close();return new Response(null,{status:response.status,headers:out});}
   const reader=response.body.getReader();return new Response(new ReadableStream<Uint8Array>({
    async pull(controller){try{const next=await reader.read();if(next.done){controller.close();await close();}else controller.enqueue(next.value);}catch(e){controller.error(e);await close();}},
    async cancel(reason){await reader.cancel(reason).catch(()=>undefined);await close();}
   }),{status:response.status,statusText:response.statusText,headers:out});
  }catch{
   if(app)await app.close().catch(()=>undefined);else await pool.end().catch(()=>undefined);
   return fail('VMMS_PRODUCTION_PREFLIGHT_FAILED');
  }
 }
};
