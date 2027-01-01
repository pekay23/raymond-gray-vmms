import {httpServerHandler} from 'cloudflare:node';
import Fastify,{type FastifyRequest} from 'fastify';
import {createApp,fastifyServerOptions} from './routes.js';
import {makePool} from './db.js';
import {OidcClient} from './oidc-client.js';
import {verifyBackchannelLogout} from './oidc-logout.js';
import {localMigrationLedger} from './local-migration-ledger.js';
import {migrationChecksums} from './migration-checksums.js';
import type {EvidenceServices} from './evidence.js';
import {staffUiProof,staffUiProofConfig,staffUiProofPath,syntheticOidcProvider,type StaffUiProofEnv} from './staff-ui-proof-config.js';
import {cancelStaffUiProofInvitation,processStaffUiProofInvitations,readStaffUiProofInbox} from './staff-ui-proof-invitations.js';
import {authorisedScope,requireCsrf,requireRecentStaffMfa} from './identity.js';
import {uuid} from './db.js';

const disabledEvidence:EvidenceServices={store:null,scanner:null,maxUploadBytes:10*1024*1024,allowedMediaTypes:new Set(),async close(){}};
const fail=(status=503)=>Response.json({error:{code:'SYNTHETIC_UI_PROOF_UNAVAILABLE',message:'The isolated staging service is unavailable.'}},
 {status,headers:{'Cache-Control':'no-store'}});
