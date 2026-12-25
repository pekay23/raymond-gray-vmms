import assert from 'node:assert/strict';
import test from 'node:test';
import { platformBookingSchema } from '../src/platform-booking-envelope.js';
import {
  vehicleServicesBookingPaths,
  vehicleServicesBookingSchema,
  vehicleServicesTrackingSchema,
  vehicleServicesPricingSchema,
} from '../src/vehicle-services-booking-contract.js';
import { vehicleServicesBookingReference } from '../src/vehicle-services-booking-intake.js';

const booking = {
  sourceSystem: 'raymond-gray-vehicle-services',
  bookingId: 'synthetic-vs-1',
  revision: 1,
  serviceKind: 'repair',
  concern: 'Synthetic service request',
  reportedContactName: null,
  reportedContactPhone: null,
  reportedVehicle: null,
};

test('direct request contract isolates source and reference from the legacy contract', () => {
  assert.deepEqual(vehicleServicesBookingSchema.parse(booking), booking);
  assert.equal(vehicleServicesBookingSchema.safeParse({...booking, sourceSystem:'raymond-gray-platform'}).success,false);
  assert.equal(vehicleServicesBookingSchema.safeParse({...booking, bookingReference:'RGV-00001'}).success,false);
  assert.equal(vehicleServicesBookingSchema.safeParse({...booking, bookingReference:'RGVS-000000000001'}).success,false);
  assert.equal(vehicleServicesBookingSchema.safeParse({...booking, authorisedRepair:true}).success,false);
  assert.equal(vehicleServicesBookingSchema.safeParse({...booking, revision:0}).success,false);
  assert.equal(platformBookingSchema.safeParse(booking).success,false);
  assert.equal(platformBookingSchema.safeParse({...booking,sourceSystem:'raymond-gray-platform',bookingReference:'RGV-00001'}).success,true);
});

test('optional reported contact email is trimmed, validated, case-preserving and source-specific', () => {
  const email='Vmms-Email-Leak-Probe+Unit@EXAMPLE.invalid';
  assert.equal(vehicleServicesBookingSchema.parse({...booking,reportedContactEmail:'  '+email+'  '}).reportedContactEmail,email);
  assert.equal(vehicleServicesBookingSchema.parse({...booking,reportedContactEmail:null}).reportedContactEmail,null);
  assert.equal(Object.hasOwn(vehicleServicesBookingSchema.parse(booking),'reportedContactEmail'),false);
  for(const value of ['', '   ', 'not-an-email', 'a'.repeat(250)+'@example.invalid', 42, {email}]) {
    assert.equal(vehicleServicesBookingSchema.safeParse({...booking,reportedContactEmail:value}).success,false);
  }
  assert.equal(platformBookingSchema.safeParse({...booking,sourceSystem:'raymond-gray-platform',bookingReference:'RGV-00001',reportedContactEmail:email}).success,false);
  assert.equal(vehicleServicesTrackingSchema.safeParse({bookingId:booking.bookingId,bookingReference:'RGVS-00001',reportedContactEmail:email}).success,false);
});

test('VMMS generates a stable RGVS reference from booking identity', () => {
  const reference=vehicleServicesBookingReference(booking.bookingId);
  assert.match(reference,/^RGVS-[0-9]{12}$/);
  assert.equal(vehicleServicesBookingReference(booking.bookingId),reference);
  assert.notEqual(vehicleServicesBookingReference('synthetic-vs-2'),reference);
  // Actual deterministic synthetic collision pair; persistence must fail closed.
  assert.equal(vehicleServicesBookingReference('synthetic-collision-577348'),'RGVS-302012501592');
  assert.equal(vehicleServicesBookingReference('synthetic-collision-2073543'),'RGVS-302012501592');
});

test('tracking requires exactly the source-specific booking identity; pricing is empty input only', () => {
  const tracking = { bookingId: booking.bookingId, bookingReference: 'RGVS-00001' };
  assert.deepEqual(vehicleServicesTrackingSchema.parse(tracking), tracking);
  assert.equal(vehicleServicesTrackingSchema.safeParse({...tracking,bookingReference:'RGV-00001'}).success,false);
  assert.equal(vehicleServicesTrackingSchema.safeParse({...tracking,organisationId:'untrusted'}).success,false);
  assert.equal(vehicleServicesTrackingSchema.safeParse({bookingReference:tracking.bookingReference}).success,false);
  assert.deepEqual(vehicleServicesPricingSchema.parse({}), {});
  assert.equal(vehicleServicesPricingSchema.safeParse({includeDrafts:true}).success,false);
  assert.equal(new Set(Object.values(vehicleServicesBookingPaths)).size,3);
  assert.ok(Object.values(vehicleServicesBookingPaths).every(path=>path.startsWith('/api/v1/integrations/vehicle-services/')));
});
