import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import type { Config } from '../src/config.js';
import type { Database } from '../src/db.js';
import { ApiError } from '../src/errors.js';
import { bookingSignature, digestBookingBody } from '../src/platform-booking-envelope.js';
import { vehicleServicesBookingPaths as paths } from '../src/vehicle-services-booking-contract.js';
import { registerVehicleServicesBookingRoutes } from '../src/vehicle-services-booking-routes.js';

const secret = 'synthetic-vehicle-services-secret-123456';
const config = {
  VEHICLE_SERVICES_INTAKE_KEY_ID:'synthetic', VEHICLE_SERVICES_INTAKE_HMAC_SECRET:secret,
  VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:randomUUID(), VEHICLE_SERVICES_INTAKE_SITE_ID:randomUUID(),
  VEHICLE_SERVICES_INTAKE_ACTOR_ID:randomUUID(),
} as Config;

function headers(body: string, path: string = paths.pricing) {
  const fields = { keyId:'synthetic', timestamp:new Date().toISOString(), deliveryId:randomUUID(),
    bodyDigest:digestBookingBody(Buffer.from(body)) };
  return { 'x-vehicle-services-key-id':fields.keyId, 'x-vehicle-services-timestamp':fields.timestamp,
    'x-vehicle-services-delivery-id':fields.deliveryId, 'x-vehicle-services-body-sha256':fields.bodyDigest,
    'x-vehicle-services-signature':bookingSignature(Buffer.from(secret),'POST',path,fields) };
}

test('direct pricing requires a route-bound signature and its own current grant', async () => {
  const calls: { sql:string; values:unknown[] }[] = [];
  let allowed = false;
  const client = {
    async query(sql:string, values:unknown[] = []) {
      calls.push({sql,values});
      if (sql.includes('lock_membership')) return {rows:[{can_write:true}]};
      if (sql.includes('lock_vehicle_rate_grant')) return {rows:[{g:allowed ? {id:randomUUID()} : null}]};
      if (sql.includes('FROM service_rate_card_versions')) return {rows:[{service:'repair-callout',attendanceMinor:'40000'}],rowCount:1};
      return {rows:[],rowCount:0};
    },
    release() {},
  };
  const db = { async connect() { return client; } } as unknown as Database;
  const app = Fastify();
  app.setErrorHandler((error,_request,reply) => reply.code(error instanceof ApiError ? error.status : 400).send({error:error instanceof Error ? error.message : "Invalid request"}));
  registerVehicleServicesBookingRoutes(app,db,config);
  const payload = {payloadBase64:Buffer.from('{}').toString('base64')};
  try {
    const invalid = await app.inject({method:'POST',url:paths.pricing,headers:headers('{}',paths.tracking),payload});
    assert.equal(invalid.statusCode,401);
    assert.equal(calls.length,0);
    const denied = await app.inject({method:'POST',url:paths.pricing,headers:headers('{}'),payload});
    assert.equal(denied.statusCode,403);
    assert.ok(calls.some(c=>c.values.includes('vehicle-services.pricing.read')));
    assert.ok(!calls.some(c=>c.sql.includes('FROM service_rate_card_versions')));
    allowed = true;
    const ok = await app.inject({method:'POST',url:paths.pricing,headers:headers('{}'),payload});
    assert.equal(ok.statusCode,200);
    assert.equal(ok.headers['cache-control'],'no-store');
    assert.equal(ok.json().available,true);
    assert.ok(calls.some(c=>c.sql.includes('d.public_visible') && c.sql.includes("v.state='approved'")));
    assert.ok(calls.some(c=>c.sql.includes('sensitive_read_events')));
    const extra = '{"includeDrafts":true}';
    const invalidBody = await app.inject({method:'POST',url:paths.pricing,headers:headers(extra),
      payload:{payloadBase64:Buffer.from(extra).toString('base64')}});
    assert.equal(invalidBody.statusCode,400);
  } finally { await app.close(); }
});
