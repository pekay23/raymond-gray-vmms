// Controlled synthetic staging upgrade only. No production connection is accepted.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {assertMigrationChecksum} from '../apps/api/src/migration-plan.ts';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
assert.equal(process.env.VMMS_CATCHMENT_STAGE_MIGRATION,'approved-synthetic-only');
const url=process.env.VMMS_UI_STAGE_OWNER_URI
 ? (await (await import('./staff-ui-proof-common.mjs')).ownerUri()).toString()
 : (await readFile(process.env.VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE,'utf8')).trim();
const pool=new pg.Pool({connectionString:url,connectionTimeoutMillis:15000});
const c=await pool.connect();
try{
 await c.query('BEGIN');
 await c.query("SELECT pg_advisory_xact_lock(hashtextextended('vmms-catchment-stage-403-404',0))");
 const gate=(await c.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
  current_user='vmms_staging_owner' AS owner,
  EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_employee_stage_worker' AND NOT rolsuper AND NOT rolbypassrls
   AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication) AS restricted,
  NOT pg_has_role('vmms_employee_stage_worker','vmms_runtime','member') AS no_runtime,
  (to_regclass('public.catchment_stage_call_budget') IS NULL OR $1::boolean) AS fresh`,[process.env.VMMS_CATCHMENT_STAGE_RESUME==='verified-404'])).rows[0];
 assert.ok(Object.values(gate).every(v=>v===true),'Synthetic migration boundary failed.');
 const ledger=(await c.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows;
 // A failed UI bootstrap may already have committed the exact reviewed
 // migrations. Resume only after verifying the complete immutable ledger.
 if(process.env.VMMS_CATCHMENT_STAGE_RESUME==='verified-404'){
  assert.equal(ledger.length,localMigrationLedger.length);
  for(let i=0;i<ledger.length;i++)assert.ok(ledger[i].name===localMigrationLedger[i]&&
   ledger[i].sha256===migrationChecksums[localMigrationLedger[i]],'Ledger mismatch.');
  assert.ok((await c.query(`SELECT to_regclass('public.catchment_stage_call_budget') IS NOT NULL
   AND has_function_privilege('vmms_employee_stage_worker','public.claim_catchment_stage_call()','EXECUTE')
   AS ready`)).rows[0].ready,'Restricted catchment setup missing.');
  await c.query('COMMIT');
  console.log('Exact synthetic staging ledger and restricted catchment setup verified.');
 }else{
 const baseline=localMigrationLedger.slice(0,localMigrationLedger.indexOf('403_service_catchment_recovery.sql'));
 assert.equal(ledger.length,baseline.length);
 for(let i=0;i<ledger.length;i++)assert.ok(ledger[i].name===baseline[i]&&ledger[i].sha256===migrationChecksums[baseline[i]],'Ledger mismatch.');
 for(const name of ['403_service_catchment_recovery.sql','404_staff_role_access_reauthentication.sql']){
  const sql=await readFile(new URL('../apps/api/migrations/'+name,import.meta.url),'utf8');
  assertMigrationChecksum(name,sql,migrationChecksums);
  await c.query(sql);
  await c.query('INSERT INTO public.schema_migrations(name,sha256) VALUES($1,$2)',[name,migrationChecksums[name]]);
 }
 await c.query(await readFile(new URL('./sql/catchment-stage-restricted-grants.sql',import.meta.url),'utf8'));
 if(process.env.VMMS_CATCHMENT_STAGE_ROLLBACK_PROOF==='yes'){
  assert.equal(process.env.NODE_ENV,'test');
  await c.query('ROLLBACK');
 }else await c.query('COMMIT');
 console.log('Synthetic staging migration transaction verified.');
 }

}catch(error){await c.query('ROLLBACK').catch(()=>undefined);throw error;}
finally{c.release();await pool.end();}
