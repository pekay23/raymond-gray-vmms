import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
import {assertMigrationChecksum} from '../apps/api/src/migration-plan.ts';
const require=createRequire(resolve('apps/api/package.json'));
const pg=require('pg');
assert.equal(process.env.VMMS_CATCHMENT_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_CATCHMENT_PROOF_URL??'');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms');assert.equal(url.username,'postgres');
const {Miniflare}=createRequire(resolve(process.env.VMMS_MINIFLARE_PACKAGE))('miniflare');
const owner=new pg.Pool({connectionString:url.toString()});
let mf,runtime;
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
try{
 assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0);
 const roles=await owner.query("SELECT rolname FROM pg_roles WHERE rolname IN ('vmms_runtime','vmms_cf_runtime')");assert.equal(roles.rowCount,2);
 const dir=new URL('../apps/api/migrations/',import.meta.url),names=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
 assert.deepEqual(names,[...localMigrationLedger]);
 const sql=new Map();
 for(const n of names){const text=await readFile(new URL(n,dir),'utf8');assert.equal(createHash('sha256').update(text).digest('hex'),migrationChecksums[n]);sql.set(n,text);}
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 for(const n of names.slice(0,-1)){
  const c=await owner.connect();try{await c.query('BEGIN');await c.query(sql.get(n));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[n]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error('Baseline migration '+n,{cause:e});}finally{c.release();}
 }
 const grants=(await owner.query(grantQuery)).rows;
 for(const row of grants){assert.equal(row.is_grantable,false);assert.ok(!['TRUNCATE','CREATE'].includes(row.privilege_type));await owner.query(row.statement);}
 const last=names.at(-1);assert.equal(last,'404_staff_role_access_reauthentication.sql');
 const c=await owner.connect();try{
  await c.query('BEGIN');await c.query(sql.get(last));await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[last]);await c.query('ROLLBACK');
 }finally{c.release();}
 assert.equal((await owner.query("SELECT to_regprocedure('public.invalidate_staff_site_role_access(uuid)') AS t")).rows[0].t,null);
 assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,names.length-1);
 // Apply the same reviewed migration after proving rollback.
 assert.throws(()=>assertMigrationChecksum(last,sql.get(last)+'\n-- changed',migrationChecksums));
 execFileSync(resolve('apps/api/node_modules/.bin/tsx'),['apps/api/scripts/migrate.ts'],{env:{...process.env,NODE_ENV:'test',VMMS_MIGRATION_TARGET:'non-production',MIGRATION_DATABASE_URL:url.toString()},stdio:'pipe'});
 assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,names.length);
 const cf=new URL(url);cf.username='vmms_cf_runtime';cf.password='synthetic';runtime=new pg.Pool({connectionString:cf.toString()});
 const acl=(await runtime.query(`SELECT current_user='vmms_cf_runtime' AS role,
  NOT has_table_privilege(current_user,'catchment_v2_identity_links','INSERT,UPDATE,DELETE') AS identity_readonly,
  has_table_privilege(current_user,'catchment_v2_deliveries','INSERT') AS append,
  NOT has_table_privilege(current_user,'catchment_v2_deliveries','UPDATE,DELETE,TRUNCATE') AS immutable,
  has_function_privilege(current_user,'lock_catchment_grant(text)','EXECUTE') AS grant_lock,
  NOT has_table_privilege(current_user,'schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
  (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN
   ('catchment_v2_identity_links'::regclass,'catchment_v2_requests'::regclass,'catchment_v2_deliveries'::regclass)) AS forced_rls`)).rows[0];
 assert.ok(Object.values(acl).every(x=>x===true));
 const bundle=await readFile(process.env.VMMS_CATCHMENT_WORKER_BUNDLE,'utf8'),token='synthetic-edge-'.repeat(6);
 const txt=value=>({type:'text',value}),origin='https://vmms.raymond-gray.org';
 const env={HYPERDRIVE:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:cf.toString()}},
 AUTH_PRODUCTION:{type:'worker',worker:'synthetic-auth'},VMMS_EDGE_TOKEN:txt(token),SESSION_SECRET:txt('f'.repeat(64)),
 OIDC_CLIENT_SECRET:txt('b'.repeat(64)),OIDC_CLIENT_ID:txt('iWhmINEHowvMTCbzcFLfjUPkLgLeDFDr'),
 OIDC_ISSUER:txt('https://auth.raymond-gray.org/api/auth'),WEB_ORIGIN:txt(origin),
 OIDC_CALLBACK_URL:txt(origin+'/api/v1/auth/oidc/callback'),OIDC_LOGOUT_CALLBACK_URL:txt(origin+'/api/v1/auth/oidc/logout/callback'),
 OIDC_REQUIRE_MFA_ASSURANCE:txt('true'),STAFF_MESSAGES_ENABLED:txt('false'),EVIDENCE_MODE:txt('disabled'),CLOUDFLARE_PRODUCTION_ENABLED:txt('true')};
 const manifest={mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents:bundle}}};
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'fixture-api',manifest,
  compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}}]});
 await mf.ready;const worker=await mf.getWorker('fixture-api');
 const fetchPath=path=>worker.fetch('https://vmms-production-api.internal'+path,{headers:{'x-vmms-edge-to-api':token,'x-vmms-verified-client-ip':'192.0.2.10'}});
 for(const path of ['/api/v1/health','/api/v1/session']){const res=await fetchPath(path);assert.equal(res.status,200,await res.text());}
 if(process.env.VMMS_CATCHMENT_BRIDGE_BUNDLE){
  const bridgeBundle=await readFile(process.env.VMMS_CATCHMENT_BRIDGE_BUNDLE,'utf8');
  const bridgeManifest={mainModule:'bridge.js',modulesRoot:process.cwd(),modules:{'bridge.js':{type:'esm',contents:bridgeBundle}}};
  const bridge=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'bridge-fixture',manifest:bridgeManifest,
   compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env}}]});
  try{
   await bridge.ready;const bw=await bridge.getWorker('bridge-fixture');
   const health=()=>bw.fetch('https://vmms-production-api.internal/api/v1/health',{headers:{'x-vmms-edge-to-api':token,'x-vmms-verified-client-ip':'192.0.2.10'}});
   assert.equal((await health()).status,200);
   // Exercise each exact prefix in the disposable ledger, then restore it.
   const suffix=names.slice(names.indexOf('401_staff_invitation_actions.sql'));
   for(let i=suffix.length-1;i>=0;i--){
    await owner.query('DELETE FROM schema_migrations WHERE name=$1',[suffix[i]]);
    assert.equal((await health()).status,200);
   }
   for(const name of suffix)await owner.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
   assert.equal((await health()).status,200);
   await owner.query("INSERT INTO schema_migrations(name) VALUES('synthetic_drift.sql')");
   try{assert.equal((await health()).status,503);}finally{await owner.query("DELETE FROM schema_migrations WHERE name='synthetic_drift.sql'");}
  }finally{await bridge.dispose();}
 }
 const disabled=await worker.fetch('https://vmms-production-api.internal/api/v1/integrations/vehicle-services/v2/requests',{method:'POST',headers:{'x-vmms-edge-to-api':token,'x-vmms-verified-client-ip':'192.0.2.10','content-type':'application/json'},body:'{}'});assert.equal(disabled.status,404);
 await owner.query("INSERT INTO schema_migrations(name) VALUES('synthetic_drift.sql')");
 const denied=await fetchPath('/api/v1/health');assert.equal(denied.status,503);
 await owner.query("DELETE FROM schema_migrations WHERE name='synthetic_drift.sql'");
 assert.equal((await fetchPath('/api/v1/health')).status,200);
 // Synthetic identities only, in the disposable database asserted above.
 const [org,site,actor,party,customer,vehicle,evidence,grant,account,link]=Array.from({length:10},randomUUID);
 await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic']);
 await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'S','Synthetic']);
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[actor,'synthetic-'+actor,'synthetic']);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,site]);
 for(const [id,cap] of [[grant,'catchment.membership.manage'],[randomUUID(),'catchment.integration.submit'],[randomUUID(),'catchment.integration.read'],[randomUUID(),'catchment.integration.consent']])
  await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic',now()-interval '1 day')",[id,org,site,actor,cap]);
 await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic')",[party,org]);
 await owner.query("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Synthetic','000','test@example.invalid')",[customer,org]);
 await owner.query("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,'WVWZZZ1JZXW000001','TEST','Test','Test')",[vehicle,org,customer]);
 await owner.query("INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6)",[evidence,org,site,'a'.repeat(64),actor,vehicle]);
 await owner.query("INSERT INTO catchment_customer_accounts(id,organisation_id,site_id,party_id,vehicle_id,registered_address,accra_based,evidence_id,verified_by,grant_id,grant_revision) VALUES($1,$2,$3,$4,$5,'Synthetic',true,$6,$7,$8,1)",[account,org,site,party,vehicle,evidence,actor,grant]);
 await owner.query("INSERT INTO catchment_v2_identity_links(id,organisation_id,site_id,customer_subject,vehicle_reference,account_id,evidence_id) VALUES($1,$2,$3,'synthetic-sub','synthetic-vehicle',$4,$5)",[link,org,site,account,evidence]);
 const secret='synthetic-workerd-key-'.repeat(3),enabled={...env,CATCHMENT_V2_ENABLED:txt('true'),
  CATCHMENT_V2_CONTRACT_CONFIRMED:txt('true'),CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED:txt('true'),
  CATCHMENT_V2_ORGANISATION_ID:txt(org),CATCHMENT_V2_SITE_ID:txt(site),CATCHMENT_V2_ACTOR_ID:txt(actor),
  CATCHMENT_V2_KEYS:txt(JSON.stringify([{id:'synthetic',secret,from:'2020-01-01T00:00:00Z',until:'2099-01-01T00:00:00Z'}]))};
 await mf.dispose();
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'enabled-fixture',manifest,
  compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],env:enabled}}]});
 await mf.ready;
 const live=await mf.getWorker('enabled-fixture');
 const paths='/api/v1/integrations/vehicle-services/v2/';
 async function signed(path,body,id=randomUUID(),signedPath=paths+path){
  const bytes=JSON.stringify(body),timestamp=new Date().toISOString(),digest=createHash('sha256').update(bytes).digest('hex');
  const signature=createHmac('sha256',secret).update(['POST',signedPath,timestamp,id,digest].join('\n')).digest('hex');
  return live.fetch('https://vmms-production-api.internal'+paths+path,{method:'POST',headers:{
   'x-vmms-edge-to-api':token,'x-vmms-verified-client-ip':'192.0.2.10','content-type':'application/json',
   'x-vehicle-services-key-id':'synthetic','x-vehicle-services-timestamp':timestamp,'x-vehicle-services-delivery-id':id,
   'x-vehicle-services-body-sha256':digest,'x-vehicle-services-signature':signature},body:bytes});
 }
 const external=randomUUID(),delivery=randomUUID(),location={address:'Synthetic',point:{lat:0,lng:0},correctedByCustomer:true,
  capture:{source:'manual',capturedAt:new Date().toISOString(),accuracyMetres:null}};
 const submission={contractVersion:2,externalRequestId:external,revision:1,customerSubject:'synthetic-sub',
  vehicleReference:'synthetic-vehicle',service:'home',pickup:location,destination:null,condition:'Synthetic',destinationAgreement:false};
 const first=await signed('requests',submission,delivery);assert.equal(first.status,200,await first.clone().text());
 const response=await first.json();assert.deepEqual(await (await signed('requests',submission,delivery)).json(),response);
 assert.equal((await signed('requests',{...submission,condition:'changed'},delivery)).status,409);
 assert.equal((await signed('requests',submission,randomUUID(),paths+'tracking')).status,401);
 assert.equal((await signed('tracking',{contractVersion:2,externalRequestId:external,customerSubject:'other'})).status,404);
 const callback={contractVersion:2,externalRequestId:external,customerSubject:'synthetic-sub',quoteId:null,
  disclosureDigest:null,decision:'callback',consentReference:'synthetic-callback'};
 const callbackId=randomUUID();const recorded=await signed('approvals',callback,callbackId);assert.equal(recorded.status,200,await recorded.clone().text());
 assert.equal((await signed('approvals',callback,callbackId)).status,200);
 await owner.query('UPDATE catchment_v2_identity_links SET revoked_at=now() WHERE id=$1',[link]);
 assert.equal((await signed('requests',submission,delivery)).status,404);
 console.log('PASS',names.length,'checksummed migrations, rollback, restricted ACLs, Workerd health/session, disabled and enabled v2, replay, scope, revocation, drift rejection');
}finally{await mf?.dispose();await runtime?.end();await owner.end();}
