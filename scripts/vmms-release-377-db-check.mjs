// Production checks and narrowly scoped privilege preparation. Never print connection strings or business rows.
import assert from 'node:assert/strict';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
import {prepareReleasePrivileges} from './vmms-release-377-privileges.mjs';
const stage=process.argv[2];
assert.ok(['before','prepare','before-strict','after'].includes(stage));
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
let url;try{url=new URL(process.env.MIGRATION_DATABASE_URL);}catch{throw Error('Production database connection is not configured.');}
assert.ok(/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
let check='connection';
try{
 const c=await pool.connect();
 try{
  await c.query(stage==='prepare'?'BEGIN':'BEGIN READ ONLY');
  if(stage==='prepare'){
   await c.query("SET LOCAL lock_timeout='5s'");
   await c.query("SET LOCAL statement_timeout='30s'");
   await c.query("SELECT pg_advisory_xact_lock(hashtextextended('vmms-schema-migration',0))");
  }
  const identity=(await c.query(`SELECT current_user AS role,current_database() AS db,
    (SELECT rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)
       FROM pg_roles WHERE rolname='vmms_cf_runtime') AS runtime_safe,
    (SELECT pg_has_role(current_user,relowner,'USAGE') FROM pg_class WHERE oid='public.work_orders'::regclass) AS alter_orders,
    (SELECT pg_has_role(current_user,relowner,'USAGE') FROM pg_class WHERE oid='public.vehicles'::regclass) AS grant_vehicles,
    has_table_privilege(current_user,'public.schema_migrations','INSERT') AS ledger_write,
    (SELECT pg_has_role(current_user,relowner,'USAGE') FROM pg_class WHERE oid='public.schema_migrations'::regclass) AS manage_ledger,
    NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='vmms_cf_runtime')) AS no_memberships,
    (SELECT array_agg(a.privilege_type ORDER BY a.privilege_type)
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid='public.schema_migrations'::regclass
        AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_cf_runtime')
        AND NOT a.is_grantable) AS runtime_acl,
    NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid='public.schema_migrations'::regclass AND a.grantee=0
        AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) AS no_public_write,
    has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
      NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
    EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.work_orders'::regclass AND attname='soh_percent' AND NOT attisdropped) AS battery,
    has_table_privilege('vmms_cf_runtime','public.vehicles','UPDATE') AS vehicle_table_update,
    NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid='public.vehicles'::regclass AND a.grantee=0 AND a.privilege_type='UPDATE') AS no_public_vehicle_update,
    (SELECT array_agg(a.privilege_type ORDER BY a.privilege_type)
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.oid='public.vehicles'::regclass
        AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_cf_runtime')
        AND NOT a.is_grantable) AS vehicle_acl,
    NOT EXISTS(SELECT 1 FROM unnest(ARRAY['id','organisation_id','vin','customer_id']) col
      WHERE has_column_privilege('vmms_cf_runtime','public.vehicles',col,'UPDATE')) AS identity_protected,
    (SELECT bool_and(has_column_privilege('vmms_cf_runtime','public.vehicles',col,'UPDATE'))
      FROM unnest(ARRAY['registration','make','model','variant','powertrain']) col) AS descriptive_update,
    (SELECT bool_and(pg_has_role(current_user,proowner,'USAGE')) FROM pg_proc
      WHERE oid IN ('public.lock_vehicle_operation_grant(text)'::regprocedure,
        'public.lock_vehicle_payroll_grant(text)'::regprocedure,'public.lock_vehicle_payroll_approve_grant()'::regprocedure)) AS manage_locks,
    has_function_privilege('vmms_cf_runtime','public.lock_membership(uuid,uuid)','EXECUTE') AS membership_lock,
    has_function_privilege('vmms_cf_runtime','public.lock_vehicle_operation_grant(text)','EXECUTE') AND
      has_function_privilege('vmms_cf_runtime','public.lock_vehicle_payroll_grant(text)','EXECUTE') AND
      has_function_privilege('vmms_cf_runtime','public.lock_vehicle_payroll_approve_grant()','EXECUTE') AS financial_locks`)).rows[0];
  check='migration role';assert.equal(identity.role,'vmms_migrator');check='database identity';assert.equal(identity.db,'raymond_gray_vmms');
  for(const k of ['runtime_safe','alter_orders','grant_vehicles','ledger_write','manage_ledger','no_memberships','no_public_write','no_public_vehicle_update','manage_locks','membership_lock']){check=k;assert.equal(identity[k],true,k);}
  check='ledger privileges';
  if(!identity.ledger_readonly && ['before','prepare'].includes(stage)){
   assert.deepEqual(identity.runtime_acl,['DELETE','INSERT','SELECT','UPDATE']);
  }else assert.equal(identity.ledger_readonly,true);
  check='battery column';assert.equal(identity.battery,stage==='after','battery column');
  check='vehicle privileges';
  if(identity.vehicle_table_update && ['before','prepare'].includes(stage)){
   assert.deepEqual(identity.vehicle_acl,['DELETE','INSERT','SELECT','UPDATE']);
  }else{
   assert.equal(identity.vehicle_table_update,false);
   assert.equal(identity.identity_protected,true);
   assert.equal(identity.descriptive_update,true);
  }
  check='financial lock privileges';
  if(!['before','prepare'].includes(stage))assert.equal(identity.financial_locks,true);
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  check='migration ledger';assert.deepEqual(ledger,stage==='after'?productionLedger:productionLedger.slice(0,-1));
  if(stage==='prepare'){
   check='privilege preparation';
   await prepareReleasePrivileges(c,identity);
   await c.query('COMMIT');
  }else await c.query('ROLLBACK');
  console.log('Production database check passed:',stage,ledger.length);
 }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
}catch(e){console.error('Production database check failed:',check,e.code??e.name);process.exitCode=1;}
finally{await pool.end();}
