import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';
import {join} from 'node:path';
import {vehicleServicesBookingReference} from '../../src/vehicle-services-booking-intake.js';
import {makePool,scoped} from '../../src/db.js';
import {createServiceRequest,readServiceRequest,serviceRequestInputSchema} from '../../src/service-requests.js';
import {acceptVehicleServicesBooking} from '../../src/vehicle-services-booking-intake.js';
import {digestBookingBody,bookingSignature} from '../../src/platform-booking-envelope.js';
import {createApp} from '../../src/routes.js';
import type {Config} from '../../src/config.js';
import {vehicleServicesBookingPaths as paths} from '../../src/vehicle-services-booking-contract.js';
const ownerUrl=new URL(process.env.VMMS_FIXTURE_OWNER_URL!);
const runtimeUrl=new URL(process.env.VMMS_CF_FIXTURE_RUNTIME_URL!);
assert.ok(ownerUrl.hostname==='127.0.0.1'&&runtimeUrl.hostname==='127.0.0.1');
assert.equal(ownerUrl.port,runtimeUrl.port);assert.ok(Number(ownerUrl.port)>10000);
assert.equal(ownerUrl.pathname,'/raymond_gray_vmms');assert.equal(runtimeUrl.pathname,ownerUrl.pathname);
assert.equal(ownerUrl.username,'fixture_owner');assert.equal(runtimeUrl.username,'vmms_cf_runtime');
assert.match(runtimeUrl.password,/^[a-f0-9]{48}$/);
const owner=new pg.Pool({connectionString:ownerUrl.toString()});
const cf=makePool(runtimeUrl.toString());
const root=new URL('../../migrations/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('./pg-parity-baseline-sha256.json',import.meta.url),'utf8')) as Record<string,string>;
const baseline=Object.keys(manifest).sort();
const scratch=process.env.VMMS_PG_PARITY_SCRATCH!;
assert.equal(process.env.VMMS_PG_PARITY_RUN,'1');
const all=(await readdir(root)).filter(n=>n.endsWith('.sql')).sort();
assert.equal(baseline.length,107);assert.equal(all.length,170);assert.deepEqual(all.slice(0,107),baseline);
for(const n of baseline)assert.equal(createHash('sha256').update(await readFile(new URL(n,root))).digest('hex'),manifest[n],n);
console.log('Exact immutable 107 baseline migration files match recorded SHA-256 manifest; 63 ordered additions.');
const org=randomUUID(),site=randomUUID(),otherOrg=randomUUID(),otherSite=randomUUID(),actor=randomUUID(),otherActor=randomUUID(),serviceActor=randomUUID();
const scope={organisationId:org,siteId:site,actorId:actor};
const foreign={organisationId:otherOrg,siteId:otherSite,actorId:otherActor};
const sourceScope={...scope,actorId:serviceActor};
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
async function acl() {
 const rows=(await owner.query(grantQuery)).rows;
 assert.ok(rows.length>0);for(const row of rows){
  assert.equal(row.is_grantable,false);
  assert.ok(['SELECT','INSERT','UPDATE','DELETE','USAGE','EXECUTE','REFERENCES'].includes(row.privilege_type),row.privilege_type);
  assert.ok(!/password_hash|TRUNCATE|GRANT OPTION|ON ALL|TO PUBLIC|CREATE ON SCHEMA|ALTER ROLE/i.test(row.statement));
 }
 return [...new Set(rows.map(r=>r.statement as string))];
}
async function apply(names:string[]) {
 const c=await owner.connect();
 try{
  await c.query("SELECT pg_advisory_lock(hashtextextended('vmms-schema-migration',0))");
  for(const n of names){
   await c.query('BEGIN');
   try{await c.query(await readFile(new URL(n,root),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);await c.query('COMMIT');}
   catch(e){await c.query('ROLLBACK');throw new Error('migration failed '+n,{cause:e});}
  }
 }finally{await c.query("SELECT pg_advisory_unlock(hashtextextended('vmms-schema-migration',0))");c.release();}
}
const exactAdapter=await readFile(new URL('../../src/cloudflare-production-candidate.ts',import.meta.url),'utf8');
const gate=exactAdapter.match(/const checked=await c\.query\(\x60(SELECT current_user[\s\S]+?)\x60\);/);
assert.ok(gate);const gateSQL=gate[1]!;
async function productionGate(){const c=await cf.connect();try{await c.query('BEGIN READ ONLY');const row=(await c.query(gateSQL)).rows[0];assert.equal(Object.values(row).length,9);return row;}finally{await c.query('ROLLBACK');c.release();}}
async function restricted() {
 const r=(await cf.query("SELECT current_user AS role,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(r,{role:'vmms_cf_runtime',rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false});
 assert.equal((await cf.query("SELECT count(*)::int AS n FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)")).rows[0].n,0);
 const rights=(await cf.query("SELECT has_schema_privilege(current_user,'public','CREATE') AS create,has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS hash,has_table_privilege(current_user,'public.staff_users','TRUNCATE') AS trunc")).rows[0];
 assert.deepEqual(rights,{create:false,hash:false,trunc:false});
 await assert.rejects(cf.query('SELECT password_hash FROM public.staff_users LIMIT 1'),/permission denied/);
 await assert.rejects(cf.query('TRUNCATE public.staff_users'),/permission denied/);
}
try{
 const version=Number((await owner.query("SELECT current_setting('server_version_num') AS version")).rows[0].version);assert.equal(Math.floor(version/10000),Number(process.env.VMMS_PG_PARITY_EXPECTED_MAJOR));console.log('Actual PostgreSQL major '+Math.floor(version/10000));
 assert.equal((await owner.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 await owner.query("CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD '"+runtimeUrl.password+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 await apply(baseline);
 const old=await acl();
 for(const sql of old)await owner.query(sql);
 await owner.query('GRANT SELECT ON TABLE public.schema_migrations TO vmms_cf_runtime');
 await restricted();
 assert.ok(Object.values(await productionGate()).every(x=>x===true));
 console.log('Exact historical production 107 gate PASS; restricted synthetic baseline ACL statements '+old.length);
 await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2),($3,$4)',[org,'Synthetic org A',otherOrg,'Synthetic org B']);
 await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4),($5,$6,$7,$8)',[site,org,'A','Synthetic site A',otherSite,otherOrg,'B','Synthetic site B']);
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4),($5,$6,$7,$4),($8,$9,$10,$4)',[actor,'synthetic-historical','Synthetic historical','not-a-credential',otherActor,'synthetic-foreign','Synthetic foreign',serviceActor,'synthetic-service','Synthetic service']);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true),($3,$4,true),($5,$2,true)',[actor,site,otherActor,otherSite,serviceActor]);
 const historical=await createServiceRequest(cf,scope,randomUUID(),serviceRequestInputSchema.parse({sourceChannel:'synthetic-baseline',concern:'Historical request retained',preferredDropoffWindow:'Synthetic weekday'}));
 const foreignHistorical=await createServiceRequest(cf,foreign,randomUUID(),serviceRequestInputSchema.parse({sourceChannel:'synthetic-baseline',concern:'Foreign request retained'}));
 const history=async()=> (await owner.query('SELECT id,organisation_id,site_id,version,status,concern,preferred_dropoff_window FROM service_requests WHERE id=ANY($1::uuid[]) ORDER BY id',[[historical.id,foreignHistorical.id]])).rows;
 const events=async()=> (await owner.query('SELECT id,aggregate_id,event_type,aggregate_version FROM domain_events WHERE aggregate_id=ANY($1::uuid[]) ORDER BY id',[[historical.id,foreignHistorical.id]])).rows;
 const initialHistory=await history(),initialEvents=await events();
 const {execFileSync}=await import('node:child_process');
 const containerName=process.env.VMMS_FIXTURE_CONTAINER!;
 assert.match(containerName,/^[a-f0-9]{64}$/);
 const baselineDump=execFileSync('docker',[...(process.env.VMMS_PG_PARITY_DOCKER_CONTEXT==='orbstack'?['--context','orbstack']:[]),'exec',containerName,'pg_dump','-U','fixture_owner','-d','raymond_gray_vmms','-Fc'],{maxBuffer:16*1024*1024});
 assert.ok(baselineDump.length>1000);
 await writeFile(join(scratch,'baseline.synthetic.dump'),baselineDump);
 await writeFile(join(scratch,'expected-baseline.json'),JSON.stringify({history:initialHistory,events:initialEvents}));
 console.log('Captured exact synthetic 107-state backup before upgrade, no live data.');

 assert.equal(initialHistory.length,2);assert.equal(initialEvents.length,2);
 await apply(all.slice(107));
 assert.deepEqual(await history(),initialHistory);assert.deepEqual(await events(),initialEvents);
 const after=await acl();const added=after.filter(x=>!old.includes(x));const removed=old.filter(x=>!after.includes(x));
 console.log('Applied exact 63 pending migrations; history and events intact; explicit ACL delta '+added.length+' additions, '+removed.length+' removals');
 assert.equal(removed.length,0,'Existing privileges revoked: requires explicit ACL review');
 assert.equal(old.length,244);assert.equal(after.length,464);assert.equal(added.length,220);
 const expectedDelta=(await readFile(new URL('./acl-delta-output.sql',import.meta.url),'utf8')).split('\n').filter(x=>x.startsWith('GRANT ')).sort();assert.deepEqual([...added].sort(),expectedDelta,'Parity ACL delta must exactly match reviewed synthetic delta.');
 const gateAfter=await productionGate();assert.equal(gateAfter.migrated,false);assert.equal(gateAfter.exact_latest,true);
 assert.ok(Object.entries(gateAfter).filter(([key])=>key!=='migrated').every(([,v])=>v===true));
 console.log('Exact unchanged 107 production gate correctly FAILS CLOSED after 170 migration upgrade');
 const booking={sourceSystem:'raymond-gray-vehicle-services' as const,bookingId:'synthetic-upgrade-booking',revision:1,serviceKind:'repair' as const,concern:'Synthetic after upgrade',reportedContactName:null,reportedContactPhone:null,reportedVehicle:null,reportedServicePackage:'A1' as const};
 const raw=Buffer.from(JSON.stringify(booking)),digest=digestBookingBody(raw);const delivery=randomUUID();
 await assert.rejects(acceptVehicleServicesBooking(cf,sourceScope,delivery,digest,booking));
 for(const sql of added)await owner.query(sql);
 await restricted();
 const current=(await owner.query('SELECT name FROM schema_migrations ORDER BY name')).rows.map(r=>r.name);
 assert.deepEqual(current,all);

 console.log('Explicit review-only ACL delta applied in synthetic database; no membership or blanket grants');
 await assert.rejects(acceptVehicleServicesBooking(cf,sourceScope,delivery,digest,booking),/lacks current booking intake authority/);
 await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.intake',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,serviceActor]);
 const first=await acceptVehicleServicesBooking(cf,sourceScope,delivery,digest,booking);assert.equal(first.outcome,'created');assert.equal(first.bookingReference,vehicleServicesBookingReference(booking.bookingId));
 assert.deepEqual(await acceptVehicleServicesBooking(cf,sourceScope,delivery,digest,booking),first);
 assert.equal(await scoped(cf,foreign,async c=>(await c.query('SELECT request_id FROM vehicle_services_booking_links')).rowCount),0);
 const currentStaff=await createServiceRequest(cf,scope,randomUUID(),serviceRequestInputSchema.parse({sourceChannel:'synthetic-upgrade',concern:'New ordinary request'}));
 assert.equal((await readServiceRequest(cf,scope,currentStaff.id,randomUUID())).concern,'New ordinary request');
 assert.equal((await readServiceRequest(cf,scope,historical.id,randomUUID())).concern,'Historical request retained');
 await assert.rejects(readServiceRequest(cf,foreign,historical.id,randomUUID()),/not found/i);
 const config:Config={DATABASE_URL:runtimeUrl.toString(),SESSION_SECRET:'synthetic-upgrade-fixture-session-secret',WEB_ORIGIN:'http://127.0.0.1:5173',OIDC_ISSUER:'http://localhost:8080/realms/synthetic',OIDC_CLIENT_ID:'synthetic-upgrade',OIDC_REQUIRE_MFA_ASSURANCE:false,OIDC_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/callback',OIDC_LOGOUT_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/logout/callback',TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'test',STAFF_MESSAGES_ENABLED:false,VEHICLE_SERVICES_INTAKE_KEY_ID:'synthetic-upgrade-key',VEHICLE_SERVICES_INTAKE_HMAC_SECRET:'synthetic-upgrade-fixture-direct-key-secret',VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:org,VEHICLE_SERVICES_INTAKE_SITE_ID:site,VEHICLE_SERVICES_INTAKE_ACTOR_ID:serviceActor};
 const app=await createApp(config,makePool(runtimeUrl.toString()),undefined,{store:null,scanner:null,maxUploadBytes:1024,allowedMediaTypes:new Set(),close:async()=>{}});
 const sign=(body:unknown,path:string)=>{const bytes=Buffer.from(JSON.stringify(body));const detail={keyId:config.VEHICLE_SERVICES_INTAKE_KEY_ID!,timestamp:new Date().toISOString(),deliveryId:randomUUID(),bodyDigest:digestBookingBody(bytes)};return {method:'POST' as const,url:path,payload:{payloadBase64:bytes.toString('base64')},headers:{'x-vehicle-services-key-id':detail.keyId,'x-vehicle-services-timestamp':detail.timestamp,'x-vehicle-services-delivery-id':detail.deliveryId,'x-vehicle-services-body-sha256':detail.bodyDigest,'x-vehicle-services-signature':bookingSignature(Buffer.from(config.VEHICLE_SERVICES_INTAKE_HMAC_SECRET!),'POST',path,detail)}};};
 try{
  const next={...booking,bookingId:'synthetic-upgrade-http',reportedContactEmail:'Synthetic-PG-Parity-Probe@EXAMPLE.invalid'};
  const req=sign(next,paths.intake);
  assert.equal((await app.inject({...req,headers:{}})).statusCode,401);
  const one=await app.inject(req);assert.equal(one.statusCode,201);assert.deepEqual((await app.inject(req)).json(),one.json());assert.equal(one.json().bookingReference,vehicleServicesBookingReference(next.bookingId));assert.ok(!one.body.toLowerCase().includes('synthetic-pg-parity-probe'));
  const tr=sign({bookingId:next.bookingId,bookingReference:vehicleServicesBookingReference(next.bookingId)},paths.tracking);
  assert.equal((await app.inject(tr)).statusCode,403);
  await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,serviceActor]);
  const tracked=await app.inject(sign({bookingId:next.bookingId,bookingReference:vehicleServicesBookingReference(next.bookingId)},paths.tracking));assert.equal(tracked.statusCode,200);assert.deepEqual(tracked.json(),{bookingReference:vehicleServicesBookingReference(next.bookingId),status:'open',version:1,pricing:{state:'unavailable'}});
  assert.equal((await app.inject(sign({bookingId:next.bookingId,bookingReference:'RGVS-99999'},paths.tracking))).statusCode,404);
 }finally{await app.close();}
 assert.deepEqual(await history(),initialHistory);assert.deepEqual(await events(),initialEvents);
 console.log('Actual restricted role passed ordinary staff create/read, prior data preservation, source intake/retry, signed HTTP tracking, absent grant and foreign tenant denial');
}finally{await cf.end();await owner.end();}
