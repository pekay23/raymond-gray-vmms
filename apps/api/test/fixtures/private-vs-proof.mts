import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import pg from 'pg';
import {makePool} from '../../src/db.js';
import {prepareRestrictedCfFixture} from './cf-role-fixture.mjs';
import {digestBookingBody,bookingSignature} from '../../src/platform-booking-envelope.js';
import {vehicleServicesBookingPaths as paths} from '../../src/vehicle-services-booking-contract.js';
const own=new URL(process.env.VMMS_FIXTURE_OWNER_URL!),rt=new URL(process.env.VMMS_CF_FIXTURE_RUNTIME_URL!);
assert.ok(own.hostname==='127.0.0.1'&&rt.hostname==='127.0.0.1');assert.equal(own.port,rt.port);assert.ok(Number(own.port)>10000);
assert.match(own.pathname,/^\/vmms_vs_fixture_[a-f0-9]{12}$/);assert.equal(rt.pathname,own.pathname);assert.equal(own.username,'fixture_owner');assert.equal(rt.username,'vmms_cf_runtime');
const owner=new pg.Pool({connectionString:own.toString()}),runtime=makePool(rt.toString());
const req=createRequire(import.meta.url);const {Miniflare}=createRequire(req.resolve('wrangler'))('miniflare');const ts=req('typescript');
const bundle=await readFile(process.env.VMMS_LOCAL_VS_BUNDLE!,'utf8');
const webSource=await readFile(new URL('../../../web/src/cloudflare-production-candidate.ts',import.meta.url),'utf8');
const web=ts.transpileModule(webSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const fixtureCaller="export default {async fetch(request,env){const url=new URL(request.url);const [_,kind,...parts]=url.pathname.split('/');const p='/'+parts.join('/');const h=new Headers(request.headers);const base=kind==='browser'?'https://vmms.raymond-gray.org':kind==='default'?'https://vmms-production-api.internal':kind==='wrong-origin'?'https://forbidden.invalid':'https://vmms-vehicle-services.internal';const target=kind==='browser'?env.BROWSER:kind==='default'?env.DEFAULT:kind==='foreign'?env.FOREIGN:kind==='disabled'?env.DISABLED:env.PRIVATE;if(kind==='browser')h.set('cf-worker','raymond-gray.org');const forwarded=new Request(base+p+url.search,{method:request.method,headers:h,body:['GET','HEAD'].includes(request.method)?undefined:request.body,duplex:'half'});return target.fetch(forwarded)}}";
const manifest=(contents:string)=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});
const bind=(worker:string,exportName?:string)=>({type:'worker',worker,...(exportName?{exportName}:{})});
const localHyperdrive={type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:rt.toString()}};
const token='synthetic-fixture-browser-edge-token-not-a-real-credential-0000000';
type Scope={org:string;site:string;actor:string;key:string;secret:string};
const s:Scope={org:randomUUID(),site:randomUUID(),actor:randomUUID(),key:'synthetic-vs-primary',secret:'synthetic-vs-primary-secret-fixture-only-000000'};
const f:Scope={org:randomUUID(),site:randomUUID(),actor:randomUUID(),key:'synthetic-vs-foreign',secret:'synthetic-vs-foreign-secret-fixture-only-000000'};
const cfg=(scope:Scope)=>({DATABASE_URL:'',SESSION_SECRET:'synthetic-local-proof-only-not-used',WEB_ORIGIN:'http://127.0.0.1:5173',OIDC_ISSUER:'http://localhost:8080/realms/synthetic',OIDC_CLIENT_ID:'synthetic',OIDC_REQUIRE_MFA_ASSURANCE:false,OIDC_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/callback',OIDC_LOGOUT_CALLBACK_URL:'http://127.0.0.1:4100/api/v1/auth/oidc/logout/callback',TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'test',STAFF_MESSAGES_ENABLED:false,VEHICLE_SERVICES_INTAKE_KEY_ID:scope.key,VEHICLE_SERVICES_INTAKE_HMAC_SECRET:scope.secret,VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:scope.org,VEHICLE_SERVICES_INTAKE_SITE_ID:scope.site,VEHICLE_SERVICES_INTAKE_ACTOR_ID:scope.actor,PLATFORM_BOOKING_KEY_ID:'synthetic-platform-distinct',PLATFORM_BOOKING_HMAC_SECRET:'synthetic-platform-distinct-no-reuse',PLATFORM_BOOKING_ACTOR_ID:randomUUID()});
const apiWorker=(name:string,scope:Scope,enabled:boolean)=>({config:{name,manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env:{HYPERDRIVE:localHyperdrive,VMMS_PRIVATE_VS_LOCAL_PROOF:{type:'text',value:enabled?'true':'false'},VMMS_PRIVATE_VS_FIXTURE_CONFIG:{type:'text',value:JSON.stringify(cfg(scope))},CLOUDFLARE_PRODUCTION_ENABLED:{type:'text',value:'false'}}}});
let mf:any;
try{
 assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 const dir=new URL('../../migrations/',import.meta.url);
 const migrations=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();assert.equal(migrations.length,170);
 for(const n of migrations)await owner.query(await readFile(new URL(n,dir),'utf8'));
 await prepareRestrictedCfFixture(owner,runtime);
 for(const who of [s,f]){
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[who.org,'Synthetic organisation']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[who.site,who.org,'S','Synthetic site']);
  await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',[who.actor,who.key,'Synthetic service identity','not-a-credential']);
  await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[who.actor,who.site]);
  await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.intake',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),who.org,who.site,who.actor]);
 }
 const text=(value:string)=>({type:'text',value});
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[
  {config:{name:'fixture-caller',manifest:manifest(fixtureCaller),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env:{PRIVATE:bind('fixture-api','VehicleServicesPrivate'),FOREIGN:bind('fixture-foreign','VehicleServicesPrivate'),DISABLED:bind('fixture-disabled','VehicleServicesPrivate'),DEFAULT:bind('fixture-api'),BROWSER:bind('fixture-browser')}}},
  apiWorker('fixture-api',s,true),apiWorker('fixture-foreign',f,true),apiWorker('fixture-disabled',s,false),
  {config:{name:'fixture-browser',manifest:manifest(web),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env:{VMMS_API:bind('fixture-api'),VMMS_EDGE_TOKEN:text(token),CLOUDFLARE_PRODUCTION_ENABLED:text('true')}}}
 ]});
 const base=await mf.ready;assert.equal(base.hostname,'127.0.0.1');
 const booking=(id:string,ref:string)=>({sourceSystem:'raymond-gray-vehicle-services',bookingId:id,bookingReference:ref,revision:1,serviceKind:'repair',concern:'Synthetic requested repair',reportedContactName:'Synthetic name',reportedContactPhone:null,reportedVehicle:'Synthetic vehicle',reportedServicePackage:'A1'});
 const b=booking('synthetic-private-one','RGVS-90001'),foreignB=booking('synthetic-foreign-one','RGVS-90002');
 const sign=(body:unknown,path:string,who=s,deliveryId=randomUUID(),time=new Date().toISOString())=>{
  const bytes=Buffer.from(JSON.stringify(body));const detail={keyId:who.key,timestamp:time,deliveryId,bodyDigest:digestBookingBody(bytes)};
  return {body:JSON.stringify({payloadBase64:bytes.toString('base64')}),headers:{'Content-Type':'application/json','x-vehicle-services-key-id':detail.keyId,'x-vehicle-services-timestamp':detail.timestamp,'x-vehicle-services-delivery-id':detail.deliveryId,'x-vehicle-services-body-sha256':detail.bodyDigest,'x-vehicle-services-signature':bookingSignature(Buffer.from(who.secret),'POST',path,detail)}};};
 const request=async(kind:string,path:string,init:any,status:number)=>{
  const r=await fetch(new URL('/'+kind+path,base),{method:'POST',...init,redirect:'manual',signal:AbortSignal.timeout(20000)});
  const body=await r.text();
  assert.equal(r.status,status,kind+' '+path+' expected '+status+' got '+r.status+' '+body.slice(0,200));
  assert.equal(r.headers.get('cache-control'),'no-store');
  return JSON.parse(body);
 };
 const signed=sign(b,paths.intake);
 await request('default',paths.intake,signed,403);
 await request('browser',paths.intake,signed,403);
 await request('wrong-origin',paths.intake,signed,404);
 await request('disabled',paths.intake,signed,503);
 await request('private',paths.intake,{...signed,method:'GET',body:undefined},404);
 await request('private',paths.intake+'?x=1',signed,404);
 await request('private',paths.pricing,signed,404);
 await request('private','/api/v1/integrations/platform/vehicle-bookings',signed,404);
 await request('private','/api/v1/session',signed,404);
 await request('private',paths.intake,{...signed,headers:{'content-type':'application/json'}},401);
 await request('private',paths.intake,{...signed,headers:{...signed.headers,'x-vehicle-services-signature':'0'.repeat(64)}},401);
 await request('private',paths.intake,sign(b,paths.intake,f),401);
 await request('private',paths.intake,sign(b,paths.intake,s,randomUUID(),new Date(Date.now()-600000).toISOString()),401);
 await request('private',paths.intake,sign(b,paths.tracking),401);
 await request('private',paths.intake,{...signed,body:JSON.stringify({payloadBase64:Buffer.from('{}').toString('base64')})},401);
 await request('private',paths.intake,sign({...b,sourceSystem:'raymond-gray-platform'},paths.intake),400);
 await request('private',paths.intake,sign({...b,siteId:f.site},paths.intake),400);
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_links')).rows[0].n,0);
 const first=await request('private',paths.intake,signed,201);
 assert.deepEqual(await request('private',paths.intake,signed,201),first);
 await request('private',paths.intake,sign({...b,concern:'conflicting payload'},paths.intake),409);
 const foreignResult=await request('foreign',paths.intake,sign(foreignB,paths.intake,f),201);
 assert.notEqual(first.requestId,foreignResult.requestId);
 const tracking={bookingId:b.bookingId,bookingReference:b.bookingReference};
 await request('private',paths.tracking,sign(tracking,paths.tracking),403);
 for(const who of [s,f]) await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),who.org,who.site,who.actor]);
 assert.deepEqual(await request('private',paths.tracking,sign(tracking,paths.tracking),200),{bookingReference:b.bookingReference,status:'open',version:1,pricing:{state:'unavailable'}});
 await request('private',paths.tracking,sign({bookingId:b.bookingId,bookingReference:'RGVS-99999'},paths.tracking),404);
 await request('private',paths.tracking,sign({bookingId:foreignB.bookingId,bookingReference:foreignB.bookingReference},paths.tracking),404);
 await request('foreign',paths.tracking,sign(tracking,paths.tracking,f),404);
 await request('private',paths.tracking,sign({...tracking,requestId:first.requestId},paths.tracking),400);
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_links')).rows[0].n,2);
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_deliveries')).rows[0].n,2);
 assert.equal((await owner.query('SELECT count(*)::int n FROM domain_events')).rows[0].n,2);
 console.log('Actual named Workerd service-binding entrypoint + restricted PG18: allowed signed intake/retry, private tracking redaction, cross-tenant two identities, default API & browser ingress denied, non-route/query/method/disabled/wrong-origin rejected, wrong/expired/missing/invalid/path/body signature and source/scope rejected, exactly two requests & receipts/events.');
}finally{if(mf)await mf.dispose();await runtime.end();await owner.end();}
