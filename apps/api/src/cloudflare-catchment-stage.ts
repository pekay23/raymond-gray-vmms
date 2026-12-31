import Fastify from 'fastify';
import {z} from 'zod';
import type {Config} from './config.js';
import {makePool} from './db.js';
import {ApiError} from './errors.js';
import {deliveryHeadersSchema,verifyBookingDelivery} from './platform-booking-envelope.js';
import {localMigrationLedger} from './local-migration-ledger.js';
import {migrationChecksums} from './migration-checksums.js';
import {registerVehicleServicesCatchmentRoutes} from './vehicle-services-catchment-routes.js';
import {vehicleServicesCatchmentV2Paths,vehicleServicesCatchmentV2PrivatePaths} from './vehicle-services-catchment-contract.js';

/** Private synthetic proof only. No production configuration or public fallback. */
export const catchmentStageFixture={
 origin:'https://raymond-gray-vmms-employee-stage.workers.dev',
 organisationId:'c02b4b5b-8b6f-4a31-8c09-1c81a9000001',
 siteId:'c02b4b5b-8b6f-4a31-8c09-1c81a9000002',
 actorId:'c02b4b5b-8b6f-4a31-8c09-1c81a9000003',
 customerSubject:'rg-catchment-pilot-customer-20261231',
 vehicleReference:'rg-catchment-pilot-vehicle-20261231',
 externalRequestId:'c02b4b5b-8b6f-4a31-8c09-1c81a9000004',
 keyId:'rg-catchment-pilot-v2',
} as const;
export type CatchmentStageEnv={
 EMPLOYEE_STAGE_DB?:{connectionString:string};
 VMMS_CATCHMENT_STAGE_ENABLED?:string;
 VMMS_CATCHMENT_STAGE_FROM?:string;
 VMMS_CATCHMENT_STAGE_UNTIL?:string;
 VMMS_CATCHMENT_STAGE_HMAC_SECRET?:string;
};
const paths=new Set<string>([...Object.values(vehicleServicesCatchmentV2Paths),...Object.values(vehicleServicesCatchmentV2PrivatePaths)]);
const unavailable=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
const failure=()=>Response.json({error:{code:'STAGING_UNAVAILABLE',message:'Synthetic staging is unavailable.'}},
 {status:503,headers:{'Cache-Control':'no-store'}});
export function catchmentStageWindow(env:CatchmentStageEnv,now=Date.now()){
 const from=Date.parse(env.VMMS_CATCHMENT_STAGE_FROM??''),until=Date.parse(env.VMMS_CATCHMENT_STAGE_UNTIL??'');
 return env.VMMS_CATCHMENT_STAGE_ENABLED==='synthetic-only'&&Number.isFinite(from)&&Number.isFinite(until)&&
   from<=now&&now<until&&until-from<=30*60*1000&&!!env.EMPLOYEE_STAGE_DB?.connectionString&&
   typeof env.VMMS_CATCHMENT_STAGE_HMAC_SECRET==='string'&&env.VMMS_CATCHMENT_STAGE_HMAC_SECRET.length>=32;
}
/** Reject everything except the exact signed synthetic transfer. Authentication remains in the owning route. */
export async function prepareCatchmentStageRequest(request:Request,env:CatchmentStageEnv,now=Date.now()){
 if(!catchmentStageWindow(env,now)||request.method!=='POST')return null;
 const url=new URL(request.url);
 if(url.origin!==catchmentStageFixture.origin||url.search||!paths.has(url.pathname)||
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')return null;
 const reader=request.body?.getReader();if(!reader)return null;
 const chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;
   if(size>16384){await reader.cancel();return null;}chunks.push(part.value);}
 }catch{return null;}
 const bytes=Buffer.concat(chunks);
 let body:unknown;try{body=JSON.parse(bytes.toString('utf8'));}catch{return null;}
 if(!body||typeof body!=='object'||Array.isArray(body))return null;
 const fields=body as Record<string,unknown>;
 if(url.pathname===vehicleServicesCatchmentV2PrivatePaths.zone){
  if(Object.keys(fields).length!==1||fields.contractVersion!==2)return null;
 }else if(fields.customerSubject!==catchmentStageFixture.customerSubject||
   fields.externalRequestId!==catchmentStageFixture.externalRequestId||
   (url.pathname===vehicleServicesCatchmentV2Paths.submission&&fields.vehicleReference!==catchmentStageFixture.vehicleReference))return null;
 return {path:url.pathname,headers:Object.fromEntries(request.headers),bytes};
}

