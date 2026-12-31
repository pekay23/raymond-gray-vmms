function requireIntegratedReleaseReview(){throw new Error('Integrated catchment release requires a separately reviewed 400 to 403 rollout.');}
requireIntegratedReleaseReview();
// Metadata-only production checks. No business rows are read or written.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
import {assertCatchmentProductionBaseline} from '../apps/api/src/migration-plan.ts';

assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.ok(url.hostname.endsWith('.neon.tech')&&!url.hostname.includes('-pooler'));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const stage=process.argv[2];assert.ok(['before','after'].includes(stage));
const pool=new pg.Pool({connectionString:url.toString()});
try{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  assert.equal((await c.query("SELECT current_user='vmms_migrator' AS ok")).rows[0].ok,true);
  const role=(await c.query(`SELECT rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS safe
    FROM pg_roles WHERE rolname='vmms_cf_runtime'`)).rows[0];
  assert.equal(role?.safe,true);
  const applied=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(x=>x.name);
  assertCatchmentProductionBaseline(localMigrationLedger,applied,true);
  assert.equal(applied.length,localMigrationLedger.length-(stage==='before'?1:0));
  const inserts={
   aggregate_roots:['id','organisation_id','site_id','aggregate_type'],
   domain_events:['id','organisation_id','site_id','aggregate_id','aggregate_type','aggregate_version','actor_id','event_type','reason','previous_state','new_state'],
   command_receipts:['organisation_id','site_id','actor_id','command_id','fingerprint','response'],
   outbox:['id','organisation_id','site_id','event_id','payload'],
   sensitive_read_events:['organisation_id','site_id','actor_id','action','projection_revision','result_count','request_id'],
  };
  for(const [table,names] of Object.entries(inserts))for(const column of names){
   const r=await c.query("SELECT has_column_privilege('vmms_cf_runtime',$1,$2,'INSERT') AS ok",['public.'+table,column]);
   assert.equal(r.rows[0].ok,true,table+'.'+column+' INSERT');
  }
  for(const column of ['organisation_id','site_id','actor_id','command_id','fingerprint','response']){
   const r=await c.query("SELECT has_column_privilege('vmms_cf_runtime','public.command_receipts',$1,'SELECT') AS ok",[column]);
   assert.equal(r.rows[0].ok,true,'command_receipts.'+column+' SELECT');
  }
  const columns={
   staff_users:['id','active'],memberships:['user_id','site_id','active'],
   work_orders:['id','organisation_id','site_id','vehicle_id','version','powertrain_class','client_party_id'],
   service_requests:['id','organisation_id','site_id','work_order_id'],
   evidence_records:['id','organisation_id','site_id','scan_state'],
   staff_qualifications:['id','organisation_id','site_id','staff_user_id','qualification_code','qualification_revision','state','valid_from','valid_until','powertrain_classes','restrictions'],
   holds:['id','organisation_id','site_id','work_order_id','severity'],
   work_order_hold_resolutions:['id','organisation_id','site_id','work_order_id','hold_id'],
   ev_assessment_cases:['id','organisation_id','site_id','work_order_id'],
   ev_assessment_revisions:['id','organisation_id','site_id','case_id','revision','state','content'],
  };
  for(const [table,names] of Object.entries(columns))for(const column of names){
   const r=await c.query("SELECT has_column_privilege('vmms_cf_runtime',$1,$2,'SELECT') AS ok",['public.'+table,column]);
   assert.equal(r.rows[0].ok,true,table+'.'+column+' SELECT');
  }
  if(stage==='after'){
   for(const table of ['catchment_v2_identity_links','catchment_v2_requests','catchment_v2_deliveries',
     'catchment_v2_revision_reviews','catchment_v2_quote_bindings','service_catchment_quotes','service_catchment_cases']){
    const r=await c.query(`SELECT relrowsecurity AND relforcerowsecurity AND has_table_privilege('vmms_cf_runtime',oid,'SELECT')
      AND NOT has_table_privilege('vmms_cf_runtime',oid,'DELETE,TRUNCATE') AS ok FROM pg_class WHERE oid=to_regclass($1)`,['public.'+table]);
    assert.equal(r.rows[0]?.ok,true,table+' RLS/read boundary');
   }
   const r=await c.query(`SELECT NOT has_table_privilege('vmms_cf_runtime','public.catchment_v2_identity_links','INSERT,UPDATE,DELETE')
     AND has_function_privilege('vmms_cf_runtime','public.lock_catchment_grant(text)','EXECUTE') AS ok`);
   assert.equal(r.rows[0].ok,true);
  }
  await c.query('ROLLBACK');
 }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
 console.log('Catchment production metadata preflight passed:',stage);
}finally{await pool.end();}
