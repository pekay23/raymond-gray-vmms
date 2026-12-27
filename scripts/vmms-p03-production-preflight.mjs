// Read-only production checks. Never prints connection strings or business rows.
import assert from 'node:assert/strict';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.ok(/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
const stage=process.argv[2]??'before';
assert.ok(['before','after'].includes(stage));
try {
 const c=await pool.connect();
 try {
  await c.query('BEGIN READ ONLY');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(x=>x.name);
  assert.deepEqual(ledger,stage==='before'?productionLedger.slice(0,-2):productionLedger,'Production ledger must match the reviewed stage');
  const checks=(await c.query(`SELECT current_user='vmms_migrator' AS migrator,
    (SELECT rolinherit AND NOT(rolsuper OR rolbypassrls OR rolcreaterole) FROM pg_roles WHERE rolname=current_user) AS migrator_inheritance,
    current_database()='raymond_gray_vmms' AS database,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime' AND rolcanlogin AND NOT(rolsuper OR rolbypassrls)) AS runtime,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS cf_runtime,
    (SELECT bool_and(pg_has_role(current_user,c.relowner,'USAGE')) FROM pg_class c
      WHERE c.oid=ANY(ARRAY['public.staff_account_provisioning_requests'::regclass,'public.staff_role_profiles'::regclass,
       'public.memberships'::regclass,'public.staff_sessions'::regclass,'public.sensitive_read_events'::regclass])) AS table_ownership,
    (SELECT count(*)=2 AND bool_and(pg_has_role(current_user,r.oid,'MEMBER WITH ADMIN OPTION')) FROM pg_roles r
      WHERE rolname IN ('vmms_identity_function_owner','vmms_staff_account_function_owner')) AS role_admin,
    has_schema_privilege(current_user,'public','CREATE') AS schema_create,
    has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT')
      AND NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
    NOT has_column_privilege('vmms_cf_runtime','public.vehicles','vin','UPDATE')
      AND has_column_privilege('vmms_cf_runtime','public.vehicles','registration','UPDATE') AS vehicle_privileges`)).rows[0];
  if(stage==='after') delete checks.role_admin;
  console.log(JSON.stringify({stage,ledgerCount:ledger.length,checks}));
  assert.ok(Object.values(checks).every(x=>x===true),'Production privileges require review');
  await c.query('ROLLBACK');
 } catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;} finally{c.release();}
} finally {await pool.end();}
