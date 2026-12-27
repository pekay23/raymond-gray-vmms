import type { FastifyInstance,FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Database,Scope } from './db.js';
import { ApiError } from './errors.js';
import { deliveryHeadersSchema,verifyBookingDelivery } from './platform-booking-envelope.js';
import { vehicleServicesBookingPaths,vehicleServicesBookingSchema,vehicleServicesTrackingSchema,vehicleServicesPricingSchema } from './vehicle-services-booking-contract.js';
import { acceptVehicleServicesBooking } from './vehicle-services-booking-intake.js';
import { readPublishedVehicleRates } from './vehicle-service-rates.js';
import { readVehicleServicesBookingTracking } from './vehicle-services-booking-tracking.js';

const integrationConfigSchema=z.object({
  keyId:z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),secret:z.string().min(32),
  organisationId:z.uuid(),siteId:z.uuid(),actorId:z.uuid(),
});
function identity(config:Config){
  const parsed=integrationConfigSchema.safeParse({
    keyId:config.VEHICLE_SERVICES_INTAKE_KEY_ID,secret:config.VEHICLE_SERVICES_INTAKE_HMAC_SECRET,
    organisationId:config.VEHICLE_SERVICES_INTAKE_ORGANISATION_ID,siteId:config.VEHICLE_SERVICES_INTAKE_SITE_ID,actorId:config.VEHICLE_SERVICES_INTAKE_ACTOR_ID,
  });
  if(!parsed.success) throw new ApiError(404,'FEATURE_UNAVAILABLE','Vehicle Services integration is not configured.');
  const value=parsed.data;
  if(value.keyId===config.PLATFORM_BOOKING_KEY_ID||value.secret===config.PLATFORM_BOOKING_HMAC_SECRET||value.actorId===config.PLATFORM_BOOKING_ACTOR_ID)
    throw new ApiError(404,'FEATURE_UNAVAILABLE','Vehicle Services integration requires a separate service identity.');
  const scope:Scope={organisationId:value.organisationId,siteId:value.siteId,actorId:value.actorId};
  return {keyId:value.keyId,secret:value.secret,scope};
}

function authenticatedPayload(request:FastifyRequest,config:Config,path:string,maxBase64:number){
  const service=identity(config);
  const invalid=()=>new ApiError(401,'INVALID_TRANSFER','The Vehicle Services transfer could not be authenticated.');
  if(request.url!==path) throw invalid();
  const envelope=z.object({payloadBase64:z.base64().max(maxBase64)}).strict().safeParse(request.body);
  if(!envelope.success) throw new ApiError(400,'INVALID_BOOKING','The transfer body is invalid.');
  const raw=Buffer.from(envelope.data.payloadBase64,'base64');
  if(raw.toString('base64')!==envelope.data.payloadBase64) throw new ApiError(400,'INVALID_BOOKING','The transfer body is invalid.');
  const headers=deliveryHeadersSchema.safeParse({
    keyId:request.headers['x-vehicle-services-key-id'],timestamp:request.headers['x-vehicle-services-timestamp'],
    deliveryId:request.headers['x-vehicle-services-delivery-id'],bodyDigest:request.headers['x-vehicle-services-body-sha256'],
    signature:request.headers['x-vehicle-services-signature'],
  });
  if(!headers.success||headers.data.keyId!==service.keyId||
     !verifyBookingDelivery(raw,headers.data,Buffer.from(service.secret),Date.now(),'POST',path)) throw invalid();
  let decoded:unknown;
  try { decoded=JSON.parse(raw.toString('utf8')); } catch { throw new ApiError(400,'INVALID_BOOKING','The transfer body is invalid.'); }
  return {scope:service.scope,headers:headers.data,decoded};
}

/** Private server-to-server endpoints only. Customer facade must independently verify booking-bound entitlement before calling tracking. */
export function registerVehicleServicesBookingRoutes(app:FastifyInstance,pool:Database,config:Config){
  const paths=vehicleServicesBookingPaths;
  app.post(paths.intake,{bodyLimit:16*1024,logLevel:'silent'},async(request,reply)=>{
    const {scope,headers,decoded}=authenticatedPayload(request,config,paths.intake,12000);
    const result=await acceptVehicleServicesBooking(pool,scope,headers.deliveryId,headers.bodyDigest,vehicleServicesBookingSchema.parse(decoded));
    return reply.header('Cache-Control','no-store').code(result.outcome==='created'?201:200).send(result);
  });
  app.post(paths.pricing,{bodyLimit:2048,logLevel:'silent'},async(request,reply)=>{
    const {scope,decoded}=authenticatedPayload(request,config,paths.pricing,1000);
    vehicleServicesPricingSchema.parse(decoded);
    const result=await readPublishedVehicleRates(pool,scope,'vehicle-services');
    return reply.header('Cache-Control','no-store').send(result);
  });
  app.post(paths.tracking,{bodyLimit:4096,logLevel:'silent'},async(request,reply)=>{
    const {scope,decoded}=authenticatedPayload(request,config,paths.tracking,3000);
    const result=await readVehicleServicesBookingTracking(pool,scope,vehicleServicesTrackingSchema.parse(decoded));
    return reply.header('Cache-Control','no-store').send(result);
  });
}
