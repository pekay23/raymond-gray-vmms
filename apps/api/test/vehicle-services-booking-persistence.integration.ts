import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir,readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { makePool,scoped } from '../src/db.js';
import { acceptVehicleServicesBooking, vehicleServicesBookingReference } from '../src/vehicle-services-booking-intake.js';
import { acceptPlatformBooking } from '../src/platform-booking-intake.js';
import { digestBookingBody,bookingSignature } from '../src/platform-booking-envelope.js';
import { createApp } from '../src/routes.js';
import type { Config } from '../src/config.js';
import { proposeVehicleRate, decideVehicleRate } from '../src/vehicle-service-rates.js';
import { vehicleServicesBookingPaths } from '../src/vehicle-services-booking-contract.js';

// Standalone deliberate fixture: run only in an isolated source copy with an explicitly empty .env.
// Both URLs must point to the uniquely named DB started by the disposable runner.
test('direct intake migration, grants, isolation and durable retry',async()=>{
  const env=process.env;
  const ownerUrl=new URL(env.VMMS_FIXTURE_OWNER_URL??'');
  const runtimeUrl=new URL(env.VMMS_FIXTURE_RUNTIME_URL??'');
  const db=env.VMMS_FIXTURE_DATABASE;
  assert.match(db??'',/^vmms_direct_fixture_[a-f0-9]{12}$/);
  assert.ok(ownerUrl.protocol==='postgresql:'&&runtimeUrl.protocol==='postgresql:');
  assert.equal(ownerUrl.hostname,'127.0.0.1');
  assert.equal(runtimeUrl.hostname,'127.0.0.1');
  assert.equal(ownerUrl.port,runtimeUrl.port);
  assert.ok(Number(ownerUrl.port)>10000);
  assert.equal(ownerUrl.pathname,'/'+db);
  assert.equal(runtimeUrl.pathname,'/'+db);
  assert.equal(ownerUrl.username,'fixture_owner');
  assert.equal(runtimeUrl.username,'vmms_runtime');
  const runtimePassword=decodeURIComponent(runtimeUrl.password);
  assert.match(runtimePassword,/^[a-f0-9]{48}$/);
  const owner=new pg.Pool({connectionString:ownerUrl.toString()});
  const runtime=makePool(runtimeUrl.toString());
  try {
    const initial=await owner.query("SELECT current_database() AS db,(SELECT count(*)::int FROM information_schema.tables WHERE table_schema='public') AS tables");
    assert.equal(initial.rows[0].db,db);
    assert.equal(initial.rows[0].tables,0);
    assert.equal((await owner.query("SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime'")).rowCount,0);
    await owner.query("CREATE ROLE vmms_runtime LOGIN PASSWORD '"+runtimePassword+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
    const migrations=new URL('../migrations/',import.meta.url);
    const names=(await readdir(migrations)).filter(n=>n.endsWith('.sql')).sort();
    assert.ok(names.includes('375_vehicle_services_intake.sql'));
    for(const name of names){
      try { await owner.query(await readFile(new URL(name,migrations),'utf8')); }
      catch(e){ throw new Error('Migration failed: '+name,{cause:e}); }
    }
    console.log('Applied '+names.length+' migrations to empty disposable fixture');
    const role=await runtime.query('SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user');
    assert.deepEqual(role.rows[0],{rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false});
    const rateFunctions=await runtime.query(`SELECT p.proname,has_function_privilege(current_user,p.oid,'EXECUTE') AS executable,
      EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname IN ('lock_vehicle_rate_grant','vehicle_rate_access') ORDER BY p.proname`);
    assert.deepEqual(rateFunctions.rows,[
      {proname:'lock_vehicle_rate_grant',executable:true,public_execute:false},
      {proname:'vehicle_rate_access',executable:true,public_execute:false},
    ]);
    const org=randomUUID(),site=randomUUID(),otherSite=randomUUID(),actor=randomUUID(),legacyActor=randomUUID();
    const scope={organisationId:org,siteId:site,actorId:actor};
    const legacyScope={...scope,actorId:legacyActor};
    await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic organisation']);
    await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4),($5,$2,$6,$7)',[site,org,'X','Synthetic site',otherSite,'Y','Synthetic other site']);
    await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4),($5,$6,$7,$4)',[actor,'synthetic-direct','Synthetic direct','not-a-login-credential',legacyActor,'synthetic-legacy','Synthetic legacy']);
    await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true),($3,$2,true),($1,$4,true)',[actor,site,legacyActor,otherSite]);
    const b={sourceSystem:'raymond-gray-vehicle-services' as const,bookingId:'synthetic-request',revision:1,serviceKind:'repair' as const,concern:'Synthetic repair',reportedContactName:null,reportedContactPhone:null,reportedVehicle:null,reportedServicePackage:'A1' as const};
    const digest=(value:unknown)=>digestBookingBody(Buffer.from(JSON.stringify(value)));
    const delivery=randomUUID();
    const accept=(value=b, id=delivery, current=scope)=>acceptVehicleServicesBooking(runtime,current,id,digest(value),value);
    await assert.rejects(accept(),/lacks current booking intake authority/);
    await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'platform.booking.intake',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,legacyActor]);
    await assert.rejects(accept(b,delivery,legacyScope),/lacks current booking intake authority/);
    await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.intake',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,actor]);
    await assert.rejects(accept(b,delivery,{...scope,siteId:otherSite}),/lacks current booking intake authority/);
    const [first,retry]=await Promise.all([accept(),accept()]);
    assert.deepEqual(first,retry);
    assert.equal(first.outcome,'created');
    assert.equal((await accept(b,randomUUID())).outcome,'already-applied');
    await assert.rejects(accept({...b,concern:'Conflicting synthetic concern'}),/delivery ID was already used/);
    await assert.rejects(accept({...b,concern:'Conflicting synthetic concern'},randomUUID()),/conflicts/);
    assert.equal(first.bookingReference,vehicleServicesBookingReference(b.bookingId));
    assert.notEqual(vehicleServicesBookingReference('other-booking'),first.bookingReference);
    const revision={...b,revision:2,concern:'Review only'};
    assert.equal((await accept(revision,randomUUID())).outcome,'needs-review');
    await assert.rejects(accept({...revision,concern:'Conflicting revision'},randomUUID()),/conflicts/);
    const legacy={...b,sourceSystem:'raymond-gray-platform' as const,bookingReference:'RGV-00001'};
    const legacyResult=await acceptPlatformBooking(runtime,legacyScope,delivery,digest(legacy),legacy);
    assert.notEqual(legacyResult.requestId,first.requestId);
    const links=await owner.query('SELECT request_id,reported_facts FROM vehicle_services_booking_links');
    assert.equal(links.rowCount,1);
    assert.equal(links.rows[0].request_id,first.requestId);
    assert.deepEqual(links.rows[0].reported_facts,{reportedServicePackage:'A1'});
    const receipts=await owner.query('SELECT count(*)::int AS n FROM vehicle_services_booking_deliveries');
    assert.equal(receipts.rows[0].n,3);
    const state=await owner.query('SELECT concern FROM service_requests WHERE id=$1',[first.requestId]);
    assert.equal(state.rows[0].concern,b.concern);
    const events=await owner.query('SELECT id FROM domain_events WHERE aggregate_id=$1',[first.requestId]);
    assert.equal(events.rowCount,1);
    assert.equal((await owner.query('SELECT id FROM outbox WHERE event_id=$1',[events.rows[0].id])).rowCount,1);
    assert.equal(await scoped(runtime,{...scope,siteId:otherSite},async client=>(await client.query('SELECT request_id FROM vehicle_services_booking_links')).rowCount),0);

    // Exercise the actual createApp registration and error handling; no network identity provider or evidence subsystem.
    const paths=vehicleServicesBookingPaths;
    const secret='synthetic-vehicle-services-fixture-secret';
    const keyId='synthetic-vehicle-services-key';
    const legacySecret='synthetic-platform-fixture-secret-distinct';
    const baseConfig:Config={DATABASE_URL:runtimeUrl.toString(),SESSION_SECRET:'synthetic-fixture-session-secret-32-minimum',
      WEB_ORIGIN:'http://127.0.0.1:5173',OIDC_ISSUER:'http://localhost:8080/realms/synthetic',
      OIDC_CLIENT_ID:'synthetic-fixture',OIDC_REQUIRE_MFA_ASSURANCE:false,
      OIDC_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/callback',
      OIDC_LOGOUT_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/logout/callback',
      TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'test',STAFF_MESSAGES_ENABLED:false,
      PLATFORM_BOOKING_KEY_ID:'legacy-key',PLATFORM_BOOKING_HMAC_SECRET:legacySecret,
      PLATFORM_BOOKING_ORGANISATION_ID:org,PLATFORM_BOOKING_SITE_ID:site,PLATFORM_BOOKING_ACTOR_ID:legacyActor};
    const directConfig:Config={...baseConfig,VEHICLE_SERVICES_INTAKE_KEY_ID:keyId,
      VEHICLE_SERVICES_INTAKE_HMAC_SECRET:secret,VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:org,
      VEHICLE_SERVICES_INTAKE_SITE_ID:site,VEHICLE_SERVICES_INTAKE_ACTOR_ID:actor};
    const makeApp=async(config:Config)=>createApp(config,makePool(runtimeUrl.toString()),undefined,
      {store:null,scanner:null,maxUploadBytes:1024,allowedMediaTypes:new Set(),close:async()=>{}});
    const signed=(value:unknown,path:string,id=randomUUID(),signPath=path,signSecret=secret)=>{
      const bytes=Buffer.from(JSON.stringify(value));
      const details={keyId,timestamp:new Date().toISOString(),deliveryId:id,bodyDigest:digestBookingBody(bytes)};
      return {method:'POST' as const,url:path,payload:{payloadBase64:bytes.toString('base64')},headers:{
        'x-vehicle-services-key-id':details.keyId,'x-vehicle-services-timestamp':details.timestamp,
        'x-vehicle-services-delivery-id':details.deliveryId,'x-vehicle-services-body-sha256':details.bodyDigest,
        'x-vehicle-services-signature':bookingSignature(Buffer.from(signSecret),'POST',signPath,details)}};
    };
    const httpBooking={...b,bookingId:'synthetic-http-request'};
    const tracking={bookingId:httpBooking.bookingId,bookingReference:vehicleServicesBookingReference(httpBooking.bookingId)};
    const request=signed(httpBooking,paths.intake);
    const withApp=async(config:Config,run:(app:Awaited<ReturnType<typeof createApp>>)=>Promise<void>)=>{
      const app=await makeApp(config);
      try{await run(app);}finally{await app.close();}
    };
    await withApp(baseConfig,async app=>{
      assert.equal((await app.inject(request)).statusCode,404);
      assert.equal((await app.inject(signed(tracking,paths.tracking))).statusCode,404);
    });
    await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_HMAC_SECRET:legacySecret},async app=>{
      assert.equal((await app.inject(signed(httpBooking,paths.intake,randomUUID(),paths.intake,legacySecret))).statusCode,404);
    });
    await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_ACTOR_ID:legacyActor},async app=>{
      assert.equal((await app.inject(request)).statusCode,404);
    });
    await withApp({...directConfig,PLATFORM_BOOKING_ACTOR_ID:undefined,VEHICLE_SERVICES_INTAKE_ACTOR_ID:legacyActor},async app=>{
      assert.equal((await app.inject(request)).statusCode,403);
    });
    await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_SITE_ID:otherSite},async app=>{
      assert.equal((await app.inject(request)).statusCode,403);
    });
    await withApp(directConfig,async app=>{
      assert.equal((await app.inject({...request,headers:{}})).statusCode,401);
      assert.equal((await app.inject({...request,headers:{...request.headers,'x-vehicle-services-signature':'0'.repeat(64)}})).statusCode,401);
      assert.equal((await app.inject(signed(httpBooking,paths.intake,randomUUID(),'/api/v1/integrations/platform/vehicle-bookings'))).statusCode,401);
      assert.equal((await app.inject({...request,payload:{payloadBase64:Buffer.from('{}').toString('base64')}})).statusCode,401);
      assert.equal((await app.inject(signed({...httpBooking,sourceSystem:'raymond-gray-platform'},paths.intake))).statusCode,400);
      assert.equal((await app.inject(signed({...httpBooking,siteId:otherSite},paths.intake))).statusCode,400);
      const responses=await Promise.all([app.inject(request),app.inject(request)]);
      assert.equal(responses[0].statusCode,201);
      assert.equal(responses[1].statusCode,201);
      assert.deepEqual(responses[0].json(),responses[1].json());
      const result=responses[0].json();
      assert.equal(result.bookingReference,tracking.bookingReference);
      assert.equal(result.outcome,'created');
      assert.ok(result.requestId);
      assert.equal((await app.inject(signed({...httpBooking,concern:'Conflicting HTTP request'},paths.intake,request.headers['x-vehicle-services-delivery-id']))).statusCode,409);
      assert.equal((await app.inject(signed({...httpBooking,concern:'Conflicting HTTP request'},paths.intake))).statusCode,409);
      assert.equal((await app.inject(signed(tracking,paths.tracking))).statusCode,403);
      await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,actor]);
      assert.equal((await app.inject(signed(tracking,paths.tracking,randomUUID(),paths.intake))).statusCode,401);
      const trackingResponse=await app.inject(signed(tracking,paths.tracking));
      assert.equal(trackingResponse.statusCode,200);
      assert.equal(trackingResponse.headers['cache-control'],'no-store');
      assert.deepEqual(trackingResponse.json(),{bookingReference:tracking.bookingReference,status:'open',version:1,pricing:{state:'unavailable'}});
      assert.equal((await app.inject(signed({...tracking,bookingReference:'RGVS-99999'},paths.tracking))).statusCode,404);
      assert.equal((await app.inject(signed({...tracking,bookingReference:'RGV-00001'},paths.tracking))).statusCode,400);
      assert.equal((await app.inject(signed({...tracking,requestId:result.requestId},paths.tracking))).statusCode,400);
      assert.equal((await app.inject(signed({},paths.pricing))).statusCode,403);
      await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.pricing.read',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,actor]);
      const pricing=await app.inject(signed({},paths.pricing));
      assert.equal(pricing.statusCode,200);
      assert.equal(pricing.headers['cache-control'],'no-store');
      assert.deepEqual(pricing.json(),{available:false,rates:[]});
      await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_SITE_ID:otherSite},async otherSiteApp=>{
        assert.equal((await otherSiteApp.inject(signed({},paths.pricing))).statusCode,403);
      });
      assert.equal((await app.inject(signed({includeDrafts:true},paths.pricing))).statusCode,400);
      assert.equal((await app.inject(signed({},paths.pricing,randomUUID(),paths.tracking))).statusCode,401);
      for (const [staff, capability] of [[actor,'finance.rate-card.prepare'],[actor,'finance.rate-card.approve'],[legacyActor,'finance.rate-card.approve']] as const) {
        await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic grant',now()-interval '1 minute')",
          [randomUUID(),org,site,staff,capability]);
      }
      const proposalId=randomUUID();
      await proposeVehicleRate(runtime,scope,proposalId,{service:'repair-callout',currency:'GHS',
        effectiveFrom:new Date(Date.now()-60000).toISOString(),effectiveUntil:null,attendanceMinor:'40000',
        includedMinutes:60,hourlyMinor:'30000',diagnosticMinor:'60000',approvalSourceReference:'Synthetic reference'});
      const beforeApproval=await app.inject(signed({},paths.pricing));
      assert.deepEqual(beforeApproval.json(),{available:false,rates:[]});
      await assert.rejects(decideVehicleRate(runtime,scope,randomUUID(),proposalId,{approved:true,publicVisible:true,reason:'Synthetic review'}),/Independent/);
      await decideVehicleRate(runtime,legacyScope,randomUUID(),proposalId,{approved:true,publicVisible:true,reason:'Synthetic review'});
      const published=await app.inject(signed({},paths.pricing));
      assert.equal(published.statusCode,200);
      assert.equal(published.json().rates.length,1);
      assert.equal(published.json().rates[0].versionId,proposalId);
      assert.equal(published.json().rates[0].attendanceMinor,'40000');
    });
    await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,otherSite,actor]);
    await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_SITE_ID:otherSite},async app=>{
      assert.equal((await app.inject(signed(tracking,paths.tracking))).statusCode,404);
    });
    const httpLinks=await owner.query('SELECT count(*)::int AS n FROM vehicle_services_booking_links WHERE external_booking_id=$1',[httpBooking.bookingId]);
    assert.equal(httpLinks.rows[0].n,1);
    console.log('Actual registered HTTP routes: config/key/grant/isolation denial, signed concurrent intake, conflict, scoped redacted tracking and separately granted empty pricing passed.');
  } finally { await runtime.end(); await owner.end(); }
});
