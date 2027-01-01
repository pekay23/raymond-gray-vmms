// Read-only metadata gate for the separately approved 401 migration.
import assert from 'node:assert/strict';
import pg from 'pg';
import {edgeReadProductionLedger,catchmentProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
const stage=process.argv[2];
assert.ok(['before','after'].includes(stage));
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.match(url.hostname,/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/);
assert.equal(url.pathname,'/raymond_gray_vmms');
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
const tables=['catchment_v2_identity_links','catchment_v2_requests','catchment_v2_deliveries',
 'catchment_v2_revision_reviews','catchment_v2_quote_bindings'];
try {
 const c=await pool.connect();
 try {
  await c.query('BEGIN READ ONLY');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(ledger,stage==='before'?edgeReadProductionLedger:catchmentProductionLedger);
  const checks=(await c.query(`SELECT current_user='vmms_migrator' AS identity,current_database()='raymond_gray_vmms' AS database,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin
    AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS restricted,
   has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
    NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
   NOT has_schema_privilege('vmms_cf_runtime','public','CREATE') AS no_create,
   NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='vmms_cf_runtime')) AS no_memberships`)).rows[0];
  assert.ok(Object.values(checks).every(v=>v===true));
  const boundary=(await c.query(`SELECT count(*)::int AS n,
   bool_and(c.relrowsecurity AND c.relforcerowsecurity
    AND has_table_privilege('vmms_cf_runtime',c.oid,'SELECT')
    AND (CASE WHEN c.relname='catchment_v2_identity_links' THEN NOT has_table_privilege('vmms_cf_runtime',c.oid,'INSERT')
      ELSE has_table_privilege('vmms_cf_runtime',c.oid,'INSERT') END)
    AND NOT has_table_privilege('vmms_cf_runtime',c.oid,'UPDATE,DELETE,TRUNCATE')) AS safe
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,[tables])).rows[0];
  if(stage==='before')assert.equal(boundary.n,0);
  else {assert.equal(boundary.n,5);assert.equal(boundary.safe,true);}
  await c.query('ROLLBACK');
  console.log(JSON.stringify({stage,ledgerCount:ledger.length,checks,catchmentTables:boundary.n}));
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}catch{console.error('401 metadata gate failed; no writes requested.');process.exitCode=1;}
finally{await pool.end();}
