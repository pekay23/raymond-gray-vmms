// Read-only checks against the explicitly configured production database.
import assert from 'node:assert/strict';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
import {evProductionLedger as reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
const url=new URL(process.env.MIGRATION_DATABASE_URL??'');
assert.ok(/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname));
assert.equal(decodeURIComponent(url.pathname),'/raymond_gray_vmms');
const stage=process.argv[2];assert.ok(['before','after'].includes(stage));
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
try{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  const ledger=(await c.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  const expected=stage==='before'?productionLedger.slice(0,-2):reviewedProductionLedger;
  const matches=ledger.length===expected.length&&ledger.every((name,i)=>name===expected[i]);
  if(!matches)console.error(JSON.stringify({stage,ledgerCount:ledger.length,expectedCount:expected.length,
    firstDifference:ledger.findIndex((name,i)=>name!==expected[i])}));
  assert.ok(matches,'Unexpected production migration ledger.');
  const checks=(await c.query(`SELECT current_user='vmms_migrator' AS migrator,current_database()='raymond_gray_vmms' AS database,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS worker,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime' AND rolcanlogin AND NOT(rolsuper OR rolbypassrls)) AS runtime,
   has_schema_privilege(current_user,'public','CREATE') AS schema_create,
   has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
   NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly`)).rows[0];
  assert.ok(Object.values(checks).every(Boolean),'Production privileges do not match the reviewed baseline.');
  if(stage==='after'){
   for(const table of ['parts_requests','parts_catalogue_proposal_revisions','parts_goods_receipts','parts_stock_movements',
    'vehicle_attendance_locations','vehicle_attendance_location_reviews']){
    const r=(await c.query(`SELECT has_table_privilege('vmms_cf_runtime',$1,'SELECT') AND
     has_table_privilege('vmms_cf_runtime',$1,'INSERT') AND NOT has_table_privilege('vmms_cf_runtime',$1,'UPDATE,DELETE,TRUNCATE')
     AND (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=$1::regclass) AS ok`,['public.'+table])).rows[0];
    assert.equal(r.ok,true,'Unexpected restricted table privileges: '+table);
   }
  }
  await c.query('ROLLBACK');console.log(JSON.stringify({stage,ledgerCount:ledger.length,checks:'passed'}));
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}finally{await pool.end();}
