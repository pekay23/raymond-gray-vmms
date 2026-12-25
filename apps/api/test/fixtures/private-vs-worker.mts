// LOCAL PROOF ONLY. Never included in any production or staging entrypoint/config.
import {WorkerEntrypoint} from 'cloudflare:workers';
import {httpServerHandler} from 'cloudflare:node';
import Fastify from 'fastify';
import {z} from 'zod';
import browserDefault from '../../src/cloudflare-production-candidate.js';
import {makePool} from '../../src/db.js';
import type {Config} from '../../src/config.js';
import {ApiError} from '../../src/errors.js';
import {registerVehicleServicesBookingRoutes} from '../../src/vehicle-services-booking-routes.js';
import {vehicleServicesBookingPaths as paths} from '../../src/vehicle-services-booking-contract.js';
// Existing default ingress is the exact recovered adapter, unmodified.
export default browserDefault;
const origin='https://vmms-vehicle-services.internal';
const headers=['content-type','x-vehicle-services-key-id','x-vehicle-services-timestamp','x-vehicle-services-delivery-id','x-vehicle-services-body-sha256','x-vehicle-services-signature'];
type Env={VMMS_PRIVATE_VS_LOCAL_PROOF?:string;VMMS_PRIVATE_VS_FIXTURE_CONFIG?:string;HYPERDRIVE:{connectionString:string}};
const errorResponse=(status:number,code:string)=>Response.json({error:{code,message:'Vehicle Services transfer unavailable.'}},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class VehicleServicesPrivate extends WorkerEntrypoint<Env>{
 async fetch(request:Request):Promise<Response>{
  const url=new URL(request.url);
  if(url.origin!==origin||url.username||url.password||url.search||url.hash||request.method!=='POST'||(url.pathname!==paths.intake&&url.pathname!==paths.tracking))return errorResponse(404,'NOT_FOUND');
  if(this.env.VMMS_PRIVATE_VS_LOCAL_PROOF!=='true'||!this.env.VMMS_PRIVATE_VS_FIXTURE_CONFIG||!this.env.HYPERDRIVE?.connectionString)return errorResponse(503,'LOCAL_PROOF_DISABLED');
  let config:Config;
  try{
   const raw=JSON.parse(this.env.VMMS_PRIVATE_VS_FIXTURE_CONFIG) as Config;
   if(raw.NODE_ENV!=='test'||raw.DATABASE_URL!==''||!raw.VEHICLE_SERVICES_INTAKE_KEY_ID?.startsWith('synthetic-')||!raw.VEHICLE_SERVICES_INTAKE_HMAC_SECRET?.startsWith('synthetic-'))return errorResponse(503,'LOCAL_PROOF_DISABLED');
   config={...raw,DATABASE_URL:this.env.HYPERDRIVE.connectionString};
  }catch{return errorResponse(503,'LOCAL_PROOF_DISABLED');}
  // Separate capability, no browser or Platform token, cookies, IP, or arbitrary paths forwarded.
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
   const checked=await pool.query("SELECT current_user='vmms_cf_runtime' AS expected, NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole) AS restricted, NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner FROM pg_roles WHERE rolname=current_user");
   if(Object.values(checked.rows[0]??{}).length!==3||!Object.values(checked.rows[0]).every(x=>x===true))return errorResponse(503,'LOCAL_ROLE_NOT_READY');
   // Exactly these two route handlers perform the existing HMAC, scope, grant and transaction validation.
   registerVehicleServicesBookingRoutes(app,pool,config);
   await app.ready();
   const forwarded=new Request(request.url,{method:'POST',headers:allowed,body:request.body,duplex:'half'} as RequestInit);
   const response=await httpServerHandler(app.server).fetch!(forwarded,{} as never,{} as never);
   const output=await response.arrayBuffer();
   const safe=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/json'});
   return new Response(output,{status:response.status,headers:safe});
  }catch{return errorResponse(503,'LOCAL_PRIVATE_INTEGRATION_FAILED');}
  finally{await app.close().catch(()=>undefined);await pool.end().catch(()=>undefined);}
 }
}