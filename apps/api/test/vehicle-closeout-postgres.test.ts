import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,readdir } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { makePool } from '../src/db.js';
import { signVehicleTechnicalCompletion } from '../src/vehicle-closeout-commands.js';

const ownerUrl=process.env.MIGRATION_DATABASE_URL;
const runtimeUrl=process.env.DATABASE_URL;
const canRun=Boolean(ownerUrl&&runtimeUrl);
const ids={org:randomUUID(),site:randomUUID(),staff:randomUUID(),customer:randomUUID(),
  vehicle:randomUUID(),visit:randomUUID(),order:randomUUID(),grant:randomUUID()};
const databaseName=`vmms_closeout_${process.pid}_${randomBytes(3).toString('hex')}`;
const root=canRun?new pg.Pool({connectionString:ownerUrl}):null;
const adminUrl=canRun?new URL(ownerUrl!):null, scopedUrl=canRun?new URL(runtimeUrl!):null;
if(adminUrl)adminUrl.pathname='/'+databaseName;
if(scopedUrl)scopedUrl.pathname='/'+databaseName;
const owner=adminUrl?new pg.Pool({connectionString:adminUrl.toString()}):null;
const runtime=scopedUrl?makePool(scopedUrl.toString()):null;
const scope={actorId:ids.staff,organisationId:ids.org,siteId:ids.site};

before(async()=>{
  if(!owner||!root)return;
  await root.query(`CREATE DATABASE ${databaseName}`);
  const directory=new URL('../migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(n=>n.endsWith('.sql')).sort())
    await owner.query(await readFile(new URL(file,directory),'utf8'));
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[ids.org,'Synthetic closeout test']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[ids.site,ids.org,'CLOSEOUT','Synthetic closeout site']);
  await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',
    [ids.staff,`closeout-${ids.staff}`,'Synthetic supervisor','test']);
  await owner.query('INSERT INTO memberships(user_id,site_id,can_write,active) VALUES($1,$2,true,true)',[ids.staff,ids.site]);
  await owner.query('INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,$3,$4,$5)',
    [ids.customer,ids.org,'Synthetic client','000','synthetic@example.invalid']);
  await owner.query('INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [ids.vehicle,ids.org,ids.customer,'1HGCM82633A004352','TEST','Test','Vehicle']);
  await owner.query('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',
    [ids.visit,ids.org,ids.site,ids.vehicle]);
  await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order')",
    [ids.order,ids.org,ids.site]);
  await owner.query('INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km) VALUES($1,$2,$3,$4,$5,$6,$7,0)',
    [ids.order,ids.org,ids.site,ids.visit,ids.customer,ids.vehicle,`TEST-${ids.order}`]);
  await owner.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,'work-order.complete-technical',1,$4,'Synthetic grant only',clock_timestamp()-interval '1 minute')`,
    [ids.grant,ids.org,ids.site,ids.staff]);
});
after(async()=>{
  if(!root)return;
  await owner?.end();await runtime?.end();
  // Scoped pools have closed; a regular drop avoids late connection termination errors.
  try { await root.query(`DROP DATABASE IF EXISTS ${databaseName}`); } finally { await root.end(); }
});
test('G3 rejects stale version and absent technical policy without a decision', {skip:!canRun},async()=>{
  const policyId=randomUUID();
  await assert.rejects(signVehicleTechnicalCompletion(runtime!,scope,randomUUID(),ids.order,
    {expectedVersion:2,policyId,reason:'Synthetic test'}),error=>{assert.equal((error as {code?:string}).code,'STALE_VERSION');return true;});
  await assert.rejects(signVehicleTechnicalCompletion(runtime!,scope,randomUUID(),ids.order,
    {expectedVersion:1,policyId,reason:'Synthetic test'}),error=>{assert.equal((error as {code?:string}).code,'CLOSEOUT_POLICY_REQUIRED');return true;});
  const decisions=await owner!.query('SELECT count(*)::int AS total FROM vehicle_technical_completion_decisions WHERE work_order_id=$1',[ids.order]);
  assert.equal(decisions.rows[0].total,0);
});
