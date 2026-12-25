import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { makePool } from '../src/db.js';
import { importLegacyVehicle,reviewLegacyVehicle,readLegacyVehicles } from '../src/legacy-vehicle-archive.js';

const ownerUrl=process.env.MIGRATION_DATABASE_URL,runtimeUrl=process.env.DATABASE_URL;
test('historical vehicle archive preserves identity, scopes access and requires independent review',
 {skip:!ownerUrl||!runtimeUrl},async()=>{
 const name='vmms_legacy_'+process.pid+'_'+randomBytes(3).toString('hex');
 const owner=new pg.Pool({connectionString:ownerUrl}),au=new URL(ownerUrl!),ru=new URL(runtimeUrl!);
 au.pathname='/'+name;ru.pathname='/'+name;
 const admin=new pg.Pool({connectionString:au.toString()}),db=makePool(ru.toString());
 const org=randomUUID(),site=randomUUID(),importer=randomUUID(),reviewer=randomUUID(),outsider=randomUUID();
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 try {
  await owner.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime') THEN CREATE ROLE vmms_runtime LOGIN PASSWORD 'vmms_runtime_local_development_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS; END IF; END $$");
  await owner.query('CREATE DATABASE '+name);
  const dir=new URL('../migrations/',import.meta.url);
  for(const f of (await readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await admin.query(await readFile(new URL(f,dir),'utf8'));
  await admin.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Fixture']);
  await admin.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'LEG','Fixture']);
  for(const [n,actor] of [importer,reviewer,outsider].entries()) {
   await admin.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[actor,'legacy-'+n,'synthetic']);
   await admin.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,site]);
  }
  for(const [actor,cap] of [[importer,'legacy.vehicle.import'],[importer,'legacy.vehicle.read'],[importer,'legacy.vehicle.review'],
   [reviewer,'legacy.vehicle.read'],[reviewer,'legacy.vehicle.review']] as const)
   await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic grant',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
  const input={schemaVersion:1,sourceSystem:'raymond-gray-platform',sourceId:'old-id',bookingReference:'RGV-00001',
   createdAt:'2025-01-01T00:00:00.000Z',updatedAt:'2025-01-01T00:00:00.000Z',
   customer:{name:'Synthetic',phone:'000',email:null},vehicle:{make:'Test',model:'Test',registration:'TEST',odometer:null},
   request:{serviceType:'A1',description:'Synthetic',location:'Fixture',preferredDate:null,bookingOption:null,
    photoReferences:[],latitude:null,longitude:null},
   legacy:{status:'PAID',technicianReference:null,quotedAmount:'100',approvedAmount:null,invoiceNumber:null,paymentStatus:'PAID',notes:null}} as const;
  const key=randomUUID(),first=await importLegacyVehicle(db,scope(importer),key,input);
  assert.deepEqual(await importLegacyVehicle(db,scope(importer),key,input),first);
  await assert.rejects(()=>importLegacyVehicle(db,scope(importer),randomUUID(),input));
  await assert.rejects(()=>readLegacyVehicles(db,scope(outsider)));
  const list=await readLegacyVehicles(db,scope(reviewer),undefined,0,'00001');
  assert.equal(list.items.length,1);
  const detail=await readLegacyVehicles(db,scope(reviewer),first.id);
  assert.equal(detail.items[0].snapshot.legacy.paymentStatus,'PAID');
  await assert.rejects(()=>reviewLegacyVehicle(db,scope(importer),randomUUID(),first.id,{expectedRevision:0,requestId:null,reason:'Self review'}));
  await assert.rejects(()=>reviewLegacyVehicle(db,scope(reviewer),randomUUID(),first.id,{expectedRevision:0,requestId:randomUUID(),reason:'Missing target'}));
  const reviewed=await reviewLegacyVehicle(db,scope(reviewer),randomUUID(),first.id,{expectedRevision:0,requestId:null,reason:'No verified matching request'});
  assert.equal(reviewed.state,'unmatched');
  await assert.rejects(()=>reviewLegacyVehicle(db,scope(reviewer),randomUUID(),first.id,{expectedRevision:0,requestId:null,reason:'Stale'}));
  const requestId=randomUUID();
  await admin.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",[requestId,org,site]);
  await admin.query("INSERT INTO service_requests(id,organisation_id,site_id,version,source_channel,concern,created_by) VALUES($1,$2,$3,1,'fixture','Synthetic', $4)",
   [requestId,org,site,reviewer]);
  const linked=await reviewLegacyVehicle(db,scope(reviewer),randomUUID(),first.id,{expectedRevision:1,requestId,reason:'Matched source evidence'});
  assert.equal(linked.state,'linked');
  assert.equal(linked.revision,2);
  assert.equal((await readLegacyVehicles(db,scope(reviewer),first.id)).items[0].requestId,requestId);
  const payments=await admin.query('SELECT count(*)::int AS n FROM verified_external_payments').catch(()=>null);
  if(payments)assert.equal(payments.rows[0].n,0);
 } finally {
  await db.end();await admin.end();
  // Both scoped fixture pools are closed; avoid unnecessary forced termination and preserve any primary test failure.
  try { await owner.query('DROP DATABASE IF EXISTS '+name); } finally { await owner.end(); }
 }
});
