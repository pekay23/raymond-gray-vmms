import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../src/db.js';
import { createReservationSchema, createTechnicianReservation } from '../src/technician-reservations.js';

const scope={actorId:'00000000-0000-4000-8000-000000000001',
  organisationId:'00000000-0000-4000-8000-000000000002',siteId:'00000000-0000-4000-8000-000000000003'};
const input={
  commandId:'00000000-0000-4000-8000-000000000004',
  affiliationId:'00000000-0000-4000-8000-000000000005',
  workOrderId:'00000000-0000-4000-8000-000000000006',
  personId:'00000000-0000-4000-8000-000000000007',
  engagementCapacity:'independent' as const,
  startsAt:'2026-12-23T12:00:00Z',endsAt:'2026-12-23T14:00:00Z',
  payeeKind:'individual' as const,payeeReference:'payee-7',
};

test('reservation validates payee and bounded interval',()=>{
  assert.equal(createReservationSchema.parse(input).payeeKind,'individual');
  assert.equal(createReservationSchema.safeParse({...input,payeeKind:'facility'}).success,false);
  assert.equal(createReservationSchema.safeParse({...input,endsAt:input.startsAt}).success,false);
});

function fakePool(mode:'ok'|'busy'|'no-grant'|'replay',queries:string[]) {
  const client={
    async query(sql:string){
      queries.push(sql);
      if(sql.includes('lock_membership')) return {rows:[{can_write:true}],rowCount:1};
      if(sql.includes('lock_vehicle_operation_grant')) return mode==='no-grant'
        ? {rows:[],rowCount:0} : {rows:[{snapshot:{id:'grant-7',grant_revision:2}}],rowCount:1};
      if(sql.includes('FROM command_receipts')) return mode==='replay'
        ? {rows:[{fingerprint:'unused',response:{id:'prior',version:1}}],rowCount:1} : {rows:[],rowCount:0};
      if(sql.includes('FROM technician_affiliations')||sql.includes('FROM work_orders')) return {rows:[{id:'found'}],rowCount:1};
      if(sql.includes('INSERT INTO technician_reservations')&&mode==='busy') throw Object.assign(new Error('overlap'),{code:'23P01'});
      return {rows:[],rowCount:0};
    },release(){},
  };
  return {async connect(){return client}} as unknown as Database;
}

test('successful command records reservation, audit, receipt and outbox',async()=>{
  const statements:string[]=[];
  const result=await createTechnicianReservation(fakePool('ok',statements),scope,input);
  assert.equal(result.version,1);
  assert.equal(statements.at(-1),'COMMIT');
  for(const table of ['technician_reservations','domain_events','command_receipts','outbox'])
    assert.ok(statements.some(statement=>statement.includes(`INSERT INTO ${table}`)),table);
});

test('missing grant and overlapping reservation roll back',async()=>{
  for(const mode of ['no-grant','busy'] as const){
    const statements:string[]=[];
    await assert.rejects(createTechnicianReservation(fakePool(mode,statements),scope,input));
    assert.equal(statements.at(-1),'ROLLBACK');
    assert.ok(!statements.some(statement=>statement.includes('INSERT INTO domain_events')));
  }
});
