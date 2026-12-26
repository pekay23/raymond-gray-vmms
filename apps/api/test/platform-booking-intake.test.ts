import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../src/db.js';
import { acceptPlatformBooking } from '../src/platform-booking-intake.js';

const scope = {
  actorId:'00000000-0000-4000-8000-000000000001',
  organisationId:'00000000-0000-4000-8000-000000000002',
  siteId:'00000000-0000-4000-8000-000000000003',
};
const booking = {
  sourceSystem:'raymond-gray-platform' as const,bookingId:'platform-row-12',bookingReference:'RGV-00012',
  revision:1,serviceKind:'roadside' as const,concern:'Stranded vehicle',reportedContactName:null,
  reportedContactPhone:null,reportedVehicle:'Reported VIN',
};
const digest='a'.repeat(64);

test('new booking writes request, source mapping, event, receipt and outbox together', async () => {
  const statements:string[] = [];
  const client = {
    async query(sql:string) {
      statements.push(sql);
      if(sql.includes('lock_membership')) return {rows:[{can_write:true}],rowCount:1};
      if(sql.includes('lock_vehicle_operation_grant')) return {rows:[{snapshot:{id:'grant',grant_revision:1}}],rowCount:1};
      return {rows:[],rowCount:0};
    },
    release() {},
  };
  const pool={async connect(){return client}} as unknown as Database;
  const result=await acceptPlatformBooking(pool,scope,'00000000-0000-4000-8000-000000000004',digest,booking);
  assert.equal(result.bookingReference,'RGV-00012');
  assert.equal(result.outcome,'needs-review');
  assert.equal(statements[0],'BEGIN');
  assert.equal(statements.at(-1),'COMMIT');
  for(const table of ['aggregate_roots','service_requests','platform_vehicle_booking_links',
    'platform_vehicle_booking_reported_facts','platform_vehicle_booking_deliveries','domain_events','command_receipts','outbox'])
    assert.ok(statements.some(statement=>statement.includes(`INSERT INTO ${table}`)),table);
});

test('inactive integration actor cannot create a request', async () => {
  const statements:string[]=[];
  const client={async query(sql:string){statements.push(sql);return {rows:[],rowCount:0}},release(){}};
  const pool={async connect(){return client}} as unknown as Database;
  await assert.rejects(acceptPlatformBooking(pool,scope,'00000000-0000-4000-8000-000000000004',digest,booking));
  assert.equal(statements.at(-1),'ROLLBACK');
  assert.ok(!statements.some(statement=>statement.includes('INSERT INTO service_requests')));
});

test('same delivery retry returns the original request without a second insert', async () => {
  const statements:string[]=[];
  const priorId='00000000-0000-4000-8000-000000000099';
  const client={
    async query(sql:string){
      statements.push(sql);
      if(sql.includes('lock_membership')) return {rows:[{can_write:true}],rowCount:1};
      if(sql.includes('lock_vehicle_operation_grant')) return {rows:[{snapshot:{id:'grant',grant_revision:1}}],rowCount:1};
      if(sql.includes('FROM platform_vehicle_booking_deliveries')) return {
        rows:[{body_sha256:digest,external_booking_id:booking.bookingId,request_id:priorId,outcome:'created'}],rowCount:1,
      };
      return {rows:[],rowCount:0};
    },release(){},
  };
  const pool={async connect(){return client}} as unknown as Database;
  const response=await acceptPlatformBooking(pool,scope,'00000000-0000-4000-8000-000000000004',digest,booking);
  assert.equal(response.requestId,priorId);
  assert.equal(response.outcome,'created');
  assert.ok(!statements.some(statement=>statement.includes('INSERT INTO')));
});
