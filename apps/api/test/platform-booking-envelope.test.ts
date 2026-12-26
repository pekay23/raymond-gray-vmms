import assert from 'node:assert/strict';
import test from 'node:test';
import { bookingSignature, digestBookingBody, platformBookingSchema, verifyBookingDelivery } from '../src/platform-booking-envelope.js';

const body = Buffer.from(JSON.stringify({ bookingId:'book-7', bookingReference:'RGV-00007' }));
const secret = Buffer.from('integration-test-key-only');
const headers = {
  keyId:'platform-key-1',
  timestamp:'2026-12-23T12:00:00Z',
  deliveryId:'00000000-0000-4000-8000-000000000007',
  bodyDigest:digestBookingBody(body),
};
const signature = bookingSignature(secret,'POST','/api/v1/integrations/platform/vehicle-bookings',headers);

test('signed envelope binds body, path, delivery and clock', () => {
  const signed = { ...headers, signature };
  assert.equal(verifyBookingDelivery(body,signed,secret,Date.parse(headers.timestamp)),true);
  assert.equal(verifyBookingDelivery(Buffer.from('changed'),signed,secret,Date.parse(headers.timestamp)),false);
  assert.equal(verifyBookingDelivery(body,signed,secret,Date.parse(headers.timestamp)+301000),false);
  assert.equal(verifyBookingDelivery(body,signed,secret,Date.parse(headers.timestamp),'POST','/wrong'),false);
  assert.equal(verifyBookingDelivery(body,{...signed,deliveryId:'00000000-0000-4000-8000-000000000008'},secret,Date.parse(headers.timestamp)),false);
});

test('booking payload keeps stable public reference and rejects extra fields', () => {
  const valid = {sourceSystem:'raymond-gray-platform',bookingId:'book-7',bookingReference:'RGV-00007',revision:1,
    serviceKind:'repair',concern:'Engine warning',reportedContactName:null,reportedContactPhone:null,reportedVehicle:null};
  assert.equal(platformBookingSchema.parse(valid).bookingReference,'RGV-00007');
  assert.equal(platformBookingSchema.parse({...valid,bookingReference:'RGV-123456789012'}).bookingReference,'RGV-123456789012');
  assert.equal(platformBookingSchema.safeParse({...valid,bookingReference:'RGV-1234567890123'}).success,false);
  const reported=platformBookingSchema.parse({...valid,reportedServicePackage:'A1',reportedAttendance:'On-site',reportedRecoveryRequested:true,
    reportedRecoveryDestination:'Workshop',reportedPayerType:'insurer',reportedPayerName:'Synthetic',
    reportedClaimReference:'CLAIM-1',reportedPreferredDate:'2026-12-25',reportedPreferredTime:'13:30',
    reportedDiagnosticEquipmentRequested:true,reportedIncidentType:'breakdown',reportedVin:'WVWZZZ1JZXW000001',
    reportedYear:2024,reportedPowertrain:'BEV',reportedMileageKm:12000,
    reportedMobility:'immobile',reportedSafetyRisks:'Smoke reported by driver',
    reportedLocation:'Customer-reported roadside location',reportedPayer:'Insurer reported',
    reportedConsentReference:'platform-consent-1',reportedConsentScope:'Diagnostic assessment requested'});
  assert.equal(reported.reportedServicePackage,'A1');
  assert.equal(platformBookingSchema.safeParse({...valid,reportedPreferredTime:'25:00'}).success,false);
  assert.equal(reported.reportedConsentScope,'Diagnostic assessment requested');
  assert.equal(platformBookingSchema.safeParse({...valid,reportedMileageKm:-1}).success,false);
  assert.equal(platformBookingSchema.safeParse({...valid,bookingReference:'OTHER-7'}).success,false);
  assert.equal(platformBookingSchema.safeParse({...valid,authorisedRepair:true}).success,false);
});
