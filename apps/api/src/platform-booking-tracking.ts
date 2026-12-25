import { z } from 'zod';
import { type Database, type Scope, scoped } from './db.js';
import { ApiError } from './errors.js';

export const platformTrackingSchema=z.object({
  bookingId:z.string().trim().min(1).max(160),
  bookingReference:z.string().regex(/^RGV-[0-9]{5,12}$/),
}).strict();

const trackingRow=z.object({
  bookingReference:z.string(),status:z.enum(['open','converted','closed']),
  version:z.number().int().positive(),
});

/** Read only. The status describes the service request, never technical release. */
export async function readPlatformBookingTracking(pool:Database,scope:Scope,raw:z.input<typeof platformTrackingSchema>) {
  const input=platformTrackingSchema.parse(raw);
  return scoped(pool,scope,async client=>{
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if(membership.rows[0]?.can_write!==true) throw new ApiError(403,'INTEGRATION_ACTOR_INACTIVE','The integration actor has no writable site membership.');
    const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['platform.booking.tracking']);
    if(!grant.rows[0]?.snapshot) throw new ApiError(403,'INTEGRATION_GRANT_REQUIRED','The integration actor lacks tracking authority.');
    const result=await client.query(`SELECT l.external_booking_reference AS "bookingReference",r.status,r.version
      FROM platform_vehicle_booking_links l JOIN service_requests r
        ON r.organisation_id=l.organisation_id AND r.site_id=l.site_id AND r.id=l.request_id
      WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.source_system='raymond-gray-platform'
        AND l.external_booking_id=$3 AND l.external_booking_reference=$4`,
      [scope.organisationId,scope.siteId,input.bookingId,input.bookingReference]);
    if(!result.rowCount) throw new ApiError(404,'BOOKING_NOT_FOUND','The booking is unavailable at this site.');
    const row=trackingRow.parse(result.rows[0]);
    return {...row,pricing:{state:'unavailable' as const}};
  });
}