export async function receiveSyntheticCatchment(request:Request,env:CatchmentStageEnv):Promise<Response>{
 const prepared=await prepareCatchmentStageRequest(request,env);
 if(!prepared)return unavailable();
 // Authenticate before touching the budget or database. The owning route verifies again.
 const h=prepared.headers;
 const signed=deliveryHeadersSchema.safeParse({keyId:h['x-vehicle-services-key-id'],timestamp:h['x-vehicle-services-timestamp'],
  deliveryId:h['x-vehicle-services-delivery-id'],bodyDigest:h['x-vehicle-services-body-sha256'],signature:h['x-vehicle-services-signature']});
 if(!signed.success||signed.data.keyId!==catchmentStageFixture.keyId||
   !verifyBookingDelivery(prepared.bytes,signed.data,Buffer.from(env.VMMS_CATCHMENT_STAGE_HMAC_SECRET!),Date.now(),'POST',prepared.path))
   return new Response(null,{status:401,headers:{'Cache-Control':'no-store'}});
 const pool=makePool(env.EMPLOYEE_STAGE_DB!.connectionString);
 const app=Fastify({logger:false,bodyLimit:16384});
 try{
  const client=await pool.connect();
  try{
   await client.query('BEGIN READ ONLY');
   const guard=await client.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
    current_user='vmms_employee_stage_worker' AS role,
    NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication) AS restricted,
    NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,
    NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
     WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND r.rolname<>'vmms_staff_account_worker') AS limited_membership,
    NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
    has_function_privilege(current_user,'public.lock_catchment_grant(text)','EXECUTE') AND
    has_function_privilege(current_user,'public.claim_catchment_stage_call()','EXECUTE') AND
    NOT has_table_privilege(current_user,'public.catchment_stage_call_budget','INSERT,UPDATE,DELETE,TRUNCATE') AS grant_check,
    (SELECT count(*)=3 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class
      WHERE oid IN (to_regclass('public.catchment_v2_requests'),to_regclass('public.catchment_v2_deliveries'),
        to_regclass('public.service_catchment_cases'))) AS forced_rls
    FROM pg_roles WHERE rolname=current_user`);
   if(!guard.rows[0]||Object.values(guard.rows[0]).some(v=>v!==true))throw Error('Boundary');
   const ledger=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows;
   if(ledger.length!==localMigrationLedger.length||ledger.some((v,i)=>v.name!==localMigrationLedger[i]||v.sha256!==migrationChecksums[v.name]))throw Error('Ledger');
   await client.query('ROLLBACK');
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  const budget=await pool.query('SELECT public.claim_catchment_stage_call() AS allowed');
  if(budget.rows[0]?.allowed!==true)return new Response(null,{status:429,headers:{'Cache-Control':'no-store'}});
  const config={
   NODE_ENV:'staging',CATCHMENT_V2_ENABLED:'true',CATCHMENT_V2_CONTRACT_CONFIRMED:'true',
   CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED:'true',CATCHMENT_V2_ORGANISATION_ID:catchmentStageFixture.organisationId,
   CATCHMENT_V2_SITE_ID:catchmentStageFixture.siteId,CATCHMENT_V2_ACTOR_ID:catchmentStageFixture.actorId,
   CATCHMENT_V2_KEYS:JSON.stringify([{id:catchmentStageFixture.keyId,secret:env.VMMS_CATCHMENT_STAGE_HMAC_SECRET,
    from:env.VMMS_CATCHMENT_STAGE_FROM,until:env.VMMS_CATCHMENT_STAGE_UNTIL}]),
  } as Config;
  app.setErrorHandler((error,_req,reply)=>{
   if(error instanceof ApiError)return reply.code(error.status).send({error:{code:error.code,message:error.message}});
   if(error instanceof z.ZodError||(error instanceof Error&&'statusCode' in error&&typeof error.statusCode==='number'&&error.statusCode<500))
    return reply.code(400).send({error:{code:'INVALID_REQUEST',message:'Invalid transfer.'}});
   return reply.code(503).send({error:{code:'STAGING_UNAVAILABLE',message:'Synthetic staging is unavailable.'}});
  });
  registerVehicleServicesCatchmentRoutes(app,pool,config);
  // Workerd's Node HTTP adapter is required there. Fastify injection uses a
  // Node ServerResponse constructor that Workerd does not emulate.
  if((globalThis as {WebSocketPair?:unknown}).WebSocketPair){
   const {httpServerHandler}=await import('cloudflare:node');
   await app.ready();
   const forwarded=new Request(catchmentStageFixture.origin+prepared.path,{method:'POST',
    headers:prepared.headers,body:new Uint8Array(prepared.bytes)});
   const response=await httpServerHandler(app.server).fetch!(forwarded,{} as never,{} as never);
   return new Response(await response.arrayBuffer(),{status:response.status,headers:{
    'content-type':response.headers.get('content-type')??'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }
  const result=await app.inject({method:'POST',url:prepared.path,headers:prepared.headers,payload:prepared.bytes});
  return new Response(result.rawPayload,{status:result.statusCode,headers:{
   'content-type':String(result.headers['content-type']??'application/json'),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch{return failure();}
 finally{await app.close().catch(()=>undefined);await pool.end().catch(()=>undefined);}
}
