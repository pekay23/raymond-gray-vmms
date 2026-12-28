// Run only against a newly provisioned, disposable PostgreSQL 17 cluster.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
assert.equal(process.env.VMMS_P03_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_P03_DISPOSABLE_URL??'');
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.username,'fixture_owner');
assert.equal(url.pathname,'/raymond_gray_vmms');
assert.ok(url.port && !url.search && !url.hash);
const owner=new pg.Pool({connectionString:url.toString()});
const migratorUrl=new URL(url);migratorUrl.username='vmms_migrator';migratorUrl.password='synthetic-p03-migrator';
let migrator;
try {
 const identity=(await owner.query("SELECT current_user AS who,rolsuper,current_setting('server_version_num')::int/10000 AS major FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(identity,{who:'fixture_owner',rolsuper:true,major:17});
 assert.equal((await owner.query("SELECT to_regclass('public.schema_migrations') AS t")).rows[0].t,null);
 for(const role of ['vmms_runtime','vmms_cf_runtime']) {
  assert.equal((await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount,0);
  await owner.query('CREATE ROLE '+role+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 }
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 assert.deepEqual((await readdir(dir)).filter(n=>n.endsWith('.sql')).sort(),localMigrationLedger);
 assert.deepEqual(localMigrationLedger.slice(0,productionLedger.length),productionLedger);
 await owner.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const apply=async(pool,name)=>{
  const c=await pool.connect();
  try {
   await c.query('BEGIN');await c.query(await readFile(new URL(name,dir),'utf8'));
   await c.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw Error(name+': '+e.message,{cause:e});}finally{c.release();}
 };
 for(const name of productionLedger.slice(0,-4)) await apply(owner,name);
 await owner.query("CREATE ROLE vmms_migrator LOGIN PASSWORD 'synthetic-p03-migrator' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 // Transfer only application objects. The bootstrap superuser also owns system objects.
 await owner.query('ALTER DATABASE raymond_gray_vmms OWNER TO vmms_migrator');
 await owner.query('ALTER SCHEMA public OWNER TO vmms_migrator');
 const objects=(await owner.query(`SELECT format('ALTER %s %I.%I OWNER TO vmms_migrator', CASE c.relkind
   WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,n.nspname,c.relname) AS sql
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='fixture_owner')
    AND c.relkind IN ('r','p','S','v','m') ORDER BY CASE WHEN c.relkind='S' THEN 1 ELSE 0 END`)).rows;
 for(const row of objects) await owner.query(row.sql);
 const functions=(await owner.query(`SELECT format('ALTER FUNCTION %I.%I(%s) OWNER TO vmms_migrator',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) AS sql
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='fixture_owner') AND p.prokind='f'`)).rows;
 for(const row of functions) await owner.query(row.sql);
 await owner.query('GRANT vmms_identity_function_owner,vmms_staff_account_function_owner TO vmms_migrator WITH ADMIN OPTION');
 migrator=new pg.Pool({connectionString:migratorUrl.toString()});
 const role=(await migrator.query('SELECT rolsuper,rolinherit,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
 assert.deepEqual(role,{rolsuper:false,rolinherit:false,rolbypassrls:false,rolcreaterole:false});
 for(const name of productionLedger.slice(-4)) await apply(migrator,name);
 assert.equal((await migrator.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n,176);
 const grants=(await owner.query(`SELECT bool_and(has_function_privilege('vmms_cf_runtime',f,'EXECUTE')) AS allowed
  FROM unnest(ARRAY['public.record_staff_session_mfa(text,timestamptz)'::regprocedure,
   'public.staff_session_has_recent_mfa(text,uuid)'::regprocedure,'public.change_staff_site_access(uuid,integer,boolean,boolean)'::regprocedure,
   'public.activate_verified_staff_account(uuid,integer)'::regprocedure,'public.my_partner_reservations()'::regprocedure,'public.lock_vehicle_g5_grant()'::regprocedure]) f`)).rows[0];
 assert.equal(grants.allowed,true);
 console.log('Restricted P03 migration proof passed: 172 to 176, runtime grants verified.');
} finally {await migrator?.end();await owner.end();}
