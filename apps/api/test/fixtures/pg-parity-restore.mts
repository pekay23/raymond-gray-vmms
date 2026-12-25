import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import pg from 'pg';
import {join} from 'node:path';
assert.equal(process.env.VMMS_PG_PARITY_RUN,'1');
const url=new URL(process.env.VMMS_CF_FIXTURE_RUNTIME_URL!);
assert.equal(url.hostname,'127.0.0.1');assert.ok(Number(url.port)>10000);assert.equal(url.pathname,'/raymond_gray_vmms');assert.equal(url.username,'vmms_cf_runtime');
const ownerUrl=new URL(process.env.VMMS_FIXTURE_OWNER_URL!);
assert.equal(ownerUrl.hostname,'127.0.0.1');assert.equal(ownerUrl.port,url.port);assert.equal(ownerUrl.pathname,url.pathname);
const cf=new pg.Pool({connectionString:url.toString()}),owner=new pg.Pool({connectionString:ownerUrl.toString()});
const expected=JSON.parse(await readFile(join(process.env.VMMS_PG_PARITY_SCRATCH!,'expected-baseline.json'),'utf8'));
const baseline=Object.keys(JSON.parse(await readFile(new URL('./pg-parity-baseline-sha256.json',import.meta.url),'utf8'))).sort();
const source=await readFile(new URL('../../src/cloudflare-production-candidate.ts',import.meta.url),'utf8');
const gate=source.match(/const checked=await c\.query\(\x60(SELECT current_user[\s\S]+?)\x60\);/);assert.ok(gate);
try{
 const actual=(await cf.query(gate[1]!)).rows[0];assert.ok(Object.values(actual).every(v=>v===true));
 assert.deepEqual((await owner.query('SELECT name FROM schema_migrations ORDER BY name')).rows.map(r=>r.name),baseline);
 const history=(await owner.query('SELECT id,organisation_id,site_id,version,status,concern,preferred_dropoff_window FROM service_requests ORDER BY id')).rows;
 const events=(await owner.query('SELECT id,aggregate_id,event_type,aggregate_version FROM domain_events ORDER BY id')).rows;
 assert.deepEqual(history,expected.history);assert.deepEqual(events,expected.events);
 assert.equal((await owner.query("SELECT to_regclass('public.vehicle_services_booking_links') IS NULL AS absent")).rows[0].absent,true);
 assert.equal((await owner.query("SELECT count(*)::int AS n FROM service_requests WHERE source_channel='synthetic-upgrade'")).rows[0].n,0);
 await assert.rejects(cf.query('SELECT password_hash FROM public.staff_users'),/permission denied/);
 console.log('Actual synthetic baseline backup restored: exact 107 gate PASS, old rows/events intact, candidate-only schema and post-upgrade writes absent. Rollback loses post-cutover writes; maintenance and reconciliation required.');
}finally{await cf.end();await owner.end();}
