// Read-only production metadata checks for the explicitly approved 400 release.
import assert from 'node:assert/strict';
import pg from 'pg';
import {edgeReadProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.match(url.hostname,/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/);
assert.equal(url.pathname,'/raymond_gray_vmms');
const stage=process.argv[2];assert.ok(['before','after'].includes(stage));
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
const tables=['vehicle_employee_profiles','remuneration_statement_revisions','partner_claims','partner_claim_agreements','partner_claim_managers','technician_reservations','vehicle_hr_requests','vehicle_hr_decisions','vehicle_attendance_events','vehicle_hr_documents'];
try {
 const c=await pool.connect();
 try {
  await c.query('BEGIN READ ONLY');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(ledger,stage==='before'?edgeReadProductionLedger.slice(0,-1):edgeReadProductionLedger);
  const checks=(await c.query(`SELECT current_user='vmms_migrator' AS identity,
   current_database()='raymond_gray_vmms' AS database,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS restricted,
   (SELECT count(*)=10 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
     AND pg_get_userbyid(c.relowner)=current_user
     AND has_table_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION')
     AND ($2='before' OR has_table_privilege('vmms_cf_runtime',c.oid,'SELECT')))
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[])) AS tables,
   has_function_privilege(current_user,'public.payroll_calculation_access()','EXECUTE WITH GRANT OPTION')
    AND ($2='before' OR has_function_privilege('vmms_cf_runtime','public.payroll_calculation_access()','EXECUTE')) AS function,
   has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
   NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly`,[tables,stage])).rows[0];
  assert.ok(Object.values(checks).every(v=>v===true),'Metadata gate failed');
  console.log(JSON.stringify({stage,ledgerCount:ledger.length,checks}));
  await c.query('ROLLBACK');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}catch{console.error('Production metadata preflight failed. No writes requested.');process.exitCode=1;}
finally{await pool.end();}
