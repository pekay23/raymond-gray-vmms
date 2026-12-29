// Isolated PostgreSQL 17 rehearsal. Never point this at a shared database.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
assert.equal(process.env.VMMS_EV_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_EV_DISPOSABLE_URL??'');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'fixture_owner');
assert.equal(url.pathname,'/raymond_gray_vmms');assert.ok(url.port&&!url.search&&!url.hash);
const owner=new pg.Pool({connectionString:url.toString()});
let migrator;
try {
 const identity=(await owner.query("SELECT current_user AS name,rolsuper,current_setting('server_version_num')::int/10000 AS major FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(identity,{name:'fixture_owner',rolsuper:true,major:17});
 assert.equal((await owner.query("SELECT to_regclass('public.schema_migrations') AS t")).rows[0].t,null);
 for(const role of ['vmms_runtime','vmms_cf_runtime']) {
  assert.equal((await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount,0);
  await owner.query('CREATE ROLE '+role+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 }
 await owner.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 const apply=async(pool,name)=>{
  const c=await pool.connect();
  try{await c.query('BEGIN');await c.query(await readFile(new URL(name,dir),'utf8'));
   await c.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error(name+': '+e.message,{cause:e});}finally{c.release();}
 };
 const migration='398_ev_report_share_revocations.sql';
 assert.ok(localMigrationLedger.includes(migration));
 for(const name of localMigrationLedger.slice(0,localMigrationLedger.indexOf(migration)))await apply(owner,name);
 const password=randomBytes(24).toString('hex');
 await owner.query("CREATE ROLE vmms_migrator LOGIN CREATEROLE NOSUPERUSER NOCREATEDB NOINHERIT NOBYPASSRLS PASSWORD '"+password+"'");
 await owner.query('ALTER SCHEMA public OWNER TO vmms_migrator');
 for(const table of ['ev_report_shares','evidence_records','staff_users','command_receipts','schema_migrations'])
  await owner.query('ALTER TABLE public.'+table+' OWNER TO vmms_migrator');
 await owner.query('ALTER FUNCTION public.reject_ev_assessment_history_change() OWNER TO vmms_migrator');
 const mu=new URL(url);mu.username='vmms_migrator';mu.password=password;migrator=new pg.Pool({connectionString:mu.toString()});
 await apply(migrator,migration);
 const result=(await owner.query(`SELECT
  (SELECT NOT rolcanlogin AND NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
   FROM pg_roles WHERE rolname='vmms_ev_share_history_owner') AS restricted_owner,
  (SELECT pg_get_userbyid(relowner)='vmms_ev_share_history_owner' AND relrowsecurity AND relforcerowsecurity
   FROM pg_class WHERE oid='public.ev_report_share_revocations'::regclass) AS forced_rls,
  NOT has_schema_privilege('vmms_ev_share_history_owner','public','CREATE') AS no_schema_create,
  NOT has_table_privilege('vmms_ev_share_history_owner','public.ev_report_shares','REFERENCES') AS no_extra_references,
  NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname='vmms_ev_share_history_owner')
    AND (inherit_option OR set_option OR NOT admin_option OR pg_get_userbyid(member)<>'vmms_migrator')) AS no_active_members,
  has_table_privilege('vmms_cf_runtime','public.ev_report_share_revocations','SELECT') AND
  has_table_privilege('vmms_cf_runtime','public.ev_report_share_revocations','INSERT') AND
  NOT has_table_privilege('vmms_cf_runtime','public.ev_report_share_revocations','UPDATE,DELETE,TRUNCATE') AS restricted_worker`)).rows[0];
 assert.ok(Object.values(result).every(Boolean),JSON.stringify(result));
 console.log(JSON.stringify({migration,checks:result,productionTouched:false}));
} finally {await migrator?.end();await owner.end();}
