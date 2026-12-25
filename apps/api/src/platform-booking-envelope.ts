import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const platformBookingSchema = z.object({
  sourceSystem: z.literal('raymond-gray-platform'),
  bookingId: z.string().trim().min(1).max(160),
  bookingReference: z.string().regex(/^RGV-[0-9]{5,12}$/),
  revision: z.number().int().positive(),
  serviceKind: z.enum(['routine-service','repair','diagnostics','roadside','recovery','inspection','ev-hybrid','workshop','insurer-assessment']),
  concern: z.string().trim().min(1).max(4000),
  reportedContactName: z.string().trim().min(1).max(160).nullable(),
  reportedContactPhone: z.string().trim().min(1).max(80).nullable(),
  reportedVehicle: z.string().trim().max(500).nullable(),
  reportedServicePackage:z.enum(['A1','A2','B1','B2']).nullable().optional(),
  reportedAttendance:z.string().trim().max(160).nullable().optional(),
  reportedRecoveryRequested:z.boolean().nullable().optional(),
  reportedRecoveryDestination:z.string().trim().max(500).nullable().optional(),
  reportedPayerType:z.string().trim().max(80).nullable().optional(),
  reportedPayerName:z.string().trim().max(500).nullable().optional(),
  reportedClaimReference:z.string().trim().max(160).nullable().optional(),
  reportedPreferredDate:z.iso.date().nullable().optional(),
  reportedPreferredTime:z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable().optional(),
  reportedDiagnosticEquipmentRequested:z.boolean().nullable().optional(),
  reportedIncidentType:z.string().trim().max(80).nullable().optional(),
  reportedVin: z.string().trim().max(32).nullable().optional(),
  reportedYear: z.number().int().min(1886).max(2200).nullable().optional(),
  reportedPowertrain: z.string().trim().max(80).nullable().optional(),
  reportedMileageKm: z.number().int().min(0).max(10000000).nullable().optional(),
  reportedMobility: z.enum(['mobile','immobile','unknown']).nullable().optional(),
  reportedSafetyRisks: z.string().trim().max(2000).nullable().optional(),
  reportedLocation: z.string().trim().max(500).nullable().optional(),
  reportedPayer: z.string().trim().max(500).nullable().optional(),
  reportedConsentReference: z.string().trim().max(160).nullable().optional(),
  reportedConsentScope: z.string().trim().max(500).nullable().optional(),
}).strict();

export const deliveryHeadersSchema = z.object({
  keyId: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
  timestamp: z.iso.datetime({ offset: true }),
  deliveryId: z.uuid(),
  bodyDigest: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type DeliveryHeaders = z.infer<typeof deliveryHeadersSchema>;

export function digestBookingBody(rawBody: Uint8Array): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

export function bookingSignature(secret: Uint8Array, method: string, path: string, headers: Omit<DeliveryHeaders,'signature'>): string {
  const canonical = [method.toUpperCase(), path, headers.timestamp, headers.deliveryId, headers.bodyDigest].join('\n');
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

/** Authentication only. Durable replay protection and tenant mapping belong to the intake transaction. */
export function verifyBookingDelivery(
  rawBody: Uint8Array,
  rawHeaders: DeliveryHeaders,
  secret: Uint8Array,
  nowMs: number,
  method = 'POST',
  path = '/api/v1/integrations/platform/vehicle-bookings',
) {
  const headers = deliveryHeadersSchema.parse(rawHeaders);
  if (!Number.isFinite(nowMs) || Math.abs(nowMs - Date.parse(headers.timestamp)) > 5 * 60 * 1000) return false;
  if (digestBookingBody(rawBody) !== headers.bodyDigest) return false;
  const expected = Buffer.from(bookingSignature(secret, method, path, headers), 'hex');
  const supplied = Buffer.from(headers.signature, 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
