import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import pg from 'pg';
import {makePool} from '../../src/db.js';
import {digestBookingBody,bookingSignature} from '../../src/platform-booking-envelope.js';
import {vehicleServicesBookingPaths as paths} from '../../src/vehicle-services-booking-contract.js';
const own=new URL(process.env.VMMS_FIXTURE_OWNER_URL!),rt=new URL(process.env.VMMS_STAGE_FIXTURE_RUNTIME_URL!);
assert.equal(own.hostname,'127.0.0.1');assert.equal(rt.hostname,own.hostname);assert.equal(own.port,rt.port);assert.ok(Number(own.port)>10000);
assert.equal(own.pathname,'/raymond_gray_vmms');assert.equal(rt.pathname,own.pathname);assert.equal(own.username,'fixture_owner');assert.equal(rt.username,'vmms_runtime');
const owner=new pg.Pool({connectionString:own.toString()}),runtime=makePool(rt.toString());
const req=createRequire(import.meta.url);const {Miniflare}=createRequire(req.resolve('wrangler'))('miniflare');
const bundle=await readFile(process.env.VMMS_STAGE_LOCAL_API_BUNDLE!,'utf8');
const {privateKey,publicKey}=await generateKeyPair('RS256');
const jwk=await exportJWK(publicKey);Object.assign(jwk,{kid:'stage-fixture-key',alg:'RS256',use:'sig'});
const webDir=new URL('../../../web/',import.meta.url);
const webSource=(await readFile(new URL('src/cloudflare-staging-synthetic.ts',webDir),'utf8')).replace('__SYNTHETIC_PUBLIC_JWKS__',JSON.stringify({keys:[jwk]}));
await writeFile(new URL('src/cloudflare-staging-synthetic-bundled.ts',webDir),webSource);
await writeFile(new URL('wrangler.stage-local-web.json',webDir),JSON.stringify({name:'vmms-private-stage-web-proof',main:'src/cloudflare-staging-synthetic-bundled.ts',compatibility_date:'2026-12-23',workers_dev:false,preview_urls:false,alias:{jose:req.resolve('jose')}}));
const build=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--config','wrangler.stage-local-web.json','--outdir','stage-local-bundle'],{cwd:webDir,env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,WRANGLER_SEND_METRICS:'false'},encoding:'utf8',timeout:90000,maxBuffer:4*1024*1024});
if(build.status!==0)console.error((build.stdout??'')+'\n'+(build.stderr??''));assert.equal(build.status,0,'disabled synthetic web bundle failed');
const web=await readFile(new URL('stage-local-bundle/cloudflare-staging-synthetic-bundled.js',webDir),'utf8');
const caller="export default {async fetch(request,env){const u=new URL(request.url);const [_,kind,...parts]=u.pathname.split('/');const path='/'+parts.join('/');const base=kind==='browser'?'https://vmms-stage-fixture.invalid':kind.startsWith('default')?'https://vmms-staging-api.internal':kind==='wrong-origin'?'https://forbidden.invalid':'https://vmms-vehicle-services.internal';const target=kind==='browser'?env.BROWSER:kind==='default'?env.DEFAULT:kind==='default-missing'?env.DEFAULT_MISSING:kind==='default-invalid'?env.DEFAULT_INVALID:kind==='default-wrong'?env.DEFAULT_WRONG:kind==='default-nohash'?env.DEFAULT_NOHASH:kind==='default-badhash'?env.DEFAULT_BADHASH:kind==='default-blank'?env.DEFAULT_BLANK:kind==='default-no-named'?env.DEFAULT_NO_NAMED:kind==='named-missing-probe'?env.NAMED_MISSING_PROBE:kind==='manifest-missing'?env.MANIFEST_MISSING:kind==='manifest-expired'?env.MANIFEST_EXPIRED:kind==='foreign'?env.FOREIGN:kind==='disabled'?env.DISABLED:kind==='missing-dedicated'?env.MISSING_DEDICATED:kind==='missing-default'?env.MISSING_DEFAULT:env.PRIVATE;return target.fetch(new Request(base+path+u.search,{method:request.method,headers:new Headers(request.headers),body:['GET','HEAD'].includes(request.method)?undefined:request.body,duplex:'half'}));}}";
const manifest=(contents:string)=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});
const bind=(worker:string,exportName?:string)=>({type:'worker',worker,...(exportName?{exportName}:{})});
const hyperdrive={type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:rt.toString()}};
const dedicatedHyperdrive={...hyperdrive,id:'00000000000000000000000000000001'};
const text=(value:string)=>({type:'text',value});
const token='synthetic-stage-service-header-private-fixture-only-000000000';
const aud='a'.repeat(64),ownerAddress='synthetic-stage-owner@example.invalid',testId='synthetic-stage-service-test-client';
const issuer='https://access-stage-fixture.invalid';
const stageToken=async(payload:any,audience=aud,expiry='5m')=>new SignJWT(payload).setProtectedHeader({alg:'RS256',kid:'stage-fixture-key'}).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiry).sign(privateKey);
type Scope={org:string;site:string;actor:string;key:string;secret:string};
const syntheticScope=(suffix:string):Scope=>({org:randomUUID(),site:randomUUID(),actor:randomUUID(),key:'synthetic-stage-'+suffix,secret:'synthetic-stage-service-'+suffix+'-dedicated-secret-only-000000'});
const s=syntheticScope('primary'),f=syntheticScope('foreign');
const probeId=randomUUID();
const probeHash=createHash('sha256').update(probeId,'utf8').digest('hex');
const probe=(id=probeId,digest=probeHash)=>({STAGE_DEFAULT_SCOPE_PROBE_ID:text(id),STAGE_DEFAULT_SCOPE_PROBE_SHA256:text(digest)});
const booking={sourceSystem:'raymond-gray-vehicle-services',bookingId:'synthetic-stage-booking',revision:1,serviceKind:'repair',concern:'Synthetic repair',reportedContactName:null,reportedContactPhone:null,reportedVehicle:null,reportedContactEmail:'Synthetic-Stage-Email-Probe@EXAMPLE.invalid'};
const ref='RGVS-'+(BigInt('0x'+createHash('sha256').update(booking.bookingId).digest('hex').slice(0,12))%1000000000000n).toString().padStart(12,'0');
const tracked={bookingId:booking.bookingId,bookingReference:ref};
const approved=[
 ...[booking,{...booking,sourceSystem:'raymond-gray-platform'},{...booking,bookingReference:'RGVS-000000000001'},{...booking,concern:'Changed'},{...booking,reportedContactEmail:'Synthetic-Stage-Email-Probe-Changed@EXAMPLE.invalid'}].map(x=>({path:paths.intake,sha256:digestBookingBody(Buffer.from(JSON.stringify(x)))})),
 ...[tracked,{...tracked,bookingReference:'RGVS-99999'}].map(x=>({path:paths.tracking,sha256:digestBookingBody(Buffer.from(JSON.stringify(x)))}))
];
const manifestStart=Date.now(),allowlist=JSON.stringify({issuedAt:new Date(manifestStart-1000).toISOString(),expiresAt:new Date(manifestStart+10*60*1000).toISOString(),entries:approved});
const apiWorker=(name:string,scope:Scope,enabled:boolean,defaultBinding=true,dedicatedBinding=true,probeEnv:Record<string,any>=probe(),namedConfigured=true,fixtureManifest=allowlist)=>({config:{name,manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env:{...probeEnv,...(defaultBinding?{HYPERDRIVE:hyperdrive}:{}),...(dedicatedBinding?{HYPERDRIVE_VEHICLE_SERVICES_STAGE:dedicatedHyperdrive}:{}),SESSION_SECRET:text(token),...(namedConfigured?{VMMS_STAGE_VEHICLE_SERVICES_ENABLED:text(enabled?'true':'false'),VMMS_STAGE_FIXTURE_ALLOWLIST:text(fixtureManifest),VEHICLE_SERVICES_INTAKE_KEY_ID:text(scope.key),VEHICLE_SERVICES_INTAKE_HMAC_SECRET:text(scope.secret),VEHICLE_SERVICES_INTAKE_ORGANISATION_ID:text(scope.org),VEHICLE_SERVICES_INTAKE_SITE_ID:text(scope.site),VEHICLE_SERVICES_INTAKE_ACTOR_ID:text(scope.actor)}:{})}}});
let mf:any;
try{
 assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 const dir=new URL('../../migrations/',import.meta.url);
 const migrations=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();assert.equal(migrations.length,170);
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 for(const name of migrations){await owner.query(await readFile(new URL(name,dir),'utf8'));await owner.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);}
 const restricted=(await runtime.query("SELECT current_user='vmms_runtime' AS role,NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole) AS restricted,NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,NOT has_schema_privilege(current_user,'public','CREATE') AS no_create FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.ok(Object.values(restricted).every(v=>v===true));console.log('Actual restricted stage simulation role vmms_runtime, no password hash/schema CREATE.');
 for(const who of [s,f]){
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[who.org,'Synthetic organisation']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[who.site,who.org,'S','Synthetic site']);
  await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',[who.actor,who.key,'Synthetic service identity','not-a-credential']);
  await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[who.actor,who.site]);
  await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.intake',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),who.org,who.site,who.actor]);
 }
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[
  {config:{name:'fixture-caller',manifest:manifest(caller),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env:{PRIVATE:bind('fixture-api','VehicleServicesPrivate'),MANIFEST_MISSING:bind('fixture-manifest-missing','VehicleServicesPrivate'),MANIFEST_EXPIRED:bind('fixture-manifest-expired','VehicleServicesPrivate'),FOREIGN:bind('fixture-foreign','VehicleServicesPrivate'),DISABLED:bind('fixture-disabled','VehicleServicesPrivate'),MISSING_DEDICATED:bind('fixture-missing-dedicated','VehicleServicesPrivate'),MISSING_DEFAULT:bind('fixture-missing-default','VehicleServicesPrivate'),DEFAULT:bind('fixture-api'),DEFAULT_MISSING:bind('fixture-default-missing'),DEFAULT_INVALID:bind('fixture-default-invalid'),DEFAULT_WRONG:bind('fixture-default-wrong'),DEFAULT_NOHASH:bind('fixture-default-nohash'),DEFAULT_BADHASH:bind('fixture-default-badhash'),DEFAULT_BLANK:bind('fixture-default-blank'),DEFAULT_NO_NAMED:bind('fixture-default-no-named'),NAMED_MISSING_PROBE:bind('fixture-default-missing','VehicleServicesPrivate'),BROWSER:bind('fixture-web')}}},
  apiWorker('fixture-api',s,true),apiWorker('fixture-manifest-missing',s,true,true,true,probe(),true,''),apiWorker('fixture-manifest-expired',s,true,true,true,probe(),true,JSON.stringify({issuedAt:new Date(manifestStart-2000).toISOString(),expiresAt:new Date(manifestStart-1).toISOString(),entries:approved})),apiWorker('fixture-foreign',f,true),apiWorker('fixture-disabled',s,false),apiWorker('fixture-missing-dedicated',s,true,true,false),apiWorker('fixture-missing-default',s,true,false,true,{}),apiWorker('fixture-default-missing',s,true,true,true,{}),apiWorker('fixture-default-invalid',s,true,true,true,probe('*')),apiWorker('fixture-default-wrong',s,true,true,true,probe(randomUUID())),apiWorker('fixture-default-nohash',s,true,true,true,{STAGE_DEFAULT_SCOPE_PROBE_ID:text(probeId)}),apiWorker('fixture-default-badhash',s,true,true,true,probe(probeId,'invalid')),apiWorker('fixture-default-blank',s,true,true,true,probe('')),apiWorker('fixture-default-no-named',s,false,true,false,probe(),false),
  {config:{name:'fixture-web',manifest:manifest(web),compatibilityDate:'2026-12-23',env:{VMMS_STAGE_API:bind('fixture-api'),STAGE_ACCESS_AUD:text(aud),STAGE_TOKEN:text(token),STAGE_TEST_CLIENT_ID:text(testId),ASSETS:bind('fixture-assets')}}},
  {config:{name:'fixture-assets',manifest:manifest("export default {fetch(){return new Response('synthetic protected asset')}}"),compatibilityDate:'2026-12-23'}}
 ]});
 const base=await mf.ready;assert.equal(base.hostname,'127.0.0.1');
 const send=async(kind:string,path:string,status:number,init:any={})=>{
  const r=await fetch(new URL('/'+kind+path,base),{method:'GET',...init,redirect:'manual',signal:AbortSignal.timeout(20000)});
  const body=await r.text();assert.equal(r.status,status,kind+' '+path+' expected '+status+' got '+r.status);
  assert.ok(r.headers.get('cache-control')?.includes('no-store'));assert.ok(!body.toLowerCase().includes('synthetic-stage-email-probe'));
  try{return JSON.parse(body);}catch{return body;}
 };
 const ownerJwt=await stageToken({email:ownerAddress,sub:'synthetic-owner-subject'}),ownerHeaders={'cf-access-jwt-assertion':ownerJwt};
 await send('browser','/',404);
 await send('browser','/',404,{headers:{'cf-access-jwt-assertion':await stageToken({email:'foreign@example.invalid',sub:'foreign'})}});
 await send('browser','/',404,{headers:{'cf-access-jwt-assertion':await stageToken({email:ownerAddress,sub:'synthetic-owner'},'b'.repeat(64))}});
 await send('browser','/',404,{headers:{'cf-access-jwt-assertion':await stageToken({email:ownerAddress,sub:'synthetic-owner'},aud,'-10m')}});
 assert.equal(await send('browser','/',200,{headers:ownerHeaders}),'synthetic protected asset');
 const serviceHeaders={'cf-access-jwt-assertion':await stageToken({common_name:testId})};
 await send('browser','/',404,{headers:serviceHeaders});await send('browser','/',404,{headers:{...serviceHeaders,'x-vmms-stage-token':'wrong'}});
 assert.equal(await send('browser','/',200,{headers:{...serviceHeaders,'x-vmms-stage-token':token}}),'synthetic protected asset');
 await send('browser',paths.intake,405,{method:'POST',headers:ownerHeaders});
 await send('browser','/api/v1/auth/oidc/start',503,{headers:ownerHeaders});
 const health=await send('browser','/api/v1/stage-health',200,{headers:ownerHeaders});assert.equal(health.oidc,'disabled');assert.equal(health.evidence,'disabled');
 assert.deepEqual(await send('browser','/api/v1/session?spoof=1',200,{headers:{...ownerHeaders,cookie:'vmms_session=synthetic',authorization:'Bearer synthetic'}}),{authenticated:false});
 for(const kind of ['default-missing','default-invalid','default-wrong','default-nohash','default-badhash','default-blank']){await send(kind,'/api/v1/stage-health',503);await send(kind,'/api/v1/session',404,{headers:{cookie:'vmms_session=synthetic'}});}
 assert.deepEqual(await send('default-no-named','/api/v1/stage-health',200),health);assert.deepEqual(await send('default-no-named','/api/v1/session',200),{authenticated:false});await send('default-no-named','/api/v1/owner/session',200);console.log('Default read-only routes work with all named intake config absent.');
 await send('default','/api/v1/auth/oidc/start',404);await send('default','/api/v1/session?x=1',404);await send('default','/api/v1/session',404,{headers:{cookie:'vmms_session=synthetic'}});
 console.log('Synthetic read-only stage default and synthetic-equivalent owner policy passed: anonymous/wrong/expired audience denied, owner JWT allowed, test service JWT+header required, GET preview only POST 405, OIDC disabled, cookie/query filtering.');
 const sign=(body:any,path:string,who=s,deliveryId=randomUUID(),time=new Date().toISOString())=>{const bytes=Buffer.from(JSON.stringify(body));const detail={keyId:who.key,timestamp:time,deliveryId,bodyDigest:digestBookingBody(bytes)};return {method:'POST',body:JSON.stringify({payloadBase64:bytes.toString('base64')}),headers:{'Content-Type':'application/json','x-vehicle-services-key-id':detail.keyId,'x-vehicle-services-timestamp':detail.timestamp,'x-vehicle-services-delivery-id':detail.deliveryId,'x-vehicle-services-body-sha256':detail.bodyDigest,'x-vehicle-services-signature':bookingSignature(Buffer.from(who.secret),'POST',path,detail)}};};
 const signed=sign(booking,paths.intake);
 await send('default',paths.intake,404,signed);await send('browser',paths.intake,405,{...signed,headers:{...signed.headers,...ownerHeaders}});
 await send('manifest-missing',paths.intake,404,signed);await send('manifest-expired',paths.intake,404,signed);await send('private',paths.intake,404,sign({...booking,concern:'Unlisted exact payload'},paths.intake));
 await send('private',paths.intake,503,signed); // no schema ledger SELECT yet
 await owner.query('GRANT SELECT ON TABLE schema_migrations TO vmms_runtime'); // synthetic fixture only, explicit privilege review required on actual stage
 await owner.query("DELETE FROM schema_migrations WHERE name='375_vehicle_services_intake.sql'");
 await send('private',paths.intake,503,signed); // ledger mismatch
 await owner.query("INSERT INTO schema_migrations(name) VALUES('375_vehicle_services_intake.sql')");
 await send('disabled',paths.intake,503,signed);await send('missing-dedicated',paths.intake,503,signed);await send('wrong-origin',paths.intake,404,signed);await send('private',paths.intake+'?x=1',404,signed);
 await send('private',paths.pricing,404,signed);await send('private','/api/v1/session',404,signed);await send('private',paths.intake,404,{method:'GET'});
 await send('private',paths.intake,404,{...signed,headers:{'content-type':'application/json'}});await send('private',paths.intake,401,sign(booking,paths.intake,f));await send('private',paths.intake,401,sign(booking,paths.intake,s,randomUUID(),new Date(Date.now()-600000).toISOString()));
 await send('private',paths.intake,400,sign({...booking,sourceSystem:'raymond-gray-platform'},paths.intake));await send('private',paths.intake,400,sign({...booking,bookingReference:'RGVS-000000000001'},paths.intake));
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_links')).rows[0].n,0);
 const [first,retry]=await Promise.all([send('private',paths.intake,201,signed),send('private',paths.intake,201,signed)]);assert.deepEqual(first,retry);assert.deepEqual(await send('missing-default',paths.intake,201,signed),first);assert.deepEqual(await send('named-missing-probe',paths.intake,201,signed),first);console.log('Default scope probe guard: missing, invalid, blank, wrong UUID, missing or malformed digest all denied; named replay unaffected with absent probe settings.');assert.match(first.bookingReference,/^RGVS-[0-9]{12}$/);
 await send('private',paths.intake,409,sign({...booking,concern:'Changed'},paths.intake));await send('private',paths.intake,409,sign({...booking,reportedContactEmail:'Synthetic-Stage-Email-Probe-Changed@EXAMPLE.invalid'},paths.intake));
 const track={bookingId:booking.bookingId,bookingReference:first.bookingReference};await send('private',paths.tracking,403,sign(track,paths.tracking));
 for(const who of [s,f])await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'vehicle-services.booking.tracking',1,$4,'Synthetic grant',now()-interval '1 minute')",[randomUUID(),who.org,who.site,who.actor]);
 assert.deepEqual(await send('private',paths.tracking,200,sign(track,paths.tracking)),{bookingReference:first.bookingReference,status:'open',version:1,pricing:{state:'unavailable'}});
 await send('foreign',paths.tracking,404,sign(track,paths.tracking,f));await send('private',paths.tracking,404,sign({...track,bookingReference:'RGVS-99999'},paths.tracking));
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_links')).rows[0].n,1);
 assert.equal((await owner.query('SELECT count(*)::int n FROM vehicle_services_booking_deliveries')).rows[0].n,1);
 console.log('Stage-only private export: missing dedicated binding denied even with default; default binding absent named replay passed; ledger privilege/mismatch/disabled denial, strict named POST route, source/scope/signature denial, exact same retry, RGVS12 collision-safe current contract, email privacy, tracking grant and foreign tenant denied; one request/receipt.');
}finally{if(mf)await mf.dispose();await runtime.end();await owner.end();}
