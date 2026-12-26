// Existing staging API candidate; named integration remains disabled in release configuration.
import {WorkerEntrypoint} from 'cloudflare:workers';
import {httpServerHandler} from 'cloudflare:node';
import Fastify from 'fastify';
import {z} from 'zod';
import readOnlyStageDefault from './cloudflare-staging-default.js';
import {makePool} from './db.js';
import type {Config} from './config.js';
import {ApiError} from './errors.js';
import {registerVehicleServicesBookingRoutes} from './vehicle-services-booking-routes.js';
import {vehicleServicesBookingPaths as paths} from './vehicle-services-booking-contract.js';
import {authorizeVmmsFixture,type VmmsFixtureEnv} from './stage-fixture-write-policy.js';
import expectedMigrations from './cloudflare-stage-expected-migrations.json';
// Reviewed provenance-preserving parameterized read-only default remains the default export.
export default readOnlyStageDefault;
const origin='https://vmms-vehicle-services.internal';
const headers=['content-type','x-vehicle-services-key-id','x-vehicle-services-timestamp','x-vehicle-services-delivery-id','x-vehicle-services-body-sha256','x-vehicle-services-signature'];
const dedicated=z.object({
 VEHICLE_SERVICES_INTAKE_KEY_ID:z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
 VEHICLE_SERVICES_INTAKE_HMAC_SECRET:z.string().min(32),
 VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:z.uuid(),
 VEHICLE_SERVICES_INTAKE_SITE_ID:z.uuid(),
 VEHICLE_SERVICES_INTAKE_ACTOR_ID:z.uuid(),
});
type Env=z.input<typeof dedicated>&VmmsFixtureEnv&{VMMS_STAGE_VEHICLE_SERVICES_ENABLED?:string;HYPERDRIVE_VEHICLE_SERVICES_STAGE:{connectionString:string};SESSION_SECRET:string;PLATFORM_BOOKING_KEY_ID?:string;PLATFORM_BOOKING_HMAC_SECRET?:string;PLATFORM_BOOKING_ACTOR_ID?:string};
const errorResponse=(status:number,code:string)=>Response.json({error:{code,message:'Vehicle Services transfer unavailable.'}},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class VehicleServicesPrivate extends WorkerEntrypoint<Env>{
 async fetch(request:Request):Promise<Response>{
  const url=new URL(request.url);
  if(url.origin!==origin||url.username||url.password||url.search||url.hash||request.method!=='POST'||(url.pathname!==paths.intake&&url.pathname!==paths.tracking))return errorResponse(404,'NOT_FOUND');
  if(this.env.VMMS_STAGE_VEHICLE_SERVICES_ENABLED!=='true'||!this.env.HYPERDRIVE_VEHICLE_SERVICES_STAGE?.connectionString||!this.env.SESSION_SECRET||this.env.SESSION_SECRET.length<48)return errorResponse(503,'STAGE_PRIVATE_DISABLED');
  const fixture=await authorizeVmmsFixture(request,this.env);
  if(!fixture)return errorResponse(404,'NOT_FOUND');
  request=fixture;
  const identity=dedicated.safeParse(this.env);
  if(!identity.success)return errorResponse(503,'STAGE_PRIVATE_DISABLED');
  // Keep stage browser/OIDC unavailable. The only registered routes are the existing signed integration handlers.
  const frontOrigin='https://raymond-gray-vmms-staging.mazisiparkes.workers.dev';
  const config:Config={DATABASE_URL:this.env.HYPERDRIVE_VEHICLE_SERVICES_STAGE.connectionString,SESSION_SECRET:this.env.SESSION_SECRET,WEB_ORIGIN:frontOrigin,OIDC_ISSUER:'https://oidc-stage-disabled.invalid',OIDC_CLIENT_ID:'vmms-stage-disabled',OIDC_REQUIRE_MFA_ASSURANCE:true,OIDC_CALLBACK_URL:frontOrigin+'/api/v1/auth/oidc/callback',OIDC_LOGOUT_CALLBACK_URL:frontOrigin+'/api/v1/auth/oidc/logout/callback',TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'staging',VMMS_DEPLOYMENT_STAGE:'staging',STAFF_MESSAGES_ENABLED:false,...identity.data,
    ...(this.env.PLATFORM_BOOKING_KEY_ID?{PLATFORM_BOOKING_KEY_ID:this.env.PLATFORM_BOOKING_KEY_ID}:{}),...(this.env.PLATFORM_BOOKING_HMAC_SECRET?{PLATFORM_BOOKING_HMAC_SECRET:this.env.PLATFORM_BOOKING_HMAC_SECRET}:{}),...(this.env.PLATFORM_BOOKING_ACTOR_ID?{PLATFORM_BOOKING_ACTOR_ID:this.env.PLATFORM_BOOKING_ACTOR_ID}:{})};
  const allowed=new Headers();
  for(const name of headers){const value=request.headers.get(name);if(value!==null)allowed.set(name,value);}
  const pool=makePool(config.DATABASE_URL);
  const app=Fastify({logger:false,trustProxy:false,routerOptions:{compile:false},bodyLimit:16*1024,requestTimeout:15000});
  app.setErrorHandler((error,_request,reply)=>{
   if(error instanceof ApiError)return reply.code(error.status).send({error:{code:error.code,message:error.message}});
   if(error instanceof z.ZodError)return reply.code(400).send({error:{code:'VALIDATION',message:'Invalid transfer.'}});
   if(error instanceof Error&&'statusCode' in error&&typeof error.statusCode==='number'&&error.statusCode>=400&&error.statusCode<500)return reply.code(error.statusCode).send({error:{code:'INVALID_REQUEST',message:'Invalid transfer.'}});
   return reply.code(500).send({error:{code:'INTERNAL',message:'The transfer could not be completed.'}});
  });
  try{
   // Newly reviewed named stage gate only; never relax original default or production gate.
   const client=await pool.connect();
   try{
    await client.query('BEGIN READ ONLY');
    const checked=await client.query("SELECT current_user='vmms_runtime' AS role,current_database()='raymond_gray_vmms' AS db,NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) AS restricted,NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,NOT has_schema_privilege(current_user,'public','CREATE') AS no_create,NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,NOT has_table_privilege(current_user,'public.staff_users','TRUNCATE') AS no_truncate,NOT EXISTS(SELECT 1 FROM public.staff_users) AS no_unscoped_staff,NOT EXISTS(SELECT 1 FROM public.work_orders) AS no_unscoped_work,(SELECT array_agg(name ORDER BY name) FROM public.schema_migrations)=$1::text[] AS exact_count,EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='375_vehicle_services_intake.sql') AS latest,current_setting('transaction_read_only')='on' AS read_only",[expectedMigrations]);
    if(Object.values(checked.rows[0]??{}).length!==12||!Object.values(checked.rows[0]).every(x=>x===true))return errorResponse(503,'STAGE_PRIVATE_SCHEMA_NOT_READY');
   }finally{await client.query('ROLLBACK').catch(()=>undefined);client.release();}
   registerVehicleServicesBookingRoutes(app,pool,config);
   await app.ready();
   const forwarded=new Request(request.url,{method:'POST',headers:allowed,body:request.body,duplex:'half'} as RequestInit);
   const response=await httpServerHandler(app.server).fetch!(forwarded,{} as never,{} as never);
   const output=await response.arrayBuffer();
   const safe=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/json'});
   return new Response(output,{status:response.status,headers:safe});
  }catch{return errorResponse(503,'STAGE_PRIVATE_INTEGRATION_FAILED');}
  finally{await app.close().catch(()=>undefined);await pool.end().catch(()=>undefined);}
 }
}