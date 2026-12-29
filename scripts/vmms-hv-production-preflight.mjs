// Read-only metadata gate for the exact HV migration. Never query business records.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {evProductionLedger,reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {assertMigrationChecksum,migrationPlan} from '../apps/api/src/migration-plan.ts';
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
let url;
try{url=new URL(process.env.MIGRATION_DATABASE_URL??'');}catch{throw Error('Production migration connection required');}
assert.ok(/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const stage=process.argv[2];assert.ok(['before','after'].includes(stage));
const migration='399_hv_permit_workflow.sql';
assert.equal(reviewedProductionLedger.at(-1),migration);
assertMigrationChecksum(migration,await readFile(new URL('../apps/api/migrations/'+migration,import.meta.url),'utf8'),migrationChecksums);
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
try{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(migrationPlan(reviewedProductionLedger,ledger),stage==='before'?[migration]:[]);
  if(stage==='before')assert.deepEqual(ledger,evProductionLedger);
  const checks=(await c.query(`SELECT current_user='vmms_migrator' AS identity,
   current_database()='raymond_gray_vmms' AS database,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcanlogin AND NOT rolsuper)
     AND pg_has_role(current_user,'neon_superuser','USAGE') AS broker,
   has_schema_privilege(current_user,'public','CREATE') AS schema_create,
   (SELECT bool_and(has_table_privilege(current_user,t,'REFERENCES')) FROM unnest(ARRAY[
    'public.aggregate_roots','public.vehicle_technical_policy_packages','public.work_orders','public.staff_users']) t) AS references_ok,
   NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
   CASE WHEN $1='before' THEN to_regclass('public.hv_permit_history') IS NULL AND
    to_regprocedure('public.lock_hv_permit_grant(text,uuid,uuid,integer)') IS NULL
   ELSE EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('public.hv_permit_history')
    AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)=current_user
    AND has_table_privilege('vmms_cf_runtime',c.oid,'SELECT') AND has_table_privilege('vmms_cf_runtime',c.oid,'INSERT')
    AND NOT has_table_privilege('vmms_cf_runtime',c.oid,'UPDATE,DELETE,TRUNCATE')) END AS table_state`,[stage])).rows[0];
  console.log(JSON.stringify({stage,ledgerCount:ledger.length,checks}));
  assert.ok(Object.values(checks).every(v=>v===true),'HV metadata gate failed');
  await c.query('ROLLBACK');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}catch{console.error('HV production metadata preflight failed. No writes requested.');process.exitCode=1;}
finally{await pool.end();}
