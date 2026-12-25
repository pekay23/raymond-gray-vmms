import { z } from 'zod';
import { platformBookingSchema } from './platform-booking-envelope.js';

/** Independent v1 namespace. Intake and private tracking are registered but require dedicated configuration; pricing is not implemented. */
export const vehicleServicesBookingPaths = Object.freeze({
  intake: '/api/v1/integrations/vehicle-services/requests',
  tracking: '/api/v1/integrations/vehicle-services/requests/tracking',
  pricing: '/api/v1/integrations/vehicle-services/requests/pricing',
});

export const vehicleServicesBookingSchema = platformBookingSchema
  .omit({ sourceSystem: true, bookingReference: true })
  .extend({
    sourceSystem: z.literal('raymond-gray-vehicle-services'),
    bookingReference: z.string().regex(/^RGVS-[0-9]{5,12}$/),
  })
  .strict();

export const vehicleServicesTrackingSchema = z.object({
  bookingId: vehicleServicesBookingSchema.shape.bookingId,
  bookingReference: vehicleServicesBookingSchema.shape.bookingReference,
}).strict();

export const vehicleServicesPricingSchema = z.object({}).strict();
