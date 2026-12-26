import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../src/db.js';
import { listPlatformBookingTransfers } from '../src/platform-booking-transfers.js';

const scope={
  actorId:'00000000-0000-4000-8000-000000000001',
  organisationId:'00000000-0000-4000-8000-000000000002',
  siteId:'00000000-0000-4000-8000-000000000003',
};
const readId='00000000-0000-4000-8000-000000000004';

test('scoped review list audits the result and limits records',async()=>{
  const queries:{sql:string;params:unknown[]}[]=[];
  const client={async query(sql:string,params:unknown[]=[]){
    queries.push({sql,params});
    if(sql.includes('lock_membership'))return {rows:[{can_write:true}],rowCount:1};
    if(sql.includes('AS denied'))return {rows:[{denied:false}],rowCount:1};
    if(sql.includes('staff_role_placements p JOIN'))return {rows:[{id:'allowed'}],rowCount:1};
    if(sql.includes('FROM platform_vehicle_booking_deliveries d')&&sql.includes('count(*)'))return {rows:[{count:1}],rowCount:1};
    if(sql.includes('FROM platform_vehicle_booking_deliveries d'))return {rows:[{
      deliveryId:'00000000-0000-4000-8000-000000000005',
      bookingReference:'RGV-00025',sourceRevision:2,outcome:'needs-review',
      failureCode:'REVISION_REVIEW_REQUIRED',receivedAt:new Date('2026-12-23T12:00:00Z'),
      requestId:'00000000-0000-4000-8000-000000000006',
    }],rowCount:1};
    return {rows:[],rowCount:0};
  },release(){}};
  const pool={async connect(){return client}} as unknown as Database;
  const result=await listPlatformBookingTransfers(pool,scope,readId);
  assert.equal(result.items[0]?.bookingReference,'RGV-00025');
  assert.equal(result.totalCount,1);
  const list=queries.find(x=>x.sql.includes('ORDER BY d.received_at'));
  assert.deepEqual(list?.params,[scope.organisationId,scope.siteId,0]);
  assert.ok(list?.sql.includes("d.outcome IN ('needs-review','rejected')"));
  assert.ok(queries.some(x=>x.sql.includes('INSERT INTO public.sensitive_read_events')));
});

test('invalid page is rejected before database use',async()=>{
  const pool={async connect(){throw new Error('unexpected connection')}} as unknown as Database;
  await assert.rejects(listPlatformBookingTransfers(pool,scope,readId,'all',0));
});
