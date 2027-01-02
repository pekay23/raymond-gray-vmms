// Only called by the disposable loopback cluster harness.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.js';
import {migrationChecksums} from '../apps/api/src/migration-checksums.js';
import {assertMigrationChecksum,assertReviewedManifest} from '../apps/api/src/migration-plan.js';

const raw=process.env.VMMS_SYNTHETIC_LEDGER_OWNER_URL;
assert.ok(raw);
const base=new URL(raw);
assert.equal(base.hostname,'127.0.0.1');assert.equal(base.pathname,'/synthetic');assert.equal(base.username,'postgres');
const admin=new pg.Pool({connectionString:raw});
const dbName='vmms_integration_ledger_proof';
try{
 await admin.query('CREATE ROLE vmms_cf_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
 await admin.query('CREATE DATABASE '+dbName);
 const ownerUrl=new URL(base);ownerUrl.pathname='/'+dbName;
 const owner=new pg.Pool({connectionString:ownerUrl.toString()});
 const runtimeUrl=new URL(ownerUrl);runtimeUrl.username='vmms_cf_runtime';
 const runtime=new pg.Pool({connectionString:runtimeUrl.toString()});
 try{
  await owner.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
  const dir=new URL('../apps/api/migrations/',import.meta.url);
  const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
  assertReviewedManifest(files,localMigrationLedger);
  assert.equal(files.at(-1),'407_intake_evidence_reference_fix.sql');
  assert.equal(migrationChecksums['401_service_catchment_recovery.sql'],'3c145e2430b6b706435b7b4ae46b6045ba8fa4e387651968060455ca91318277');
  for(const file of files){
   const sql=await readFile(new URL(file,dir),'utf8');
   assertMigrationChecksum(file,sql,migrationChecksums);
   const c=await owner.connect();
   try{
    await c.query('BEGIN');await c.query(sql);
    await c.query('INSERT INTO public.schema_migrations(name,sha256) VALUES($1,$2)',[file,migrationChecksums[file]]);
    await c.query('COMMIT');
   }catch(error){await c.query('ROLLBACK');throw new Error('Migration failed: '+file,{cause:error});}
   finally{c.release();}
  }
  const ledger=await owner.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"');
  assert.deepEqual(ledger.rows,files.map(name=>({name,sha256:migrationChecksums[name]})));
  const acl=await runtime.query(`SELECT
   has_function_privilege(current_user,'public.enqueue_staff_invitation_action(uuid,uuid,integer,text)','EXECUTE') AS invitations,
   has_function_privilege(current_user,'public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text)','EXECUTE') AS revocation,
   has_function_privilege(current_user,'public.invalidate_staff_site_role_access(uuid)','EXECUTE') AS role_switch,
   has_function_privilege(current_user,'public.staff_offboarding_candidates()','EXECUTE') AS offboarding,
   NOT has_function_privilege(current_user,'public.lock_vehicle_hr_grant(text)','EXECUTE') AS hr_lock_denied,
   NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
   NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS password_denied,
   NOT has_schema_privilege(current_user,'public','CREATE') AS create_denied`);
  assert.ok(Object.values(acl.rows[0]).every(Boolean));
  await assert.rejects(runtime.query('SELECT public.staff_offboarding_candidates()'),e=>(e as {code?:string}).code==='42501');
  await assert.rejects(runtime.query('UPDATE public.schema_migrations SET sha256=sha256'),e=>(e as {code?:string}).code==='42501');
  console.log('PASS exact full migration ledger, immutable 401 checksum, restricted 402–407 ACLs and unauthenticated denials');
 }finally{await runtime.end();await owner.end();}
 await admin.query('DROP DATABASE '+dbName);
 await admin.query('DROP ROLE vmms_cf_runtime');
}finally{await admin.end();}
