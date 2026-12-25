import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir,readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { makePool,scoped } from '../src/db.js';
import { acceptVehicleServicesBooking,vehicleServicesBookingReference } from '../src/vehicle-services-booking-intake.js';
import { acceptPlatformBooking } from '../src/platform-booking-intake.js';
import { digestBookingBody,bookingSignature } from '../src/platform-booking-envelope.js';
import { createApp } from '../src/routes.js';
import type { Config } from '../src/config.js';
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
    assert.equal(first.bookingReference,vehicleServicesBookingReference(b.bookingId));
    assert.equal((await accept(b,randomUUID())).outcome,'already-applied');
    await assert.rejects(accept({...b,concern:'Conflicting synthetic concern'}),/delivery ID was already used/);
    await assert.rejects(accept({...b,concern:'Conflicting synthetic concern'},randomUUID()),/conflicts/);
    await assert.rejects(accept({...b,bookingId:'other-booking'},delivery),/delivery ID was already used/);
    await assert.rejects(acceptVehicleServicesBooking(runtime,scope,randomUUID(),digest({...b,bookingReference:'RGVS-000000000001'}),{...b,bookingReference:'RGVS-000000000001'} as typeof b),/Unrecognized key/);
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
    const email='Vmms-Email-Leak-Probe+Direct@EXAMPLE.invalid';
    const changedEmail='Vmms-Email-Leak-Probe+Changed@EXAMPLE.invalid';
    const httpBooking={...b,bookingId:'synthetic-http-request',reportedContactEmail:'  '+email+'  '};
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
      assert.equal((await app.inject(signed({...httpBooking,bookingReference:'RGVS-000000000001'},paths.intake))).statusCode,400);
      for(const invalidEmail of ['', '   ', 'Vmms-Email-Leak-Probe-invalid', 'a'.repeat(250)+'@example.invalid']){
        const denied=await app.inject(signed({...httpBooking,reportedContactEmail:invalidEmail},paths.intake));assert.equal(denied.statusCode,400);assert.ok(!denied.body.toLowerCase().includes('vmms-email-leak-probe'));
      }
      const responses=await Promise.all([app.inject(request),app.inject(request)]);
      assert.equal(responses[0].statusCode,201);
      assert.equal(responses[1].statusCode,201);
      assert.deepEqual(responses[0].json(),responses[1].json());
      const result=responses[0].json();
      assert.equal(result.bookingReference,vehicleServicesBookingReference(httpBooking.bookingId));
      assert.equal(result.outcome,'created');
      assert.ok(result.requestId);
      assert.ok(!responses[0].body.toLowerCase().includes('vmms-email-leak-probe'));
      assert.equal((await owner.query('SELECT reported_facts FROM vehicle_services_booking_links WHERE request_id=$1',[result.requestId])).rows[0].reported_facts.reportedContactEmail,email);
      assert.equal((await app.inject(signed({...httpBooking,reportedContactEmail:changedEmail},paths.intake,request.headers['x-vehicle-services-delivery-id']))).statusCode,409);
      assert.equal((await app.inject(signed({...httpBooking,reportedContactEmail:changedEmail},paths.intake))).statusCode,409);
      assert.equal((await owner.query('SELECT reported_facts FROM vehicle_services_booking_links WHERE request_id=$1',[result.requestId])).rows[0].reported_facts.reportedContactEmail,email);
      const eventPrivacy=await owner.query('SELECT new_state FROM domain_events WHERE aggregate_id=$1',[result.requestId]);assert.ok(!JSON.stringify(eventPrivacy.rows).toLowerCase().includes('vmms-email-leak-probe'));
      const outboxPrivacy=await owner.query('SELECT o.payload FROM outbox o JOIN domain_events d ON d.id=o.event_id WHERE d.aggregate_id=$1',[result.requestId]);assert.ok(!JSON.stringify(outboxPrivacy.rows).toLowerCase().includes('vmms-email-leak-probe'));
      assert.equal(await scoped(runtime,{...scope,siteId:otherSite},async c=>(await c.query('SELECT reported_facts FROM vehicle_services_booking_links WHERE request_id=$1',[result.requestId])).rowCount),0);
      assert.equal((await app.inject(signed({...httpBooking,concern:'Conflicting HTTP request'},paths.intake,request.headers['x-vehicle-services-delivery-id']))).statusCode,409);
      assert.equal((await app.inject(signed({...httpBooking,concern:'Conflicting HTTP request'},paths.intake))).statusCode,409);
      assert.equal((await app.inject(signed(tracking,paths.tracking))).statusCode,403);
      await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,site,actor]);
      assert.equal((await app.inject(signed(tracking,paths.tracking,randomUUID(),paths.intake))).statusCode,401);
      const trackingResponse=await app.inject(signed(tracking,paths.tracking));
      assert.equal(trackingResponse.statusCode,200);
      assert.equal(trackingResponse.headers['cache-control'],'no-store');
      assert.deepEqual(trackingResponse.json(),{bookingReference:vehicleServicesBookingReference(httpBooking.bookingId),status:'open',version:1,pricing:{state:'unavailable'}});
      assert.equal((await app.inject(signed({...tracking,bookingReference:'RGVS-99999'},paths.tracking))).statusCode,404);
      assert.equal((await app.inject(signed({...tracking,bookingReference:'RGV-00001'},paths.tracking))).statusCode,400);
      assert.equal((await app.inject(signed({...tracking,requestId:result.requestId},paths.tracking))).statusCode,400);
      assert.equal((await app.inject(signed({...tracking,reportedContactEmail:email},paths.tracking))).statusCode,400);
      assert.ok(!trackingResponse.body.toLowerCase().includes('vmms-email-leak-probe'));
      console.log('Optional email valid/omitted, malformed denied, immutable retry conflict, private fact persistence, tenant scope, and no email in response/events/outbox passed.');
      assert.equal((await app.inject(signed({},paths.pricing))).statusCode,404);
    });
    await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),org,otherSite,actor]);
    await withApp({...directConfig,VEHICLE_SERVICES_INTAKE_SITE_ID:otherSite},async app=>{
      assert.equal((await app.inject(signed(tracking,paths.tracking))).statusCode,404);
    });

    if(process.env.VMMS_LOCAL_ROUTER_FIXTURE_TEST==='1'){
    // Actual Workerd, only disposable synthetic config and restricted PG.
    const {spawn}=await import('node:child_process');
    const {createServer}=await import('node:net');
    const {writeFile,unlink}=await import('node:fs/promises');
    const server=createServer();
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    const address=server.address(); assert.ok(address&&typeof address==='object');
    const localPort=address.port; await new Promise<void>(r=>server.close(()=>r()));
    const origin='http://127.0.0.1:'+localPort;
    const localConfig={...directConfig,DATABASE_URL:''};
    const configFile='wrangler.router-fixture-'+randomUUID()+'.json';
    await writeFile(configFile,JSON.stringify({name:'vmms-router-fixture',main:'test/fixtures/cloudflare-router-fixture.ts',compatibility_date:'2026-12-23',compatibility_flags:['nodejs_compat','enable_nodejs_http_server_modules'],workers_dev:false,preview_urls:false,vars:{VMMS_LOCAL_ROUTER_FIXTURE:JSON.stringify(localConfig)},hyperdrive:[{binding:'HYPERDRIVE',id:'00000000000000000000000000000000'}]}));
    const child=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js','dev','--config',configFile,'--ip','127.0.0.1','--port',String(localPort),'--inspector-port','0'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,WRANGLER_SEND_METRICS:'false',CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:runtimeUrl.toString()},stdio:['ignore','pipe','pipe']});
    let logs=''; child.stdout?.on('data',s=>{logs=(logs+s).slice(-12000)});child.stderr?.on('data',s=>{logs=(logs+s).slice(-12000)});
    try {
      let init:Response|undefined;
      for(let attempt=0;attempt<80;attempt++){
        if(child.exitCode!==null)break;
        try{init=await fetch(origin+'/api/v1/session',{signal:AbortSignal.timeout(2500)}); if(init)break;}catch{}
        await new Promise(r=>setTimeout(r,500));
      }
      assert.ok(init,'Workerd HTTP readiness'); assert.equal(init.status,200);
      assert.deepEqual(await init.json(),{authenticated:false});
      const send=async(r:ReturnType<typeof signed>)=>fetch(origin+r.url,{method:r.method,headers:{...r.headers,'content-type':'application/json'},body:JSON.stringify(r.payload),signal:AbortSignal.timeout(15000)});
      const newBooking={...httpBooking,bookingId:'synthetic-workerd-request'};
      const req=signed(newBooking,paths.intake);
      const invalid=await send({...req,headers:{...req.headers,'x-vehicle-services-signature':'0'.repeat(64)}}); assert.equal(invalid.status,401); await invalid.text();
      const a=await send(req);assert.equal(a.status,201); const result=await a.json();
      const again=await send(req);assert.equal(again.status,201);assert.deepEqual(await again.json(),result);
      const conflict=await send(signed({...newBooking,concern:'Synthetic conflict'},paths.intake));assert.equal(conflict.status,409);await conflict.text();
      const tr=await send(signed({bookingId:newBooking.bookingId,bookingReference:vehicleServicesBookingReference(newBooking.bookingId)},paths.tracking));assert.equal(tr.status,200);assert.deepEqual(await tr.json(),{bookingReference:vehicleServicesBookingReference(newBooking.bookingId),status:'open',version:1,pricing:{state:'unavailable'}});
      const denied=await send(signed({bookingId:newBooking.bookingId,bookingReference:'RGVS-99999'},paths.tracking));assert.equal(denied.status,404);await denied.text();
      console.log('Actual Workerd/API startup, anonymous session, bad signature denial, direct signed create/retry/conflict and redacted scoped tracking passed.');
    }catch(error){
      // Output only fixture error lines, never credentials or config.
      for(const line of logs.split('\n').filter(x=>x.includes('fixture error')))console.log(line.replace(/postgres(?:ql)?:\/\/[^\s"']+/g,'[database redacted]').slice(0,500));
      throw error;
    }finally{
      child.kill('SIGTERM');await new Promise<void>(r=>{if(child.exitCode!==null)r(); else{child.once('exit',()=>r());setTimeout(()=>{child.kill('SIGKILL');r()},5000).unref();}});
      await unlink(configFile);
    }
    }

    const httpLinks=await owner.query('SELECT count(*)::int AS n FROM vehicle_services_booking_links WHERE external_booking_id=$1',[httpBooking.bookingId]);
    assert.equal(httpLinks.rows[0].n,1);
    const collisionA={...b,bookingId:'synthetic-collision-577348'},collisionB={...b,bookingId:'synthetic-collision-2073543'};
    assert.equal(vehicleServicesBookingReference(collisionA.bookingId),vehicleServicesBookingReference(collisionB.bookingId));
    const collisions=await Promise.allSettled([accept(collisionA,randomUUID()),accept(collisionB,randomUUID())]);
    assert.equal(collisions.filter(x=>x.status==='fulfilled').length,1);
    const rejected=collisions.find(x=>x.status==='rejected');assert.ok(rejected&&rejected.status==='rejected');assert.equal(rejected.reason.status,409);assert.equal(rejected.reason.code,'BOOKING_CONFLICT');
    const collisionLinks=await owner.query('SELECT external_booking_id,external_booking_reference,request_id FROM vehicle_services_booking_links WHERE external_booking_reference=$1',[vehicleServicesBookingReference(collisionA.bookingId)]);
    assert.equal(collisionLinks.rowCount,1);
    const winner=collisionLinks.rows[0].external_booking_id===collisionA.bookingId?collisionA:collisionB;
    assert.equal((await accept(winner,randomUUID())).requestId,collisionLinks.rows[0].request_id);
    assert.equal((await owner.query('SELECT count(*)::int n FROM domain_events WHERE aggregate_id=$1',[collisionLinks.rows[0].request_id])).rows[0].n,1);
    console.log('Actual concurrent generated-reference collision: one winner, one 409, stable retry and single domain event.');
    console.log('Actual registered HTTP routes: config/key/grant/isolation denial, signed concurrent intake, conflict, scoped redacted tracking and disabled pricing passed.');
  } finally { await runtime.end(); await owner.end(); }
});
