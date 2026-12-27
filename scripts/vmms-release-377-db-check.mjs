// Read-only production checks. Never print connection strings or business rows.
import assert from 'node:assert/strict';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
const stage=process.argv[2];
assert.ok(stage==='before'||stage==='after');
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
let url;try{url=new URL(process.env.MIGRATION_DATABASE_URL);}catch{throw Error('Production database connection is not configured.');}
assert.ok(url.hostname.endsWith('.neon.tech')&&!url.hostname.includes('-pooler'));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
try{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  const identity=(await c.query(`SELECT current_user AS role,current_database() AS db,
    (SELECT rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)
       FROM pg_roles WHERE rolname='vmms_cf_runtime') AS runtime_safe,
    (SELECT pg_has_role(current_user,relowner,'USAGE') FROM pg_class WHERE oid='public.work_orders'::regclass) AS alter_orders,
    (SELECT pg_has_role(current_user,relowner,'USAGE') FROM pg_class WHERE oid='public.vehicles'::regclass) AS grant_vehicles,
    has_table_privilege(current_user,'public.schema_migrations','INSERT') AS ledger_write,
    has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
      NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
    EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.work_orders'::regclass AND attname='soh_percent' AND NOT attisdropped) AS battery,
    has_column_privilege('vmms_cf_runtime','public.vehicles','registration','UPDATE') AS correction,
    NOT has_column_privilege('vmms_cf_runtime','public.vehicles','vin','UPDATE') AS vin_protected,
    NOT has_column_privilege('vmms_cf_runtime','public.vehicles','customer_id','UPDATE') AS owner_protected`)).rows[0];
  assert.equal(identity.role,'vmms_migrator');assert.equal(identity.db,'raymond_gray_vmms');
  for(const k of ['runtime_safe','alter_orders','grant_vehicles','ledger_write','ledger_readonly','vin_protected','owner_protected'])assert.equal(identity[k],true,k);
  assert.equal(identity.battery,stage==='after','battery column');
  assert.equal(identity.correction,stage==='after','correction grant');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(ledger,stage==='before'?productionLedger.slice(0,-1):productionLedger);
  await c.query('ROLLBACK');
  console.log('Production read-only database check passed:',stage,ledger.length);
 }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
}catch(e){console.error('Production database check failed:',e.code??e.name);process.exitCode=1;}
finally{await pool.end();}
