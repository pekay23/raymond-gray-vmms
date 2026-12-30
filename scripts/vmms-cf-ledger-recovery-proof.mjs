import assert from 'node:assert/strict';
import {randomBytes,randomUUID,generateKeyPairSync,createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const required=['VMMS_INCIDENT_MINIFLARE_PACKAGE','VMMS_INCIDENT_FIXTURE_BUNDLE','VMMS_P01_WEB_FIXTURE_BUNDLE'];
for(const key of required)assert.ok(process.env[key],key+' is required from an isolated, reviewed local fixture');
const {Miniflare}=createRequire(resolve(process.env.VMMS_INCIDENT_MINIFLARE_PACKAGE))('miniflare');
const pg=createRequire(resolve('apps/api/package.json'))('pg');
const ownerPassword='synthetic-vmms-incident-ci-only',runtimePassword=randomBytes(24).toString('hex');
let owner,runtime,mf;
const fixtureAuth='synthetic-test-edge-only-'+'a'.repeat(64);
const requestPath='/api/v1/health';
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
try{
 assert.equal(process.env.CI,'true'); assert.equal(process.env.VMMS_P01_DISPOSABLE,'yes'); const portNo=Number(process.env.VMMS_P01_PG_PORT??55491);assert.ok(Number.isInteger(portNo)&&portNo>=1024&&portNo<=65535);
 const url=(role,password)=>'postgresql://'+role+':'+password+'@127.0.0.1:'+portNo+'/raymond_gray_vmms';
 owner=new pg.Pool({connectionString:url('fixture_owner',ownerPassword),connectionTimeoutMillis:2000});
 for(let i=0;i<40;i++){try{await owner.query('SELECT 1');break;}catch{if(i===39)throw Error('local fixture DB not ready');await new Promise(r=>setTimeout(r,500));}}
 assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 await owner.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD '"+runtimePassword+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const dir=new URL('file://'+resolve('apps/api/migrations')+'/');// Begin with the deployed ledger; rehearse the reviewed 377 upgrade below.
 const names=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&Number(x.slice(0,3))<=376).sort();assert.equal(names.length,171);
 for(const n of names){const c=await owner.connect();try{await c.query('BEGIN');await c.query(await readFile(new URL(n,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw Error('migration '+n+' failed',{cause:e})}finally{c.release()}}
 const grants=(await owner.query(grantQuery)).rows;for(const row of grants){assert.equal(row.is_grantable,false);assert.ok(!['TRUNCATE','CREATE'].includes(row.privilege_type));await owner.query(row.statement)}
 const bridgeProof=false;
 const upgrades=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&Number(x.slice(0,3))>376 && Number(x.slice(0,3))<=397).sort();
 for(const upgrade of (bridgeProof?upgrades.slice(0,1):upgrades)){
  const c=await owner.connect();try{await c.query('BEGIN');await c.query(await readFile(new URL(upgrade,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[upgrade]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  names.push(upgrade);
 }
 await owner.query('GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.schema_migrations TO vmms_cf_runtime');
 const majors=await owner.query("SELECT current_setting('server_version_num')::int/10000 AS major");assert.equal(majors.rows[0].major,17);
 runtime=new pg.Pool({connectionString:url('vmms_cf_runtime',runtimePassword)});const role=(await runtime.query("SELECT current_user='vmms_cf_runtime' AS role,NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS restricted,NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,NOT has_schema_privilege(current_user,'public','CREATE') AS no_create FROM pg_roles WHERE rolname=current_user")).rows[0];assert.ok(Object.values(role).every(v=>v===true));
 const bundle=await readFile(resolve(process.env.VMMS_INCIDENT_FIXTURE_BUNDLE),'utf8'),src=await readFile('./apps/api/src/cloudflare-production-config.ts','utf8');
 const clientId=src.match(/const productionVmmsClientId='([^']+)'/)[1];const txt=value=>({type:'text',value});const canonical='https://vmms.raymond-gray.org',issuer='https://auth.raymond-gray.org/api/auth';
 const env={HYPERDRIVE:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:url('vmms_cf_runtime',runtimePassword)}},AUTH_PRODUCTION:{type:'worker',worker:'synthetic-auth-fixture'},VMMS_EDGE_TOKEN:txt(fixtureAuth),SESSION_SECRET:txt('f'.repeat(64)),OIDC_CLIENT_SECRET:txt('b'.repeat(64)),OIDC_CLIENT_ID:txt(clientId),OIDC_ISSUER:txt(issuer),WEB_ORIGIN:txt(canonical),OIDC_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/callback'),OIDC_LOGOUT_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/logout/callback'),OIDC_REQUIRE_MFA_ASSURANCE:txt('true'),STAFF_MESSAGES_ENABLED:txt('false'),EVIDENCE_MODE:txt('disabled'),CLOUDFLARE_PRODUCTION_ENABLED:txt('true')};
 const hvBundle=process.env.VMMS_HV_FIXTURE_BUNDLE?await readFile(resolve(process.env.VMMS_HV_FIXTURE_BUNDLE),'utf8'):null;
 const edgeBundle=process.env.VMMS_EDGE_BRIDGE_BUNDLE?await readFile(resolve(process.env.VMMS_EDGE_BRIDGE_BUNDLE),'utf8'):null;
 const bridgeBundle=process.env.VMMS_HV_BRIDGE_BUNDLE?await readFile(resolve(process.env.VMMS_HV_BRIDGE_BUNDLE),'utf8'):null;
 assert.equal(Boolean(hvBundle),Boolean(bridgeBundle),'HV rollout proof requires both exact bundles.');
 const manifest=contents=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});
 const caller=`export default { fetch(r,env){let u=new URL(r.url);let mode=u.pathname.split('/')[1];let path='/'+u.pathname.split('/').slice(2).join('/');let h=new Headers();if(r.headers.has('cookie'))h.set('cookie',r.headers.get('cookie'));if(mode!=='missing')h.set('x-vmms-edge-to-api',mode==='bad'?'bad':env.FIXTURE_EDGE);if(mode!=='missing-ip')h.set('x-vmms-verified-client-ip','192.0.2.10');return env.API.fetch(new Request((mode==='wrong-origin'?'https://forbidden.invalid':'https://vmms-production-api.internal')+path+u.search,{headers:h,redirect:'manual'}));}}`;
 // Synthetic staff identity and two separate organisations/sites in the isolated CI DB.
 const org=randomUUID(),site=randomUUID(),actor=randomUUID(),foreignOrg=randomUUID(),foreignSite=randomUUID(),subject='synthetic-vmms-incident-subject',ordinary=randomUUID(),ordinarySubject='synthetic-ordinary-subject',advisor=randomUUID(),advisorSubject='synthetic-advisor-subject';
 for(const [o,s] of [[org,site],[foreignOrg,foreignSite]]){await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[o,'Synthetic incident org']);await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[s,o,'SYN','Synthetic incident site']);}
 await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,'synthetic-incident','Synthetic incident account','not-a-credential')",[actor]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,site]);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,subject,actor]);
 await owner.query("INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,'system-administrator',$3,$3)",[org,site,actor]);
 await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,'synthetic-ordinary','Synthetic ordinary account','not-a-credential')",[ordinary]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,false)',[ordinary,site]);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,ordinarySubject,ordinary]);
 await owner.query("INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,'vmms-operator',$3,$3)",[org,site,ordinary]);
 await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,'synthetic-advisor','Synthetic advisor account','not-a-credential')",[advisor]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,false)',[advisor,site]);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,advisorSubject,advisor]);
 await owner.query("INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,'service-advisor',$3,$3)",[org,site,advisor]);
 const ownVin='Z'.repeat(12)+'12345',ambigA='Z'.repeat(12)+'54321',ambigB='Y'.repeat(12)+'54321',foreignSameSuffix='X'.repeat(12)+'12345',foreignOnly='X'.repeat(12)+'33333';
 const vehicles={};
 for(const [o,st,vin] of [[org,site,ownVin],[org,site,ambigA],[org,site,ambigB],[foreignOrg,foreignSite,foreignSameSuffix],[foreignOrg,foreignSite,foreignOnly]]){const id=randomUUID();vehicles[vin]=id;await owner.query("INSERT INTO vehicles(id,organisation_id,vin,make,model) VALUES($1,$2,$3,'Synthetic','Fixture')",[id,o,vin]);await owner.query('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[randomUUID(),o,st,id]);}
 const kp=generateKeyPairSync('rsa',{modulusLength:2048});const pub=kp.publicKey.export({format:'jwk'}),priv=kp.privateKey.export({format:'jwk'});
 // Auth provider is a local Workerd service. Never contact actual Auth; assert PKCE and client secret; sign synthetic issuer claims.
 const authSource=`const issuer=${JSON.stringify(issuer)},aud=${JSON.stringify(clientId)},subject=${JSON.stringify(subject)},ordinarySubject=${JSON.stringify(ordinarySubject)},advisorSubject=${JSON.stringify(advisorSubject)},pub=${JSON.stringify(pub)},priv=${JSON.stringify(priv)};
 const enc=new TextEncoder();const b64=v=>btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
 const text=x=>b64(enc.encode(JSON.stringify(x)));
 export default {async fetch(req){const p=new URL(req.url).pathname;
 if(p.endsWith('.well-known/openid-configuration'))return Response.json({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',end_session_endpoint:issuer+'/logout',jwks_uri:issuer+'/jwks',response_types_supported:['code'],subject_types_supported:['public'],id_token_signing_alg_values_supported:['RS256'],token_endpoint_auth_methods_supported:['client_secret_basic'],code_challenge_methods_supported:['S256']});
 if(p.endsWith('/jwks'))return Response.json({keys:[{...pub,kid:'synthetic',use:'sig',alg:'RS256'}]});
 if(p.endsWith('/token')){const f=new URLSearchParams(await req.text());let c;try{c=JSON.parse(atob(f.get('code')))}catch{return Response.json({error:'invalid_grant'},{status:400})};if(req.headers.get('authorization')!=='Basic '+btoa(aud+':'+ 'b'.repeat(64))||b64(await crypto.subtle.digest('SHA-256',enc.encode(f.get('code_verifier'))))!==c.challenge||f.get('grant_type')!=='authorization_code')return Response.json({error:'invalid_grant'},{status:400});const iat=Math.floor(Date.now()/1000),claims={iss:issuer,sub:c.unknown?'synthetic-unapproved':c.ordinary?ordinarySubject:c.advisor?advisorSubject:subject,aud,nonce:c.nonce,iat,exp:iat+300,sid:'synthetic-fixture-session',...(c.mfa?{acr:'urn:raymond-gray:auth:mfa',amr:['pwd','mfa']}:{amr:['pwd']})};const ss=text({alg:'RS256',typ:'JWT',kid:'synthetic'})+'.'+text(claims);const key=await crypto.subtle.importKey('jwk',priv,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);return Response.json({access_token:'synthetic-fixture-access',token_type:'Bearer',id_token:ss+'.'+b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(ss)))})}
 return new Response(null,{status:404})}};`;

 const webBundle=await readFile(resolve(process.env.VMMS_P01_WEB_FIXTURE_BUNDLE),'utf8');
 const browserCaller="export default {fetch(r,e){const u=new URL(r.url);const h=new Headers(r.headers);h.set('cf-connecting-ip','192.0.2.11');return e.WEB.fetch(new Request('https://vmms.raymond-gray.org'+u.pathname+u.search,{method:r.method,headers:h,redirect:'manual'}));}}";
 const syntheticAssets="export default {fetch(r){return new URL(r.url).pathname==='/'?new Response('<!doctype html><h1>Synthetic P01 shell</h1>',{headers:{'Content-Type':'text/html'}}):new Response(null,{status:404});}}";
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'fixture-caller',manifest:manifest(caller),compatibilityDate:'2026-12-23',env:{FIXTURE_EDGE:txt(fixtureAuth),API:{type:'worker',worker:'fixture-api'}}}},...(edgeBundle?[{config:{name:'edge-bridge',manifest:manifest(edgeBundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}}]:[]),...(hvBundle&&bridgeBundle?[
  {config:{name:'hv-candidate',manifest:manifest(hvBundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}},
  {config:{name:'hv-bridge',manifest:manifest(bridgeBundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}}
 ]:[]),{config:{name:'fixture-api-offline',manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env:{...env,HYPERDRIVE:{...env.HYPERDRIVE,dev:{remote:false,connectionString:url('vmms_cf_runtime',runtimePassword).replace(':'+portNo+'/',':1/')}}}}},{config:{name:'fixture-api',manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}},{config:{name:'synthetic-auth-fixture',manifest:manifest(authSource),compatibilityDate:'2026-12-23'}},{config:{name:'p01-web',manifest:manifest(webBundle),compatibilityDate:'2026-11-10',env:{VMMS_DEPLOYMENT_STAGE:txt('production'),VMMS_API_ORIGIN:txt('https://api.raymond-gray.org'),VMMS_EDGE_TOKEN:txt(fixtureAuth),VMMS_API:{type:'worker',worker:'fixture-api'},ASSETS:{type:'worker',worker:'p01-assets'}}}},{config:{name:'p01-web-missing',manifest:manifest(webBundle),compatibilityDate:'2026-11-10',env:{VMMS_DEPLOYMENT_STAGE:txt('production'),VMMS_API_ORIGIN:txt('https://fixture-unreachable.invalid'),VMMS_EDGE_TOKEN:txt(fixtureAuth),ASSETS:{type:'worker',worker:'p01-assets'}}}},{config:{name:'p01-assets',manifest:manifest(syntheticAssets),compatibilityDate:'2026-11-10'}},{config:{name:'p01-browser',manifest:manifest(browserCaller),compatibilityDate:'2026-11-10',env:{WEB:{type:'worker',worker:'p01-web'}}}}]});
 const origin=await mf.ready;assert.equal(origin.hostname,'127.0.0.1');
 const offline=await (await mf.getWorker('fixture-api-offline')).fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(offline.status,503);assert.equal((await offline.json()).error.code,'VMMS_PRODUCTION_PREFLIGHT_FAILED');
 const check=async(mode,path,status,predicate)=>{const r=await fetch(new URL('/'+mode+path,origin),{signal:AbortSignal.timeout(20000)});let json=await r.json();assert.equal(r.status,status,mode+' '+path+' '+String(json?.error?.code??''));assert.ok(predicate(json));};
 for(const mode of ['missing','bad','wrong-origin','missing-ip'])await check(mode,requestPath,403,x=>x.error.code==='VERIFIED_INGRESS_REQUIRED');
 // Reproduce exact prior live ledger ACL drift; narrow revoke and assert no mutation.
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('REVOKE INSERT,UPDATE,DELETE ON TABLE public.schema_migrations FROM vmms_cf_runtime');
 const acl=(await runtime.query("SELECT has_table_privilege(current_user,'public.schema_migrations','SELECT') AND NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS readonly")).rows[0];assert.equal(acl.readonly,true);
 for(const stmt of ["INSERT INTO schema_migrations(name) VALUES('synthetic-denied.sql')","UPDATE schema_migrations SET name=name WHERE false","DELETE FROM schema_migrations WHERE false"])await assert.rejects(()=>runtime.query(stmt),e=>e.code==='42501');

 await check('valid',requestPath,200,x=>x.status==='ready');
 if(bridgeProof){
  for(const upgrade of upgrades.slice(1,3)){
   const c=await owner.connect();try{await c.query('BEGIN');await c.query(await readFile(new URL(upgrade,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[upgrade]);await c.query('COMMIT');}
   catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}names.push(upgrade);
   await check('valid',requestPath,200,x=>x.status==='ready');
  }
  await check('valid',requestPath,200,x=>x.status==='ready');
 }
 // A matching ledger is insufficient without the reviewed correction and lock grants.
 await owner.query('REVOKE UPDATE (registration) ON public.vehicles FROM vmms_cf_runtime');
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('GRANT UPDATE (registration) ON public.vehicles TO vmms_cf_runtime');
 await owner.query('REVOKE EXECUTE ON FUNCTION public.lock_vehicle_payroll_grant(text) FROM vmms_cf_runtime');
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('GRANT EXECUTE ON FUNCTION public.lock_vehicle_payroll_grant(text) TO vmms_cf_runtime');
 await check('valid',requestPath,200,x=>x.status==='ready');
 if(!bridgeProof){
 await owner.query('GRANT SELECT ON public.staff_identity_owner_actions TO vmms_cf_runtime');
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('REVOKE SELECT ON public.staff_identity_owner_actions FROM vmms_cf_runtime');
 await check('valid',requestPath,200,x=>x.status==='ready');
 }
 for(const path of ['/api/v1/session','/api/v1/owner/session'])await check('valid',path,200,x=>Object.keys(x).length===1&&x.authenticated===false);
 await check('valid','/api/v1/sites/00000000-0000-4000-8000-000000000001/evidence/intents/00000000-0000-4000-8000-000000000002/content',503,x=>x.error.code==='EVIDENCE_FEATURE_DISABLED');
 // Normal signed browser-bound OAuth flow, approved subject + MFA; negative unknown subject and missing MFA.
 const browser=await mf.getWorker('p01-browser');const webFetch=(path,opts={})=>browser.fetch('https://synthetic-browser.invalid'+path,{...opts,redirect:'manual'});
 const shell=await webFetch('/');assert.equal(shell.status,200);assert.match(await shell.text(),/Synthetic P01 shell/);
 const webHealth=await webFetch('/api/v1/health',{headers:{'x-vmms-edge-to-api':'forged-browser-edge','x-vmms-verified-client-ip':'forged'}});assert.equal(webHealth.status,200);assert.equal((await webHealth.json()).status,'ready');
 for(const p of ['/api/v1/session','/api/v1/owner/session']){const r=await webFetch(p);assert.equal(r.status,200);assert.deepEqual(await r.json(),{authenticated:false});}
 const missingBinding=await (await mf.getWorker('p01-web-missing')).fetch('https://vmms.raymond-gray.org/api/v1/health');assert.equal(missingBinding.status,503);assert.equal((await missingBinding.json()).error.code,'API_BINDING_UNAVAILABLE');const rootApi=await webFetch('/api');assert.equal(rootApi.status,503);assert.equal((await rootApi.json()).error.code,'API_BINDING_UNAVAILABLE');
 const login=async(mfa,unknown=false,ordinary=false,advisor=false)=>{const start=await webFetch('/api/v1/auth/oidc/start');if(start.status!==302){const b=await start.clone().json().catch(()=>null);const raw=b?.error?.code;const c=typeof raw==='string'&&/^[A-Z0-9_]{1,50}$/.test(raw)?raw:'NON_JSON_OR_UNCLASSIFIED';throw Error('Synthetic start response '+start.status+' '+c+' case '+(ordinary?'ordinary':unknown?'unknown':mfa?'mfa':'no-mfa'));}const loc=new URL(start.headers.get('location'));assert.equal(loc.origin,'https://auth.raymond-gray.org');assert.equal(loc.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');assert.equal(loc.searchParams.get('code_challenge_method'),'S256');const binding=start.headers.getSetCookie().find(x=>x.startsWith('vmms_oidc_')).split(';')[0];const c=Buffer.from(JSON.stringify({mfa,unknown,ordinary,advisor,nonce:loc.searchParams.get('nonce'),challenge:loc.searchParams.get('code_challenge')})).toString('base64');const cb=new URL('/api/v1/auth/oidc/callback','https://synthetic-browser.invalid');cb.searchParams.set('state',loc.searchParams.get('state'));cb.searchParams.set('code',c);const result=await webFetch(cb.pathname+cb.search,{headers:{cookie:binding}});if(result.status!==302){const body=await result.clone().json().catch(()=>null);const raw=body?.error?.code;const code=typeof raw==='string'&&/^[A-Z0-9_]{1,50}$/.test(raw)?raw:'NON_JSON_OR_UNCLASSIFIED';throw Error('Synthetic callback response '+result.status+' '+code+' case '+(ordinary?'ordinary':unknown?'unknown':mfa?'mfa':'no-mfa'));}return result;};
 for(const [mfa,unknown,reason] of [[false,false,'failed'],[true,true,'not-approved']]){const r=await login(mfa,unknown);assert.equal(r.status,302);assert.equal(new URL(r.headers.get('location')).searchParams.get('signin'),reason);assert.ok(!r.headers.getSetCookie().some(x=>x.startsWith('vmms_session=')));}
 const accepted=await login(true);assert.equal(accepted.status,302);assert.equal(new URL(accepted.headers.get('location')).origin,canonical);const cookie=accepted.headers.getSetCookie().find(x=>x.startsWith('vmms_session=')).split(';')[0];const session=await webFetch('/api/v1/session',{headers:{cookie}});assert.equal(session.status,200);const s=await session.json();assert.equal(s.authenticated,true);assert.equal(s.user.id,actor);assert.equal(s.sites.length,1);assert.equal(s.sites[0].id,site);assert.ok(s.sites[0].roleCodes.includes('system-administrator'));
 const ownRead=await webFetch('/api/v1/sites/'+site+'/work-orders',{headers:{cookie}});assert.equal(ownRead.status,200);
 const crossRead=await webFetch('/api/v1/sites/'+foreignSite+'/work-orders',{headers:{cookie}});assert.ok([403,404].includes(crossRead.status));
 const ordinaryLogin=await login(true,false,true);assert.equal(ordinaryLogin.status,302);const ordinaryCookie=ordinaryLogin.headers.getSetCookie().find(x=>x.startsWith('vmms_session=')).split(';')[0];const ordinarySession=await fetch(new URL('/valid/api/v1/session',origin),{headers:{cookie:ordinaryCookie}});assert.equal(ordinarySession.status,200);const ordinaryInfo=await ordinarySession.json();assert.equal(ordinaryInfo.authenticated,true);assert.equal(ordinaryInfo.user.id,ordinary);assert.deepEqual(ordinaryInfo.sites[0].roleCodes,['vmms-operator']);const ordinaryRead=await fetch(new URL('/valid/api/v1/sites/'+site+'/work-orders',origin),{headers:{cookie:ordinaryCookie}});assert.equal(ordinaryRead.status,403);assert.equal((await ordinaryRead.json()).error.code,'WORK_ROLE_REQUIRED');
 // VIN history keeps exact active #18 suffix matching; no role/command expansion.
 const adminHistory=await webFetch('/api/v1/sites/'+site+'/service-history?vin='+ownVin,{headers:{cookie}});assert.equal(adminHistory.status,403);assert.equal((await adminHistory.json()).error.code,'SERVICE_HISTORY_ROLE_REQUIRED');
 const advisorLogin=await login(true,false,false,true);assert.equal(advisorLogin.status,302);const advisorCookie=advisorLogin.headers.getSetCookie().find(x=>x.startsWith('vmms_session=')).split(';')[0];const advisorSession=await webFetch('/api/v1/session',{headers:{cookie:advisorCookie}});assert.equal(advisorSession.status,200);const adv=await advisorSession.json();assert.equal(adv.user.id,advisor);assert.deepEqual(adv.sites[0].roleCodes,['service-advisor']);
 const history=async(vin,siteId=site)=>{const r=await webFetch('/api/v1/sites/'+siteId+'/service-history?vin='+vin,{headers:{cookie:advisorCookie}});assert.equal(r.status,200,'synthetic VIN read');return r.json();};
 for(const v of [ownVin,'12345',ambigA]){const h=await history(v);const expected=v===ambigA?ambigA:ownVin;assert.equal(h.vehicle.id,vehicles[expected]);assert.equal(h.vehicle.vin,expected);assert.deepEqual(h.items,[]);}
 for(const v of ['54321','99999','33333',foreignOnly,foreignSameSuffix]){const h=await history(v);assert.equal(h.vehicle,null);assert.deepEqual(h.items,[]);assert.equal(h.pagination.totalItems,0);}
 const foreignHistory=await webFetch('/api/v1/sites/'+foreignSite+'/service-history?vin=33333',{headers:{cookie:advisorCookie}});assert.equal(foreignHistory.status,403);assert.equal((await foreignHistory.json()).error.code,'SITE_FORBIDDEN');
 console.log('Exact live VIN suffix behavior: full+unique+same-site full, ambiguous/missing/foreign-only denied without disclosure, cross-site403; system-administrator did not gain service-history role.');
 // New decision tables must remain append-only for the Cloudflare runtime.
 await owner.query('GRANT UPDATE ON public.work_order_g2_decisions TO vmms_cf_runtime');
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('REVOKE UPDATE ON public.work_order_g2_decisions FROM vmms_cf_runtime');
 await check('valid',requestPath,200,x=>x.status==='ready');
 await check('valid','/api/v1/sites/00000000-0000-4000-8000-000000000001/g2-review-queue',401,x=>!!x.error);
 // Correct count and marker but one replaced name must fail closed.
 await owner.query("UPDATE schema_migrations SET name='synthetic_replaced.sql' WHERE name=$1",[names[0]]);
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query("UPDATE schema_migrations SET name=$1 WHERE name='synthetic_replaced.sql'",[names[0]]);

 await owner.query("INSERT INTO schema_migrations(name) VALUES('synthetic_schema_drift.sql')");
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query("DELETE FROM schema_migrations WHERE name='synthetic_schema_drift.sql'");
 await check('valid',requestPath,200,x=>x.status==='ready');
 // The bridge must stay ready on the exact old ledger, then on the new one.
 const revocationMigration='398_ev_report_share_revocations.sql';
 assert.equal((await owner.query("SELECT to_regclass('public.ev_report_share_revocations') AS t")).rows[0].t,null);
 await check('valid',requestPath,200,x=>x.status==='ready');
 const upgradeClient=await owner.connect();
 try{
  await upgradeClient.query('BEGIN');
  await upgradeClient.query(await readFile(new URL(revocationMigration,dir),'utf8'));
  await upgradeClient.query('INSERT INTO schema_migrations(name) VALUES($1)',[revocationMigration]);
  await upgradeClient.query('COMMIT');
 }catch(e){await upgradeClient.query('ROLLBACK');throw e;}finally{upgradeClient.release();}
 names.push(revocationMigration);
 await check('valid',requestPath,200,x=>x.status==='ready');
 await owner.query('GRANT UPDATE ON public.ev_report_share_revocations TO vmms_cf_runtime');
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('REVOKE UPDATE ON public.ev_report_share_revocations FROM vmms_cf_runtime');
 await check('valid',requestPath,200,x=>x.status==='ready');
 console.log('EV bridge: both exact ledgers ready; excess revocation-table privilege denied.');
 if(hvBundle&&bridgeBundle){
  async function workerHealth(name,status){
   const r=await (await mf.getWorker(name)).fetch('https://vmms-production-api.internal/api/v1/health',{
    headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
   const body=await r.json();assert.equal(r.status,status,name);assert.equal(status===200?body.status:body.error.code,
    status===200?'ready':'VMMS_PRODUCTION_PREFLIGHT_FAILED',name);
  }
  await workerHealth('hv-bridge',200);await workerHealth('hv-candidate',503);
  const hv='399_hv_permit_workflow.sql',client=await owner.connect();
  // Prove 399 with a separate, non-superuser migration identity. These
  // privileges are provisioned only in this disposable synthetic cluster.
  await owner.query('CREATE ROLE vmms_hv_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
  await owner.query('GRANT USAGE,CREATE ON SCHEMA public TO vmms_hv_migrator');
  await owner.query('GRANT REFERENCES ON public.aggregate_roots,public.staff_users,public.vehicle_technical_policy_packages,public.work_orders TO vmms_hv_migrator');
  await owner.query('GRANT INSERT ON public.schema_migrations TO vmms_hv_migrator');
  try{await client.query('BEGIN');await client.query('SET LOCAL ROLE vmms_hv_migrator');await client.query(await readFile(new URL(hv,dir),'utf8'));
   await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[hv]);await client.query('COMMIT');}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
  const source=await readFile('apps/api/src/cloudflare-hv-candidate.ts','utf8');
  const sql=source.match(/const checked=await c\.query\(`([\s\S]*?)`,/)[1].replaceAll('${reviewedProductionLedger.length}',String(names.length+1));
  const diagnostic=await runtime.query(sql,[[...names,hv]]);
  assert.ok(Object.values(diagnostic.rows[0]).every(v=>v===true),'HV metadata predicates: '+JSON.stringify(Object.entries(diagnostic.rows[0]).filter(([,v])=>v!==true)));
  await workerHealth('hv-bridge',200);await workerHealth('hv-candidate',200);
  await owner.query('GRANT UPDATE ON public.hv_permit_history TO vmms_cf_runtime');
  await workerHealth('hv-bridge',503);await workerHealth('hv-candidate',503);
  await owner.query('REVOKE UPDATE ON public.hv_permit_history FROM vmms_cf_runtime');
  await workerHealth('hv-bridge',200);await workerHealth('hv-candidate',200);
  console.log('PASS HV bridge on 398/399, strict candidate on 399, old-worker rollback hazard and excess privilege denial.');
  if(edgeBundle){
   await owner.query('REVOKE SELECT ON public.vehicle_employee_profiles,public.remuneration_statement_revisions,public.partner_claims,public.partner_claim_agreements,public.partner_claim_managers,public.technician_reservations,public.vehicle_hr_requests,public.vehicle_hr_decisions,public.vehicle_attendance_events,public.vehicle_hr_documents FROM vmms_cf_runtime');
   await workerHealth('edge-bridge',200);
   const edgeMigration='400_edge_personal_partner_hr_read.sql',c=await owner.connect();
   try{await c.query('BEGIN');await c.query(await readFile(new URL(edgeMigration,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[edgeMigration]);await c.query('COMMIT');}
   catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
   await workerHealth('edge-bridge',200);await workerHealth('hv-candidate',503);
   await owner.query('REVOKE SELECT ON public.vehicle_employee_profiles FROM vmms_cf_runtime');
   await workerHealth('edge-bridge',503);
   await owner.query('GRANT SELECT ON public.vehicle_employee_profiles TO vmms_cf_runtime');
   await workerHealth('edge-bridge',200);
   console.log('PASS edge bridge on 399/400, old worker rejects 400, missing profile privilege denied.');
  }

 }
 const artifactPath=resolve(process.env.VMMS_INCIDENT_FIXTURE_BUNDLE);const sha=async p=>createHash('sha256').update(await readFile(p)).digest('hex');console.log(JSON.stringify({verifiedBundleSHA256:await sha(artifactPath),verifiedSourceMapSHA256:await sha(artifactPath+'.map'),verificationConfigSHA256:await sha(resolve('apps/api/wrangler.production.jsonc')),ledgerCount:names.length,webBundleSHA256:await sha(resolve(process.env.VMMS_P01_WEB_FIXTURE_BUNDLE)),webSourceSHA256:await sha(resolve('apps/web/src/worker.ts'))}));
 console.log('Actual Workerd release proof: '+names.length+' migrations PG17, '+grants.length+' explicit baseline grants, restricted runtime, 4 ingress denies, health ready, 2 anonymous sessions, evidence blocked, ledger ACL drift and same-count replacement denied, exact current ledger restored/ready; approved MFA synthetic session, unknown and non-MFA denied, own-site read allowed, foreign site and ordinary non-work-order role denied; exact #9 web binding and #18 VIN suffix regression.');
}catch(e){console.error('Local proof failed:',e?.name,e?.message?.replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[redacted]'), e?.stack?.split('\n').find(x=>x.includes('vmms-p01-workerd-proof.mjs:'))?.match(/vmms-api-incident-pg17-proof\.mjs:\d+:\d+/)?.[0]??'no-line');process.exitCode=1}
finally{if(mf)await mf.dispose().catch(()=>undefined);if(runtime)await runtime.end().catch(()=>undefined);if(owner)await owner.end().catch(()=>undefined);}
