import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Database, type Scope, scopeSchema, scoped } from './db.js';
import { ApiError } from './errors.js';
import { vehicleServicesBookingSchema } from './vehicle-services-booking-contract.js';
type Booking = z.infer<typeof vehicleServicesBookingSchema>;
type Outcome = 'created'|'already-applied'|'needs-review';
/** Stable public reference; generated only after the scoped booking identity is accepted. */
export function vehicleServicesBookingReference(bookingId:string) {
  const digits=BigInt(`0x${createHash('sha256').update(bookingId).digest('hex').slice(0, 12)}`)%1000000000000n;
  return `RGVS-${digits.toString().padStart(12,'0')}`;
}

/** Internal only: caller must authenticate the dedicated envelope and map its configured site/actor.
 * The private route calls this boundary only after authentication. Scope requires explicit current membership and grant. */
export async function acceptVehicleServicesBooking(pool:Database, configuredScope:Scope, deliveryId:string, bodyDigest:string, input:Booking) {
  const scope=scopeSchema.parse(configuredScope);
  const delivery=z.uuid().parse(deliveryId);
  const digest=z.string().regex(/^[a-f0-9]{64}$/).parse(bodyDigest);
  const booking=vehicleServicesBookingSchema.parse(input);
  return scoped(pool,scope,async client=>{
    const {organisationId,siteId,actorId}=scope;
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[actorId,siteId]);
    if(membership.rows[0]?.can_write!==true) throw new ApiError(403,'INTEGRATION_ACTOR_INACTIVE','The integration actor has no writable site membership.');
    const authority=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['vehicle-services.booking.intake']);
    if(!authority.rows[0]?.snapshot) throw new ApiError(403,'INTEGRATION_GRANT_REQUIRED','The integration actor lacks current booking intake authority.');
    const bookingReference=vehicleServicesBookingReference(booking.bookingId);
    const keys=[`delivery:${delivery}`,`booking:${booking.bookingId}`,`reference:${bookingReference}`].sort();
    for(const key of keys) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`vehicle-services:${organisationId}:${siteId}:${key}`]);
    const prior=await client.query(`SELECT d.body_sha256,d.external_booking_id,d.outcome,l.request_id,l.external_booking_reference,d.source_revision
      FROM vehicle_services_booking_deliveries d JOIN vehicle_services_booking_links l USING(organisation_id,site_id,external_booking_id)
      WHERE d.organisation_id=$1 AND d.site_id=$2 AND d.delivery_id=$3`,[organisationId,siteId,delivery]);
    const response=(requestId:string,outcome:Outcome)=>({requestId,bookingReference,revision:booking.revision,outcome});
    if(prior.rowCount){
      const row=prior.rows[0];
      if(row.body_sha256!==digest||row.external_booking_id!==booking.bookingId||row.external_booking_reference!==bookingReference||row.source_revision!==booking.revision)
        throw new ApiError(409,'DELIVERY_CONFLICT','The delivery ID was already used for different content.');
      return response(row.request_id,row.outcome);
    }
    const byReference=await client.query('SELECT external_booking_id FROM vehicle_services_booking_links WHERE organisation_id=$1 AND site_id=$2 AND external_booking_reference=$3',[organisationId,siteId,bookingReference]);
    if(byReference.rowCount&&byReference.rows[0].external_booking_id!==booking.bookingId)
      throw new ApiError(409,'BOOKING_CONFLICT','The booking reference belongs to a different request.');
    const linked=await client.query('SELECT request_id,external_booking_reference,service_code,applied_revision,applied_body_sha256 FROM vehicle_services_booking_links WHERE organisation_id=$1 AND site_id=$2 AND external_booking_id=$3',[organisationId,siteId,booking.bookingId]);
    const insertReceipt=async(outcome:Outcome)=>client.query(
      'INSERT INTO vehicle_services_booking_deliveries(organisation_id,site_id,delivery_id,external_booking_id,source_revision,body_sha256,outcome) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [organisationId,siteId,delivery,booking.bookingId,booking.revision,digest,outcome]);
    if(linked.rowCount){
      const current=linked.rows[0];
      const priorRevision=await client.query('SELECT body_sha256 FROM vehicle_services_booking_deliveries WHERE organisation_id=$1 AND site_id=$2 AND external_booking_id=$3 AND source_revision=$4 LIMIT 1',[organisationId,siteId,booking.bookingId,booking.revision]);
      if(current.external_booking_reference!==bookingReference||current.service_code!==booking.serviceKind||
         (priorRevision.rowCount&&priorRevision.rows[0].body_sha256!==digest)||
         (current.applied_revision===booking.revision&&current.applied_body_sha256!==digest))
        throw new ApiError(409,'BOOKING_CONFLICT','The booking ID or revision conflicts with the original transfer.');
      const outcome:Outcome=current.applied_revision===booking.revision?'already-applied':'needs-review';
      await insertReceipt(outcome);
      return response(current.request_id,outcome);
    }
    const initialOutcome:Outcome=['routine-service','repair'].includes(booking.serviceKind)?'created':'needs-review';
    const requestId=randomUUID();
    const linkId=randomUUID();
    const mappedKind=booking.serviceKind==='routine-service'?'routine-maintenance':['ev-hybrid','insurer-assessment'].includes(booking.serviceKind)?'ev-assessment':'repair-maintenance';
    // Optional email remains only in tenant-scoped immutable reported_facts; never in service request events, outbox, or responses.
    const {sourceSystem,bookingId,revision,serviceKind,concern,reportedContactName,reportedContactPhone,reportedVehicle,...reportedFacts}=booking;
    await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",[requestId,organisationId,siteId]);
    await client.query('INSERT INTO service_requests(id,organisation_id,site_id,version,request_kind,source_channel,concern,reported_contact_name,reported_contact_phone,reported_vehicle,created_by) VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)',
      [requestId,organisationId,siteId,mappedKind,`vehicle-services:${serviceKind}`,concern,reportedContactName,reportedContactPhone,reportedVehicle,actorId]);
    await client.query('INSERT INTO vehicle_services_booking_links(id,organisation_id,site_id,external_booking_id,external_booking_reference,service_code,request_id,applied_revision,applied_body_sha256,reported_facts) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [linkId,organisationId,siteId,bookingId,bookingReference,serviceKind,requestId,revision,digest,JSON.stringify(reportedFacts)]);
    await insertReceipt(initialOutcome);
    const eventId=randomUUID();
    await client.query("INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,event_type,reason,previous_state,new_state) VALUES($1,$2,$3,$4,'service-request',1,$5,'vehicle-services-booking.received',$6,$7,$8)",
      [eventId,organisationId,siteId,requestId,actorId,'Vehicle Services booking received.',JSON.stringify({}),JSON.stringify({id:requestId,sourceSystem,externalBookingId:bookingId,bookingReference,revision})]);
    await client.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(),organisationId,siteId,eventId,JSON.stringify({eventId,aggregateId:requestId,aggregateType:'service-request',version:1,eventType:'vehicle-services-booking.received'})]);
    return response(requestId,initialOutcome);
  });
}
