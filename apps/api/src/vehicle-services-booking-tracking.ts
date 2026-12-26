import { z } from 'zod';
import { type Database,type Scope,scopeSchema,scoped } from './db.js';
import { ApiError } from './errors.js';
import { vehicleServicesTrackingSchema } from './vehicle-services-booking-contract.js';
const rowSchema=z.object({bookingReference:z.string(),status:z.enum(['open','converted','closed']),version:z.number().int().positive()}).strict();

/** Private integration read. A booking reference is never a customer authentication credential. */
export async function readVehicleServicesBookingTracking(pool:Database,configuredScope:Scope,raw:z.input<typeof vehicleServicesTrackingSchema>){
  const scope=scopeSchema.parse(configuredScope),input=vehicleServicesTrackingSchema.parse(raw);
  return scoped(pool,scope,async client=>{
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if(membership.rows[0]?.can_write!==true) throw new ApiError(403,'INTEGRATION_ACTOR_INACTIVE','The integration actor has no writable site membership.');
    const authority=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['vehicle-services.booking.tracking']);
    if(!authority.rows[0]?.snapshot) throw new ApiError(403,'INTEGRATION_GRANT_REQUIRED','The integration actor lacks tracking authority.');
    const result=await client.query(`SELECT l.external_booking_reference AS "bookingReference",r.status,r.version
      FROM vehicle_services_booking_links l JOIN service_requests r
      ON r.organisation_id=l.organisation_id AND r.site_id=l.site_id AND r.id=l.request_id
      WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.external_booking_id=$3 AND l.external_booking_reference=$4`,
      [scope.organisationId,scope.siteId,input.bookingId,input.bookingReference]);
    if(!result.rowCount) throw new ApiError(404,'BOOKING_NOT_FOUND','The booking is unavailable at this site.');
    return {...rowSchema.parse(result.rows[0]),pricing:{state:'unavailable' as const}};
  });
}
