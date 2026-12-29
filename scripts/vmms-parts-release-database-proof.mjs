// Run only in a new disposable PostgreSQL 17 cluster.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {productionLedger} from '../apps/api/src/cloudflare-production-ledger.ts';
import {evProductionLedger as reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
assert.equal(process.env.VMMS_PARTS_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_PARTS_DISPOSABLE_URL??'');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'fixture_owner');
assert.equal(url.pathname,'/raymond_gray_vmms');assert.ok(url.port&&!url.search&&!url.hash);
const owner=new pg.Pool({connectionString:url.toString()});
let migrator,worker;
try {
 const identity=(await owner.query("SELECT current_user AS who,rolsuper,current_setting('server_version_num')::int/10000 AS major FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(identity,{who:'fixture_owner',rolsuper:true,major:17});
 assert.equal((await owner.query("SELECT to_regclass('public.schema_migrations') AS t")).rows[0].t,null);
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 assert.deepEqual((await readdir(dir)).filter(n=>n.endsWith('.sql')&&n<'399_').sort(),reviewedProductionLedger);
 for(const role of ['vmms_runtime','vmms_cf_runtime']){
  assert.equal((await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount,0);
  await owner.query('CREATE ROLE '+role+" LOGIN PASSWORD 'synthetic-release-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 }
 await owner.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 const apply=async(pool,name)=>{
  const c=await pool.connect();
  try{await c.query('BEGIN');await c.query(await readFile(new URL(name,dir),'utf8'));
   await c.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error(name+': '+e.message,{cause:e});}finally{c.release();}
 };
 for(const name of productionLedger.slice(0,-2))await apply(owner,name);
 await owner.query("CREATE ROLE vmms_migrator LOGIN PASSWORD 'synthetic-release-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
 await owner.query('GRANT SELECT ON public.schema_migrations TO vmms_cf_runtime');
 await owner.query('ALTER DATABASE raymond_gray_vmms OWNER TO vmms_migrator');
 await owner.query('ALTER SCHEMA public OWNER TO vmms_migrator');
 const objects=(await owner.query(`SELECT format('ALTER %s %I.%I OWNER TO vmms_migrator',CASE c.relkind
  WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,n.nspname,c.relname) AS sql
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
   AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='fixture_owner') AND c.relkind IN ('r','p','S','v','m')
  ORDER BY CASE WHEN c.relkind='S' THEN 1 ELSE 0 END`)).rows;
 for(const row of objects)await owner.query(row.sql);
 const functions=(await owner.query(`SELECT format('ALTER FUNCTION %I.%I(%s) OWNER TO vmms_migrator',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) AS sql
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
   AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='fixture_owner') AND p.prokind='f'`)).rows;
 for(const row of functions)await owner.query(row.sql);
 await owner.query('GRANT vmms_identity_function_owner,vmms_staff_account_function_owner TO vmms_migrator WITH ADMIN OPTION');
 const asRole=role=>{const u=new URL(url);u.username=role;u.password='synthetic-release-only';return new pg.Pool({connectionString:u.toString()});};
 migrator=asRole('vmms_migrator');worker=asRole('vmms_cf_runtime');
 const bridgeGate=async()=>{
  const r=(await worker.query(`SELECT (array_agg(name::text ORDER BY name COLLATE "C"))=
    ($1::text[])[1:(SELECT count(*)::int FROM public.schema_migrations)] AS ok
    FROM public.schema_migrations`,[reviewedProductionLedger])).rows[0];
  assert.equal(r.ok,true,'Bridge ledger prefix');
 };
 await bridgeGate();
 for(const name of reviewedProductionLedger.slice(productionLedger.length-2)){
  await apply(migrator,name);
  await bridgeGate();
 }
 const ledger=(await worker.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
 assert.deepEqual(ledger,reviewedProductionLedger);
 const tables=['vehicle_attendance_locations','vehicle_attendance_location_reviews','parts_requests','parts_request_photos',
  'parts_request_updates','parts_catalogue_proposal_revisions','parts_site_suppliers','parts_supplier_status_revisions',
  'parts_serials','parts_goods_receipts','parts_stock_movements'];
 for(const table of tables){
  const r=(await worker.query(`SELECT has_table_privilege(current_user,$1,'SELECT') AS read,
   has_table_privilege(current_user,$1,'INSERT') AS write,NOT has_table_privilege(current_user,$1,'UPDATE,DELETE,TRUNCATE') AS immutable,
   (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=$1::regclass) AS rls`,['public.'+table])).rows[0];
  assert.ok(Object.values(r).every(Boolean),table);
  assert.equal((await worker.query('SELECT count(*)::int AS n FROM public.'+table)).rows[0].n,0);
 }
 const grants=(await worker.query(`SELECT has_function_privilege(current_user,'public.lock_parts_catalogue_grant(text)','EXECUTE')
  AND has_function_privilege(current_user,'public.lock_parts_release_grant()','EXECUTE')
  AND has_function_privilege(current_user,'public.head_vehicle_finance_totals()','EXECUTE')
  AND has_function_privilege(current_user,'public.current_site_head_reader()','EXECUTE')
  AND has_function_privilege(current_user,'public.lock_parts_role_placements()','EXECUTE')
  AND NOT has_table_privilege(current_user,'public.staff_role_placements','UPDATE') AS ok`)).rows[0];
 assert.equal(grants.ok,true);
 assert.deepEqual((await worker.query('SELECT public.lock_parts_role_placements() AS p')).rows[0].p,[]);
 const org=randomUUID(),site=randomUUID(),actor=randomUUID();
 await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic release proof']);
 await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'RELEASE','Synthetic release site']);
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',[actor,'synthetic-release','Synthetic reviewer','synthetic']);
 await owner.query('INSERT INTO staff_role_placements(organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,$4,$3,$3)',[org,site,actor,'parts-logistics']);
 const c=await worker.connect();
 try{
  await c.query('BEGIN');
  await c.query("SELECT set_config('app.organisation_id',$1,true),set_config('app.site_id',$2,true),set_config('app.actor_id',$3,true)",[org,site,actor]);
  const placements=(await c.query('SELECT public.lock_parts_role_placements() AS p')).rows[0].p;
  assert.equal(placements.length,1);assert.equal(placements[0].role_code,'parts-logistics');
 }finally{await c.query('ROLLBACK');c.release();}

 console.log(JSON.stringify({baseline:productionLedger.length-2,upgraded:ledger.length,restrictedTables:tables.length,productionTouched:false}));
}finally{await worker?.end();await migrator?.end();await owner.end();}