function authFetchFor(env:StaffUiProofEnv):typeof fetch {
 return async(input,init)=>{
  const incoming=input instanceof Request?input:new Request(input,init);
  const url=new URL(incoming.url);
  if(url.origin!==new URL(staffUiProof.issuer).origin||
     !(url.pathname.startsWith('/api/auth/')||url.pathname==='/internal/v1/realm-memberships/check'
      ||/^\/internal\/v1\/vmms\/invitations(?:\/[0-9a-f-]{36}(?:\/(?:resend|cancel|synthetic-inbox))?)?$/.test(url.pathname))
     ||url.username||url.password)throw Error('Unapproved Auth destination.');
  const headers=new Headers(incoming.headers);
  headers.set('x-rg-staging-token',env.AUTH_STAGING_ACCESS_TOKEN!);
  const response=await env.AUTH_STAGE!.fetch(new Request(incoming,{headers,redirect:'manual'}));
  if(response.status>=300&&response.status<400)throw Error('Unexpected Auth redirect.');
  return response;
 };
}
export default {
 async scheduled(_event:unknown,env:StaffUiProofEnv):Promise<void>{
  // Cron removal can propagate later than a deployment. Expired/disabled
  // invocations must never open a database connection or call Auth.
  try{staffUiProofConfig(env);}catch{return;}
  try{await processStaffUiProofInvitations(env,authFetchFor(env));}
  catch{throw new Error('Isolated synthetic invitation processing failed.');}
 },
 async fetch(request:Request,env:StaffUiProofEnv):Promise<Response>{
  let config;try{config=staffUiProofConfig(env);}catch{return fail(404);}
  const path=staffUiProofPath(request);
  if(path==='deny')return fail(404);
  if(path==='asset')return env.ASSETS!.fetch(request);
  if(request.method==='POST'&&new URL(request.url).pathname.endsWith('/staff/account-provisioning-requests')){
   try{
    const body=await request.clone().json() as {email?:unknown;requestedRole?:unknown};
    if(body.email!==staffUiProof.invitationEmail||body.requestedRole!=='head-service-centre')return fail(403);
   }catch{return fail(400);}
  }
  const authFetch=authFetchFor(env);
  const pool=makePool(config.DATABASE_URL);
  let app:ReturnType<typeof Fastify>|undefined;
  try{
   const c=await pool.connect();
   try{
    await c.query('BEGIN READ ONLY');
    const boundary=(await c.query(`SELECT current_database()=$1 AS db,current_user=$2 AS role,
     NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AS restricted,
     NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,
     NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,
     NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly
     FROM pg_roles WHERE rolname=current_user`,[staffUiProof.database,staffUiProof.role])).rows[0];
    if(!boundary||Object.values(boundary).some(v=>v!==true))throw Error('Restricted database required.');
    const ledger=(await c.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows;
    if(ledger.length!==localMigrationLedger.length||ledger.some((r,i)=>r.name!==localMigrationLedger[i]||r.sha256!==migrationChecksums[r.name]))
     throw Error('Exact checksummed ledger required.');
    await c.query('ROLLBACK');
   }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
   const oidc=syntheticOidcProvider(new OidcClient(config,async(input,options)=>{
    const {body,...rest}=options;
    return authFetch(input,{...rest,...(body!==undefined?{body:body as NonNullable<RequestInit['body']>}:{})});
   }));
   app=Fastify({...fastifyServerOptions(config),trustProxy:false,logger:false,routerOptions:{compile:false}});
   await createApp(config,pool,oidc,disabledEvidence,(token,c)=>verifyBackchannelLogout(token,c,authFetch),undefined,app,authFetch);
   // Private to the bounded synthetic proof. The normal Operator-only
   // invitation-action endpoint remains unchanged.
   app.post(
    '/api/v1/sites/:siteId/staff/account-provisioning-requests/:requestId/synthetic-proof-cancel',
    async (request:FastifyRequest<{Params:{siteId:string;requestId:string}}>)=>{
     requireCsrf(request,config);
     await requireRecentStaffMfa(pool,request,config);
     const siteId=uuid.parse(request.params.siteId),id=uuid.parse(request.params.requestId);
     const scope=await authorisedScope(pool,request,siteId,true,'operator-account');
     return cancelStaffUiProofInvitation(pool,scope,id,env,authFetch);
    });
   app.post(
    '/api/v1/sites/:siteId/staff/account-provisioning-requests/:requestId/synthetic-proof-inbox',
    async (request:FastifyRequest<{Params:{siteId:string;requestId:string}}>,reply:import('fastify').FastifyReply)=>{
     requireCsrf(request,config);
     await requireRecentStaffMfa(pool,request,config);
     const siteId=uuid.parse(request.params.siteId),id=uuid.parse(request.params.requestId);
     const scope=await authorisedScope(pool,request,siteId,true,'operator-account');
     reply.header('Cache-Control','no-store');
     return readStaffUiProofInbox(pool,scope,id,env,authFetch);
    });
   await app.ready();
   const headers=new Headers(request.headers);
   // Only Cloudflare's own connection metadata is accepted for rate limiting.
   const ip=request.method==='POST'&&new URL(request.url).pathname==='/api/v1/auth/oidc/backchannel-logout'
    ?'auth-backchannel':request.headers.get('cf-connecting-ip');
   if(!ip){await app.close();return fail(403);}
   headers.set('x-vmms-verified-client-ip',ip);
   for(const h of ['x-forwarded-for','x-real-ip','forwarded'])headers.delete(h);
   const bodyAllowed=request.method!=='GET'&&request.method!=='HEAD';
   const forwarded=new Request(request.url,{method:request.method,headers,...(bodyAllowed&&request.body?{body:request.body,duplex:'half'} as RequestInit:{})});
   const response=await httpServerHandler(app.server).fetch!(forwarded,{} as never,{} as never);
   const out=new Headers(response.headers);
   out.set('Cache-Control','no-store');out.set('X-Content-Type-Options','nosniff');
   if(out.has('location')){
    const target=new URL(out.get('location')!,staffUiProof.origin);
    if(![staffUiProof.origin,new URL(staffUiProof.issuer).origin].includes(target.origin)){await app.close();return fail(502);}
   }
   const close=()=>app!.close().catch(()=>undefined);
   if(!response.body){await close();return new Response(null,{status:response.status,headers:out});}
   const reader=response.body.getReader();
   return new Response(new ReadableStream<Uint8Array>({
    async pull(controller){try{const n=await reader.read();if(n.done){controller.close();await close();}else controller.enqueue(n.value);}catch(e){controller.error(e);await close();}},
    async cancel(reason){await reader.cancel(reason).catch(()=>undefined);await close();},
   }),{status:response.status,statusText:response.statusText,headers:out});
  }catch{
   if(app)await app.close().catch(()=>undefined);else await pool.end().catch(()=>undefined);
   return fail();
  }
 }
};
