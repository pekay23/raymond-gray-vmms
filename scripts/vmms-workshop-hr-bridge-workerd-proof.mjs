import {applyWorkshopHrMigrationBatch} from '../apps/api/src/workshop-hr-migration.ts';
import {checkWorkshopHrMetadata} from '../apps/api/src/workshop-hr-preflight.ts';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const required=['VMMS_INCIDENT_MINIFLARE_PACKAGE','VMMS_INCIDENT_FIXTURE_BUNDLE'];
for(const key of required)assert.ok(process.env[key],key+' is required from an isolated, reviewed local fixture');
const {Miniflare}=createRequire(resolve(process.env.VMMS_INCIDENT_MINIFLARE_PACKAGE))('miniflare');
const pg=createRequire(resolve('apps/api/package.json'))('pg');
const ownerPassword='synthetic-vmms-incident-ci-only',runtimePassword=randomBytes(24).toString('hex');
let owner,runtime,mf;
const fixtureAuth='synthetic-test-edge-only-'+'a'.repeat(64);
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
 const dir=new URL('file://'+resolve('apps/api/migrations')+'/');
 const allNames=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
 // This bridge proves the frozen production 400 → 401 transition.
 // Later local migrations belong to separately approved releases.
 const boundary=allNames.indexOf('401_service_catchment_recovery.sql');
 assert.ok(boundary>0);
 const releaseNames=allNames.slice(0,boundary+1);
 assert.equal(releaseNames.at(-2),'400_edge_personal_partner_hr_read.sql');
 const names=releaseNames.slice(0,-1);
 for(const n of names){const c=await owner.connect();try{await c.query('BEGIN');await c.query(await readFile(new URL(n,dir),'utf8'));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw Error('migration '+n+' failed',{cause:e})}finally{c.release()}}
 const grants=(await owner.query(grantQuery)).rows;for(const row of grants){assert.equal(row.is_grantable,false);assert.ok(!['TRUNCATE','CREATE'].includes(row.privilege_type));await owner.query(row.statement)}
 // HR access is through the narrow offboarding definer, never the raw HR lock.
 await owner.query('REVOKE EXECUTE ON FUNCTION public.lock_vehicle_hr_grant(text) FROM vmms_cf_runtime');
 const majors=await owner.query("SELECT current_setting('server_version_num')::int/10000 AS major");assert.equal(majors.rows[0].major,17);
 runtime=new pg.Pool({connectionString:url('vmms_cf_runtime',runtimePassword)});const role=(await runtime.query("SELECT current_user='vmms_cf_runtime' AS role,NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS restricted,NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,NOT has_schema_privilege(current_user,'public','CREATE') AS no_create FROM pg_roles WHERE rolname=current_user")).rows[0];assert.ok(Object.values(role).every(v=>v===true));
 const bundle=await readFile(resolve(process.env.VMMS_INCIDENT_FIXTURE_BUNDLE),'utf8'),src=await readFile('./apps/api/src/cloudflare-production-config.ts','utf8');
 const clientId=src.match(/const productionVmmsClientId='([^']+)'/)[1];const txt=value=>({type:'text',value});const canonical='https://vmms.raymond-gray.org',issuer='https://auth.raymond-gray.org/api/auth';
 const env={HYPERDRIVE:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:url('vmms_cf_runtime',runtimePassword)}},AUTH_PRODUCTION:{type:'worker',worker:'synthetic-auth-fixture'},VMMS_EDGE_TOKEN:txt(fixtureAuth),SESSION_SECRET:txt('f'.repeat(64)),OIDC_CLIENT_SECRET:txt('b'.repeat(64)),OIDC_CLIENT_ID:txt(clientId),OIDC_ISSUER:txt(issuer),WEB_ORIGIN:txt(canonical),OIDC_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/callback'),OIDC_LOGOUT_CALLBACK_URL:txt(canonical+'/api/v1/auth/oidc/logout/callback'),OIDC_REQUIRE_MFA_ASSURANCE:txt('true'),STAFF_MESSAGES_ENABLED:txt('false'),EVIDENCE_MODE:txt('disabled'),CLOUDFLARE_PRODUCTION_ENABLED:txt('true')};
 const manifest=contents=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});

 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'fixture-api',manifest:manifest(bundle),compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}}]});
 await mf.ready;
 const w=await mf.getWorker('fixture-api');
 const before401=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(before401.status,503);
 // Apply the separately reviewed 401 baseline before using this bridge.
 const next=releaseNames.at(-1),c=await owner.connect();
 try{await c.query('BEGIN');await c.query(await readFile(new URL(next,dir),'utf8'));
  await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[next]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 for(const path of ['/api/v1/health','/api/v1/session']){
  const r=await w.fetch('https://vmms-production-api.internal'+path,{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
  assert.equal(r.status,200);const body=await r.json();assert.equal(path.endsWith('/health')?body.status:body.authenticated,path.endsWith('/health')?'ready':false);
 }
 // The bridge accepts 401 and 407 only. All six later migrations and
 // ledger entries are committed together, so no partial schema is served.
 const tail=allNames.slice(boundary+1);
 assert.equal(tail.length,6);assert.equal(tail.at(-1),'407_intake_evidence_reference_fix.sql');
 const c2=await owner.connect();
 try{
  const before=await checkWorkshopHrMetadata(c2,'before','fixture_owner');
  assert.equal(before.ledgerCount,releaseNames.length);
  await assert.rejects(checkWorkshopHrMetadata(c2,'before','wrong_owner'));
  await c2.query('BEGIN');
  for(const n of tail){await c2.query(await readFile(new URL(n,dir),'utf8'));await c2.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);}
  await c2.query('ROLLBACK');
  assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,releaseNames.length);
  await owner.query(`CREATE FUNCTION synthetic_fail_405() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.name LIKE '405_%' THEN RAISE EXCEPTION 'synthetic migration failure'; END IF; RETURN NEW; END $$`);
  await owner.query('CREATE TRIGGER synthetic_fail_405 BEFORE INSERT ON schema_migrations FOR EACH ROW EXECUTE FUNCTION synthetic_fail_405()');
  await assert.rejects(applyWorkshopHrMigrationBatch(c2),/synthetic migration failure/);
  assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,releaseNames.length);
  await owner.query('DROP TRIGGER synthetic_fail_405 ON schema_migrations');
  await owner.query('DROP FUNCTION synthetic_fail_405()');
  assert.deepEqual(await applyWorkshopHrMigrationBatch(c2),tail);
  const after=await checkWorkshopHrMetadata(c2,'after','fixture_owner');
  assert.equal(after.ledgerCount,allNames.length);
  await assert.rejects(applyWorkshopHrMigrationBatch(c2),/exact reviewed 401 baseline/);
 }catch(e){await c2.query('ROLLBACK');throw e;}finally{c2.release();}
 for(const path of ['/api/v1/health','/api/v1/session']){
  const r=await w.fetch('https://vmms-production-api.internal'+path,{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
  assert.equal(r.status,200);const body=await r.json();assert.equal(path.endsWith('/health')?body.status:body.authenticated,path.endsWith('/health')?'ready':false);
 }
 // Partial and reordered ledgers must never pass the bridge.
 await owner.query('DELETE FROM schema_migrations WHERE name=$1',[tail.at(-1)]);
 const partial=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(partial.status,503);
 await owner.query('INSERT INTO schema_migrations(name) VALUES($1)',[tail.at(-1)]);
 await owner.query('REVOKE EXECUTE ON FUNCTION public.staff_offboarding_candidates() FROM vmms_cf_runtime');
 const deniedHr=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(deniedHr.status,503);
 await owner.query('GRANT EXECUTE ON FUNCTION public.staff_offboarding_candidates() TO vmms_cf_runtime');
 await owner.query('REVOKE INSERT ON public.catchment_v2_requests FROM vmms_cf_runtime');
 const deniedAcl=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(deniedAcl.status,503);
 await owner.query('GRANT INSERT ON public.catchment_v2_requests TO vmms_cf_runtime');
 await owner.query("INSERT INTO schema_migrations(name) VALUES('synthetic_drift.sql')");
 const denied=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(denied.status,503);assert.equal((await denied.json()).error.code,'VMMS_PRODUCTION_PREFLIGHT_FAILED');
 await owner.query("DELETE FROM schema_migrations WHERE name='synthetic_drift.sql'");
 const restored=await w.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':fixtureAuth,'x-vmms-verified-client-ip':'192.0.2.10'}});
 assert.equal(restored.status,200);
 console.log('PASS bridge 401/407, atomic rollback, restricted ACL denial, health, session and drift');
}finally{await mf?.dispose();await runtime?.end();await owner?.end();}
