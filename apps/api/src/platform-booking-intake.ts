import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Scope } from './db.js';
import { scoped } from './db.js';
import { ApiError } from './errors.js';
import { platformBookingSchema } from './platform-booking-envelope.js';

export type PlatformBooking = z.infer<typeof platformBookingSchema>;
const mappedKind = (kind: PlatformBooking['serviceKind']) =>
  kind === 'routine-service' ? 'routine-maintenance' : ['ev-hybrid','insurer-assessment'].includes(kind) ? 'ev-assessment' : 'repair-maintenance';

export async function acceptPlatformBooking(pool: Database, scope: Scope, deliveryId: string, bodyDigest: string, booking: PlatformBooking) {
  return scoped(pool,scope,async client => {
    const membership = await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if (membership.rows[0]?.can_write !== true) throw new ApiError(403,'INTEGRATION_ACTOR_INACTIVE','The integration actor has no writable site membership.');
    const authority = await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['platform.booking.intake']);
    if (!authority.rows[0]?.snapshot) throw new ApiError(403,'INTEGRATION_GRANT_REQUIRED','The integration actor lacks current booking intake authority.');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`platform-booking:${scope.organisationId}:${scope.siteId}:${booking.bookingId}`]);
    const priorDelivery = await client.query(
      'SELECT body_sha256,external_booking_id,request_id,outcome FROM platform_vehicle_booking_deliveries WHERE organisation_id=$1 AND site_id=$2 AND delivery_id=$3',
      [scope.organisationId,scope.siteId,deliveryId]);
    if (priorDelivery.rowCount) {
      const prior = priorDelivery.rows[0];
      if (prior.body_sha256 !== bodyDigest || prior.external_booking_id !== booking.bookingId)
        throw new ApiError(409,'DELIVERY_CONFLICT','The delivery ID was already used for different content.');
      return {requestId:prior.request_id as string|null,bookingReference:booking.bookingReference,revision:booking.revision,outcome:prior.outcome as string};
    }
    const linked = await client.query(
      'SELECT request_id,external_booking_reference,service_code,applied_revision,applied_body_sha256 FROM platform_vehicle_booking_links WHERE organisation_id=$1 AND site_id=$2 AND source_system=$3 AND external_booking_id=$4 FOR UPDATE',
      [scope.organisationId,scope.siteId,'raymond-gray-platform',booking.bookingId]);
    if (linked.rowCount) {
      const current = linked.rows[0];
      if (current.external_booking_reference !== booking.bookingReference || current.service_code !== booking.serviceKind || current.applied_revision === booking.revision && current.applied_body_sha256 !== bodyDigest)
        throw new ApiError(409,'BOOKING_CONFLICT','The booking ID or revision conflicts with the original transfer.');
      const outcome = current.applied_revision === booking.revision ? 'already-applied' : 'needs-review';
      await client.query(
        'INSERT INTO platform_vehicle_booking_deliveries(organisation_id,site_id,delivery_id,source_system,external_booking_id,source_revision,body_sha256,outcome,request_id,failure_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [scope.organisationId,scope.siteId,deliveryId,'raymond-gray-platform',booking.bookingId,booking.revision,bodyDigest,outcome,current.request_id,outcome==='needs-review'?'REVISION_REVIEW_REQUIRED':null]);
      return {requestId:current.request_id as string,bookingReference:booking.bookingReference,revision:booking.revision,outcome};
    }
    const intakeOutcome = booking.serviceKind === 'routine-service' || booking.serviceKind === 'repair' ? 'created' : 'needs-review';
    const id=randomUUID();
    const linkId=randomUUID();
    await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",
      [id,scope.organisationId,scope.siteId]);
    await client.query(
      'INSERT INTO service_requests(id,organisation_id,site_id,version,request_kind,source_channel,concern,reported_contact_name,reported_contact_phone,reported_vehicle,created_by) VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)',
      [id,scope.organisationId,scope.siteId,mappedKind(booking.serviceKind),`platform:${booking.serviceKind}`,booking.concern,booking.reportedContactName,booking.reportedContactPhone,booking.reportedVehicle,scope.actorId]);
    await client.query(
      'INSERT INTO platform_vehicle_booking_links(id,organisation_id,site_id,source_system,external_booking_id,external_booking_reference,service_code,request_id,applied_revision,applied_body_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [linkId,scope.organisationId,scope.siteId,'raymond-gray-platform',booking.bookingId,booking.bookingReference,booking.serviceKind,id,booking.revision,bodyDigest]);
    await client.query(`INSERT INTO platform_vehicle_booking_reported_facts
      (organisation_id,site_id,booking_link_id,reported_vin,reported_year,reported_powertrain,
       reported_mileage_km,reported_mobility,reported_safety_risks,reported_location,reported_payer,
       reported_consent_reference,reported_consent_scope,reported_service_package,reported_attendance,
       reported_recovery_requested,reported_recovery_destination,reported_payer_type,reported_payer_name,
       reported_claim_reference,reported_preferred_date,reported_preferred_time,reported_diagnostic_equipment_requested,reported_incident_type)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
      [scope.organisationId,scope.siteId,linkId,booking.reportedVin??null,booking.reportedYear??null,
        booking.reportedPowertrain??null,booking.reportedMileageKm??null,booking.reportedMobility??null,
        booking.reportedSafetyRisks??null,booking.reportedLocation??null,booking.reportedPayer??null,
        booking.reportedConsentReference??null,booking.reportedConsentScope??null,
       booking.reportedServicePackage??null,booking.reportedAttendance??null,booking.reportedRecoveryRequested??null,
       booking.reportedRecoveryDestination??null,booking.reportedPayerType??null,booking.reportedPayerName??null,
       booking.reportedClaimReference??null,booking.reportedPreferredDate??null,booking.reportedPreferredTime??null,
       booking.reportedDiagnosticEquipmentRequested??null,booking.reportedIncidentType??null]);
    await client.query(
      "INSERT INTO platform_vehicle_booking_deliveries(organisation_id,site_id,delivery_id,source_system,external_booking_id,source_revision,body_sha256,outcome,request_id,failure_code) VALUES($1,$2,$3,'raymond-gray-platform',$4,$5,$6,$7,$8,$9)",
      [scope.organisationId,scope.siteId,deliveryId,booking.bookingId,booking.revision,bodyDigest,intakeOutcome,id,intakeOutcome==='needs-review'?'SERVICE_KIND_REVIEW_REQUIRED':null]);
    const eventId=randomUUID();
    await client.query(
      "INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,event_type,reason,previous_state,new_state) VALUES($1,$2,$3,$4,'service-request',1,$5,'platform-booking.received',$6,$7,$8)",
      [eventId,scope.organisationId,scope.siteId,id,scope.actorId,`Platform booking ${booking.bookingReference} received.`,JSON.stringify({}),JSON.stringify({id,externalBookingId:booking.bookingId,bookingReference:booking.bookingReference,revision:booking.revision})]);
    const response={requestId:id,bookingReference:booking.bookingReference,revision:booking.revision,outcome:intakeOutcome};
    await client.query(
      'INSERT INTO command_receipts(organisation_id,site_id,actor_id,command_id,fingerprint,response) VALUES($1,$2,$3,$4,$5,$6)',
      [scope.organisationId,scope.siteId,scope.actorId,deliveryId,bodyDigest,JSON.stringify(response)]);
    await client.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(),scope.organisationId,scope.siteId,eventId,JSON.stringify({eventId,aggregateId:id,aggregateType:'service-request',version:1,eventType:'platform-booking.received'})]);
    return response;
  });
}
