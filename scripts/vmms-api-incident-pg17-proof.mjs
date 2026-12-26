import assert from 'node:assert/strict';
import {randomBytes,randomUUID,generateKeyPairSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const required=['VMMS_INCIDENT_MINIFLARE_PACKAGE','VMMS_INCIDENT_FIXTURE_BUNDLE'];
for(const key of required)assert.ok(process.env[key],key+' is required from an isolated, reviewed local fixture');
const {Miniflare}=createRequire(resolve(process.env.VMMS_INCIDENT_MINIFLARE_PACKAGE))('miniflare');
import pg from 'pg';
const prefix='vmms-incident-local-'+randomBytes(6).toString('hex'), ownerPassword='synthetic-vmms-incident-ci-only',runtimePassword=randomBytes(24).toString('hex');
const safeEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>['PATH','HOME','TMPDIR','LANG','LC_ALL'].includes(k)));
const docker=(args,env=safeEnv)=>{const p=spawnSync('docker',['--context','orbstack',...args],{env,encoding:'utf8',timeout:30000});if(p.status!==0)throw Error('local Docker '+args[0]+' failed');return p.stdout.trim();};
let owner,runtime,mf,created=false;
const fixtureAuth='synthetic-test-edge-only-'+'a'.repeat(64);
const requestPath='/api/v1/health';
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
try{
 assert.equal(process.env.CI,'true'); const portNo=55491;
 const url=(role,password)=>'postgresql://'+role+':'+password+'@127.0.0.1:'+portNo+'/raymond_gray_vmms';
 owner=new pg.Pool({connectionString:url('fixture_owner',ownerPassword),connectionTimeoutMillis:2000});
 for(let i=0;i<40;i++){try{await owner.query('SELECT 1');break;}catch{if(i===39)throw Error('local fixture DB not ready');await new Promise(r=>setTimeout(r,500));}}
 assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 await owner.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD '"+runtimePassword+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const dir=new URL('file://'+resolve('apps/api/migrations')+'/');const names=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();assert.equal(names.length,171);
 for(const n of names){const c=await owner.connect();try{await c.query('BEGIN');await c.query(await readFile(new URL(n,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw Error('migration '+n+' failed')}finally{c.release()}}
 const grants=(await owner.query(grantQuery)).rows;for(const row of grants){assert.equal(row.is_grantable,false);assert.ok(!['TRUNCATE','CREATE'].includes(row.privilege_type));await owner.query(row.statement)}
 await owner.query('GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.schema_migrations TO vmms_cf_runtime');
 const majors=await owner.query("SELECT current_setting('server_version_num')::int/10000 AS major");assert.equal(majors.rows[0].major,17);
 runtime=new pg.Pool({connectionString:url('vmms_cf_runtime',runtimePassword)});const role=(await runtime.query("SELECT current_user='vmms_cf_runtime' AS role,NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS restricted,NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,NOT has_schema_privilege(current_user,'public','CREATE') AS no_create FROM pg_roles WHERE rolname=current_user")).rows[0];assert.ok(Object.values(role).every(v=>v===true));
 const bundle=await readFile(resolve(process.env.VMMS_INCIDENT_FIXTURE_BUNDLE),'utf8'),src=await readFile('./apps/api/src/cloudflare-production-config.ts','utf8');
 const clientId=src.match(/const clientId='([^']+)'/)[1];const txt=value=>({type:'text',value});const canonical='https://vmms.raymond-gray.org',issuer='https://auth.raymond-gray.org/api/auth';
 const env={HYPERDRIVE:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:url('vmms_cf_runtime',runtimePassword)}},AUTH_PRODUCTION:{type:'worker',worker:'synthetic-auth-fixture'},VMMS_EDGE_TOKEN:txt(fixtureAuth),SESSION_SECRET:txt('f'.repeat(64)),OIDC_CLIENT_SECRET:txt('b'.repeat(64)),OIDC_CLIENT_ID:txt(clientId),OIDC_ISSUER:txt(issuer),WEB_ORIGIN:txt(canonical),OIDC_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/callback'),OIDC_LOGOUT_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/logout/callback'),OIDC_REQUIRE_MFA_ASSURANCE:txt('true'),STAFF_MESSAGES_ENABLED:txt('false'),EVIDENCE_MODE:txt('disabled'),CLOUDFLARE_PRODUCTION_ENABLED:txt('true')};
 const manifest=contents=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});
 const caller=`export default { fetch(r,env){let u=new URL(r.url);let mode=u.pathname.split('/')[1];let path='/'+u.pathname.split('/').slice(2).join('/');let h=new Headers();if(r.headers.has('cookie'))h.set('cookie',r.headers.get('cookie'));if(mode!=='missing')h.set('x-vmms-edge-to-api',mode==='bad'?'bad':env.FIXTURE_EDGE);if(mode!=='missing-ip')h.set('x-vmms-verified-client-ip','192.0.2.10');return env.API.fetch(new Request((mode==='wrong-origin'?'https://forbidden.invalid':'https://vmms-production-api.internal')+path+u.search,{headers:h}));}}`;
 // Synthetic staff identity and two separate organisations/sites in the isolated CI DB.
 const org=randomUUID(),site=randomUUID(),actor=randomUUID(),foreignOrg=randomUUID(),foreignSite=randomUUID(),subject='synthetic-vmms-incident-subject',ordinary=randomUUID(),ordinarySubject='synthetic-ordinary-subject';
 for(const [o,s] of [[org,site],[foreignOrg,foreignSite]]){await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[o,'Synthetic incident org']);await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[s,o,'SYN','Synthetic incident site']);}
 await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,'synthetic-incident','Synthetic incident account','not-a-credential')",[actor]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,site]);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,subject,actor]);
 await owner.query("INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,'system-administrator',$3,$3)",[org,site,actor]);
 await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,'synthetic-ordinary','Synthetic ordinary account','not-a-credential')",[ordinary]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,false)',[ordinary,site]);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,ordinarySubject,ordinary]);
 await owner.query("INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,'vmms-operator',$3,$3)",[org,site,ordinary]);
 const kp=generateKeyPairSync('rsa',{modulusLength:2048});const pub=kp.publicKey.export({format:'jwk'}),priv=kp.privateKey.export({format:'jwk'});
 // Auth provider is a local Workerd service. Never contact actual Auth; assert PKCE and client secret; sign synthetic issuer claims.
 const authSource=`const issuer=${JSON.stringify(issuer)},aud=${JSON.stringify(clientId)},subject=${JSON.stringify(subject)},ordinarySubject=${JSON.stringify(ordinarySubject)},pub=${JSON.stringify(pub)},priv=${JSON.stringify(priv)};
 const enc=new TextEncoder();const b64=v=>btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
 const text=x=>b64(enc.encode(JSON.stringify(x)));
 export default {async fetch(req){const p=new URL(req.url).pathname;
 if(p.endsWith('.well-known/openid-configuration'))return Response.json({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',end_session_endpoint:issuer+'/logout',jwks_uri:issuer+'/jwks',response_types_supported:['code'],subject_types_supported:['public'],id_token_signing_alg_values_supported:['RS256'],token_endpoint_auth_methods_supported:['client_secret_basic'],code_challenge_methods_supported:['S256']});
 if(p.endsWith('/jwks'))return Response.json({keys:[{...pub,kid:'synthetic',use:'sig',alg:'RS256'}]});
 if(p.endsWith('/token')){const f=new URLSearchParams(await req.text());let c;try{c=JSON.parse(atob(f.get('code')))}catch{return Response.json({error:'invalid_grant'},{status:400})};if(req.headers.get('authorization')!=='Basic '+btoa(aud+':'+ 'b'.repeat(64))||b64(await crypto.subtle.digest('SHA-256',enc.encode(f.get('code_verifier'))))!==c.challenge||f.get('grant_type')!=='authorization_code')return Response.json({error:'invalid_grant'},{status:400});const iat=Math.floor(Date.now()/1000),claims={iss:issuer,sub:c.unknown?'synthetic-unapproved':c.ordinary?ordinarySubject:subject,aud,nonce:c.nonce,iat,exp:iat+300,sid:'synthetic-fixture-session',...(c.mfa?{acr:'urn:raymond-gray:auth:mfa',amr:['pwd','mfa']}:{amr:['pwd']})};const ss=text({alg:'RS256',typ:'JWT',kid:'synthetic'})+'.'+text(claims);const key=await crypto.subtle.importKey('jwk',priv,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);return Response.json({access_token:'synthetic-fixture-access',token_type:'Bearer',id_token:ss+'.'+b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(ss)))})}
 return new Response(null,{status:404})}};`;

 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'fixture-caller',manifest:manifest(caller),compatibilityDate:'2026-12-23',env:{FIXTURE_EDGE:txt(fixtureAuth),API:{type:'worker',worker:'fixture-api'}}}},{config:{name:'fixture-api',manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}},{config:{name:'synthetic-auth-fixture',manifest:manifest(authSource),compatibilityDate:'2026-12-23'}}]});
 const origin=await mf.ready;assert.equal(origin.hostname,'127.0.0.1');
 const check=async(mode,path,status,predicate)=>{const r=await fetch(new URL('/'+mode+path,origin),{signal:AbortSignal.timeout(20000)});let json=await r.json();assert.equal(r.status,status,mode+' '+path);assert.ok(predicate(json));};
 for(const mode of ['missing','bad','wrong-origin','missing-ip'])await check(mode,requestPath,403,x=>x.error.code==='VERIFIED_INGRESS_REQUIRED');
 // Reproduce exact prior live ledger ACL drift; narrow revoke and assert no mutation.
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query('REVOKE INSERT,UPDATE,DELETE ON TABLE public.schema_migrations FROM vmms_cf_runtime');
 const acl=(await runtime.query("SELECT has_table_privilege(current_user,'public.schema_migrations','SELECT') AND NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS readonly")).rows[0];assert.equal(acl.readonly,true);
 for(const stmt of ["INSERT INTO schema_migrations(name) VALUES('synthetic-denied.sql')","UPDATE schema_migrations SET name=name WHERE false","DELETE FROM schema_migrations WHERE false"])await assert.rejects(()=>runtime.query(stmt),e=>e.code==='42501');

 await check('valid',requestPath,200,x=>x.status==='ready');
 for(const path of ['/api/v1/session','/api/v1/owner/session'])await check('valid',path,200,x=>Object.keys(x).length===1&&x.authenticated===false);
 await check('valid','/api/v1/sites/00000000-0000-4000-8000-000000000001/evidence/intents/00000000-0000-4000-8000-000000000002/content',503,x=>x.error.code==='EVIDENCE_FEATURE_DISABLED');
 // Normal signed browser-bound OAuth flow, approved subject + MFA; negative unknown subject and missing MFA.
 const login=async(mfa,unknown=false,ordinary=false)=>{const start=await fetch(new URL('/valid/api/v1/auth/oidc/start',origin),{redirect:'manual'});assert.equal(start.status,302);const loc=new URL(start.headers.get('location'));assert.equal(loc.origin,'https://auth.raymond-gray.org');assert.equal(loc.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');assert.equal(loc.searchParams.get('code_challenge_method'),'S256');const binding=start.headers.getSetCookie().find(x=>x.startsWith('vmms_oidc_')).split(';')[0];const c=Buffer.from(JSON.stringify({mfa,unknown,ordinary,nonce:loc.searchParams.get('nonce'),challenge:loc.searchParams.get('code_challenge')})).toString('base64');const cb=new URL('/valid/api/v1/auth/oidc/callback',origin);cb.searchParams.set('state',loc.searchParams.get('state'));cb.searchParams.set('code',c);return fetch(cb,{headers:{cookie:binding},redirect:'manual'});};
 for(const [mfa,unknown,reason] of [[false,false,'failed'],[true,true,'not-approved']]){const r=await login(mfa,unknown);assert.equal(r.status,302);assert.equal(new URL(r.headers.get('location')).searchParams.get('signin'),reason);assert.ok(!r.headers.getSetCookie().some(x=>x.startsWith('vmms_session=')));}
 const accepted=await login(true);assert.equal(accepted.status,302);assert.equal(new URL(accepted.headers.get('location')).origin,canonical);const cookie=accepted.headers.getSetCookie().find(x=>x.startsWith('vmms_session=')).split(';')[0];const session=await fetch(new URL('/valid/api/v1/session',origin),{headers:{cookie}});assert.equal(session.status,200);const s=await session.json();assert.equal(s.authenticated,true);assert.equal(s.user.id,actor);assert.equal(s.sites.length,1);assert.equal(s.sites[0].id,site);assert.ok(s.sites[0].roleCodes.includes('system-administrator'));
 const ownRead=await fetch(new URL('/valid/api/v1/sites/'+site+'/work-orders',origin),{headers:{cookie}});assert.equal(ownRead.status,200);
 const crossRead=await fetch(new URL('/valid/api/v1/sites/'+foreignSite+'/work-orders',origin),{headers:{cookie}});assert.ok([403,404].includes(crossRead.status));
 const ordinaryLogin=await login(true,false,true);assert.equal(ordinaryLogin.status,302);const ordinaryCookie=ordinaryLogin.headers.getSetCookie().find(x=>x.startsWith('vmms_session=')).split(';')[0];const ordinarySession=await fetch(new URL('/valid/api/v1/session',origin),{headers:{cookie:ordinaryCookie}});assert.equal(ordinarySession.status,200);const ordinaryInfo=await ordinarySession.json();assert.equal(ordinaryInfo.authenticated,true);assert.equal(ordinaryInfo.user.id,ordinary);assert.deepEqual(ordinaryInfo.sites[0].roleCodes,['vmms-operator']);const ordinaryRead=await fetch(new URL('/valid/api/v1/sites/'+site+'/work-orders',origin),{headers:{cookie:ordinaryCookie}});assert.equal(ordinaryRead.status,403);assert.equal((await ordinaryRead.json()).error.code,'WORK_ORDER_ROLE_REQUIRED');
 // Correct count and marker but one replaced name must fail closed.
 await owner.query("UPDATE schema_migrations SET name='synthetic_replaced.sql' WHERE name=$1",[names[0]]);
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query("UPDATE schema_migrations SET name=$1 WHERE name='synthetic_replaced.sql'",[names[0]]);

 await owner.query("INSERT INTO schema_migrations(name) VALUES('synthetic_schema_drift.sql')");
 await check('valid',requestPath,503,x=>x.error.code==='VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query("DELETE FROM schema_migrations WHERE name='synthetic_schema_drift.sql'");
 await check('valid',requestPath,200,x=>x.status==='ready');
 console.log('Actual Workerd incident proof: 171 migrations PG17, '+grants.length+' explicit baseline grants, restricted runtime, 4 ingress denies, health ready, 2 anonymous sessions, evidence blocked, ledger ACL drift and same-count replacement denied, exact 171 restored/ready; approved MFA synthetic session, unknown and non-MFA denied, own-site read allowed, foreign site and ordinary non-work-order role denied.');
}catch(e){console.error('Local proof failed:',e?.name,e?.message?.replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[redacted]'));process.exitCode=1}
finally{if(mf)await mf.dispose().catch(()=>undefined);if(runtime)await runtime.end().catch(()=>undefined);if(owner)await owner.end().catch(()=>undefined);if(created)try{docker(['rm','-f',prefix]);console.log('Disposable PG fixture removed.')}catch{console.log('Cleanup needs review: '+prefix)}}
