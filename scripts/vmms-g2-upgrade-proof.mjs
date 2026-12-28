// Rehearse only in the disposable database created by vmms-local-journey-runner.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {verifyVercelProductionSchema} from '../apps/api/src/vercel-production-schema.ts';
import {startReleasedVercelProof} from './vmms-vercel-rollback-proof.mjs';
import {spawnSync} from 'node:child_process';
import {rm} from 'node:fs/promises';

const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.equal(process.env.NODE_ENV,'test');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.username,'fixture_owner');
assert.equal(url.pathname,'/postgres');
const db=new pg.Pool({connectionString:url.toString()});
const dir=new URL('../apps/api/migrations/',import.meta.url);
try {
 assert.equal((await db.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);
 await db.query('CREATE ROLE vmms_cf_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 await db.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 assert.ok(files.includes('392_reviewed_worker_parts_privileges.sql'));
 assert.equal(files.at(-1),'397_runtime_migration_ledger_readonly.sql');
 const apply=async file=>{
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query(await readFile(new URL(file,dir),'utf8'));
   await c.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[file]);
   await c.query('COMMIT');
  }catch(error){await c.query('ROLLBACK');throw new Error('Migration failed: '+file,{cause:error});}
  finally{c.release();}
 };
 for(const file of files.filter(f=>f<'393_'))await apply(file);
 // The existing Vercel runtime has direct ledger write privileges.
 await db.query('GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON public.schema_migrations TO vmms_runtime');
 // Reproduce the existing Worker baseline grant copy before the candidate upgrade.
 const grants=await db.query(`SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,
  CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) statement,a.is_grantable
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')
   AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable
  FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped
   AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,
   pg_get_function_identity_arguments(p.oid)),a.is_grantable FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public'
   AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable
  FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public'
   AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement`);
 for(const grant of grants.rows){assert.equal(grant.is_grantable,false);await db.query(grant.statement);}
 // Production explicitly keeps the migration ledger read-only for the Worker.
 await db.query('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.schema_migrations FROM vmms_cf_runtime');
 await db.query('GRANT SELECT ON public.schema_migrations TO vmms_cf_runtime');
 // Check the actual released bridge gate against every additive ledger state.
 const build=spawnSync(process.execPath,['--import','tsx','scripts/build-g2-release-bridge.mjs'],{encoding:'utf8'});
 assert.equal(build.status,0,'Bridge generation failed');
 const bridge=build.stdout.trim();
 let released;
 try {
  const source=await readFile(bridge+'/apps/api/src/cloudflare-production-candidate.ts','utf8');
  const sql=source.match(/const checked=await c\.query\(`(SELECT current_user=[\s\S]*?)`,\[(\[[^\n]*\])\]\);/);
  assert.ok(sql,'Released bridge gate not found');
  const ledger=JSON.parse(sql[2]);
  // Only the disposable database name differs from the production gate.
  const query=sql[1].replace("current_database()='raymond_gray_vmms'","current_database()='postgres'");
  const checkBridge=async()=>{
   const connection=await db.connect();
   try{
    await connection.query('BEGIN READ ONLY');await connection.query('SET LOCAL ROLE vmms_cf_runtime');
    const result=await connection.query(query,[ledger]);
    assert.ok(Object.values(result.rows[0]).every(Boolean),'Bridge gate failed: '+JSON.stringify(
     Object.entries(result.rows[0]).filter(([,value])=>!value).map(([key])=>key)));
    await connection.query('ROLLBACK');
   }catch(error){await connection.query('ROLLBACK');throw error;}finally{connection.release();}
  };
  const rejectPrematureCandidate=async()=>{
   const connection=await db.connect();
   try{
    await connection.query('BEGIN READ ONLY');await connection.query('SET LOCAL ROLE vmms_runtime');
    await assert.rejects(()=>verifyVercelProductionSchema(connection,'postgres'));
    await connection.query('ROLLBACK');
   }catch(error){await connection.query('ROLLBACK');throw error;}finally{connection.release();}
  };
  released=await startReleasedVercelProof(bridge,db);
  await rejectPrematureCandidate();
  await checkBridge();
  await released.check('392');
  for(const file of files.filter(f=>f>='393_')){
   await apply(file);await checkBridge();await released.check(file.slice(0,3));
   if(file!==files.at(-1))await rejectPrematureCandidate();
  }
  console.log('PASS released Vercel API sign-in, retained sessions, scoped queue, cross-site denial and candidate early rejection through 392–397');
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query("UPDATE public.schema_migrations SET name='synthetic-invalid.sql' WHERE name=$1",[files.at(-1)]);
   await c.query('SET LOCAL ROLE vmms_cf_runtime');
   const result=await c.query(query,[ledger]);
   assert.equal(result.rows[0].exact_ledger,false);
   await c.query('ROLLBACK');
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  console.log('PASS released bridge gate at 392 through 397 and corrupted ledger denial');
 }finally{if(released)await released.close();await rm(bridge,{recursive:true,force:true});}
 const c=await db.connect();
 try{
  await c.query('BEGIN');await c.query('SET LOCAL ROLE vmms_cf_runtime');
  assert.equal((await c.query('SELECT current_user')).rows[0].current_user,'vmms_cf_runtime');
  for(const table of ['work_order_technical_scope_reviews','work_order_g2_decisions','vehicle_post_release_inspections','hv_responsibility_assignments']){
   const r=await c.query(`SELECT has_table_privilege(current_user,$1,'SELECT') AND has_table_privilege(current_user,$1,'INSERT')
    AND NOT has_table_privilege(current_user,$1,'UPDATE,DELETE,TRUNCATE') AS allowed,
    (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=$1::regclass) AS scoped`,['public.'+table]);
   assert.deepEqual(r.rows[0],{allowed:true,scoped:true},table);
  }
  for(const fn of ['public.lock_g2_grant(text,uuid,uuid,integer)','public.lock_g2_qualification(uuid,text)',
   'public.lock_g2_active_staff(uuid)','public.lock_parts_catalogue_grant(text)','public.lock_greenfield_import_grant()',
   'public.lock_vehicle_operation_grant(text)','public.lock_vehicle_refund_grant(text)',
   'public.lock_vehicle_ledger_grant(text)','public.lock_vehicle_document_grant(text)',
   'public.lock_vehicle_rate_grant(text)','public.lock_legacy_vehicle_grant(text)',
   'public.lock_vehicle_payroll_grant(text)','public.current_site_head_reader()','public.vehicle_hr_can(text)'])
   assert.equal((await c.query("SELECT has_function_privilege(current_user,$1,'EXECUTE') AS allowed",[fn])).rows[0].allowed,true,fn);
  const ledger=await c.query(`SELECT has_table_privilege(current_user,'public.schema_migrations','SELECT') AND
   NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS readonly`);
  // Baseline grants may include ledger writes; production separately restricts the ledger.
  assert.equal(ledger.rows[0].readonly,true);
  await c.query('ROLLBACK');
 }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
 const vercel=await db.connect();
 try{
  await vercel.query('BEGIN');
  await vercel.query('SET LOCAL ROLE vmms_runtime');
  await verifyVercelProductionSchema(vercel,'postgres');
  await vercel.query('ROLLBACK');
  await vercel.query('BEGIN');
  await vercel.query("UPDATE public.schema_migrations SET name='synthetic-invalid.sql' WHERE name=$1",[files.at(-1)]);
  await vercel.query('SET LOCAL ROLE vmms_runtime');
  await assert.rejects(()=>verifyVercelProductionSchema(vercel,'postgres'));
  await vercel.query('ROLLBACK');
 }catch(error){await vercel.query('ROLLBACK');throw error;}finally{vercel.release();}
 console.log('PASS Vercel runtime exact-ledger guard and corrupted ledger denial');
 console.log('PASS restricted Worker role 392→397 migration upgrade, scoped decision tables and function privileges');
}finally{await db.end();}
