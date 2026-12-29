// Read-only production metadata gate. Never prints connection strings or business rows.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {evProductionLedger as reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {assertMigrationChecksum, migrationPlan} from '../apps/api/src/migration-plan.ts';

assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
let url;
try {url=new URL(process.env.MIGRATION_DATABASE_URL??'');}
catch {throw Error('A valid production migration connection is required.');}
assert.ok(/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const stage=process.argv[2]??'before';
assert.ok(['before','after'].includes(stage),'Unknown preflight stage.');
const migration='398_ev_report_share_revocations.sql';
assert.equal(reviewedProductionLedger.at(-1),migration);
assertMigrationChecksum(migration,await readFile(new URL('../apps/api/migrations/'+migration,import.meta.url),'utf8'),migrationChecksums);
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
try {
 const client=await pool.connect();
 try {
  await client.query('BEGIN READ ONLY');
  const ledger=(await client.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(migrationPlan(reviewedProductionLedger,ledger),stage==='before'?[migration]:[],'Unexpected pending migrations');
  const checks=(await client.query(`SELECT
   current_user='vmms_migrator' AS migration_identity,current_database()='raymond_gray_vmms' AS database,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcanlogin AND NOT rolsuper AND rolcreaterole)
     AND pg_has_role(current_user,'neon_superuser','USAGE') AS existing_migration_broker,
   CASE WHEN $1='before' THEN NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_ev_share_history_owner')
     ELSE EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_ev_share_history_owner'
       AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)) END AS owner_role_expected,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin
     AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS restricted_worker,
   has_schema_privilege(current_user,'public','CREATE WITH GRANT OPTION') AS schema_grant,
   has_function_privilege(current_user,'public.reject_ev_assessment_history_change()','EXECUTE WITH GRANT OPTION') AS trigger_grant,
   (SELECT pg_get_userbyid(relowner)=current_user FROM pg_class WHERE oid='public.ev_report_shares'::regclass) AS share_owner,
   has_table_privilege(current_user,'public.ev_report_shares','REFERENCES WITH GRANT OPTION') AND
   has_table_privilege(current_user,'public.evidence_records','REFERENCES WITH GRANT OPTION') AND
   has_table_privilege(current_user,'public.staff_users','REFERENCES WITH GRANT OPTION') AND
   has_table_privilege(current_user,'public.command_receipts','REFERENCES WITH GRANT OPTION') AS references_grant,
   CASE WHEN $1='before' THEN to_regclass('public.ev_report_share_revocations') IS NULL
     ELSE EXISTS(SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
       WHERE c.oid=to_regclass('public.ev_report_share_revocations') AND r.rolname='vmms_ev_share_history_owner'
       AND c.relrowsecurity AND c.relforcerowsecurity AND NOT has_schema_privilege(r.oid,'public','CREATE')
       AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.roleid=r.oid AND (m.inherit_option OR m.set_option))
       AND has_table_privilege('vmms_cf_runtime',c.oid,'SELECT') AND has_table_privilege('vmms_cf_runtime',c.oid,'INSERT')
       AND NOT has_table_privilege('vmms_cf_runtime',c.oid,'UPDATE,DELETE,TRUNCATE')) END AS table_expected,
   NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
   has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AS ledger_readable`,[stage])).rows[0];
  const roleFlags=(await client.query(`SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,
    (SELECT count(*)::int FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS memberships
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  const owners=(await client.query(`SELECT c.relname,pg_get_userbyid(c.relowner) AS owner
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('ev_report_shares','evidence_records','staff_users','command_receipts','schema_migrations')
    ORDER BY c.relname`)).rows;
  const memberships=(await client.query(`SELECT pg_get_userbyid(roleid) AS role,admin_option,inherit_option,set_option
    FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user) ORDER BY role`)).rows;
  console.log(JSON.stringify({stage,ledgerCount:ledger.length,pending:stage==='before'?[migration]:[],checks,roleFlags,owners,memberships}));
  assert.ok(Object.values(checks).every(v=>v===true),'Production metadata gate failed');
  await client.query('ROLLBACK');
 } catch(error) {
  await client.query('ROLLBACK').catch(()=>{});
  throw error;
 } finally {client.release();}
} catch {
 // Database errors can contain endpoint details. Keep the failure output bounded.
 console.error('EV production metadata preflight failed. No writes were requested.');
 process.exitCode=1;
} finally {await pool.end();}
