// Destructive only inside a separately provisioned, empty disposable PG17 cluster.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,readdir,mkdtemp,rm,mkdir,copyFile,symlink,writeFile} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import pg from 'pg';
import {prepareReleasePrivileges} from './vmms-release-377-privileges.mjs';
import {detail} from '../apps/api/dist/workshop.js';
import {migrationPlan,assertReviewedManifest} from '../apps/api/dist/migration-plan.js';
import {productionLedger} from '../apps/api/dist/cloudflare-production-ledger.js';
import {localMigrationLedger} from '../apps/api/dist/local-migration-ledger.js';
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
const raw=process.env.VMMS_P02_DISPOSABLE_URL;
assert.equal(process.env.VMMS_P02_DISPOSABLE,'yes','Explicit disposable cluster opt-in required.');
assert.ok(raw,'A disposable cluster URL is required.');
const endpoint=new URL(raw);
assert.ok(['postgres:','postgresql:'].includes(endpoint.protocol));
assert.equal(endpoint.hostname,'127.0.0.1');
assert.equal(endpoint.username,'fixture_owner');
assert.equal(endpoint.pathname,'/postgres');
assert.ok(endpoint.port && !endpoint.search && !endpoint.hash);
const url=(db,user='fixture_owner',password=decodeURIComponent(endpoint.password))=>{
  const u=new URL(endpoint);u.pathname='/'+db;u.username=user;u.password=password;return u.toString();
};
const proofPool=connectionString=>{
  const pool=new pg.Pool({connectionString});
  // An idle connection can be terminated during disposable database cleanup.
  pool.on('error',error=>console.error('Disposable pool connection terminated:',error.code??'unknown'));
  return pool;
};
const admin=proofPool(raw);
const dbs=[];
const roles=[];
const suffix=randomBytes(6).toString('hex');
const source='raymond_gray_vmms', pre='vmms_p02_pre_'+suffix, post='vmms_p02_post_'+suffix,fresh='vmms_p02_fresh_'+suffix;
const scratch=await mkdtemp(join(tmpdir(),'vmms-p02-proof-'));
let owner,runtime;
const run=async(command,args,options={},input,output)=>{
  const child=spawn(command,args,{env:{...process.env,...options},stdio:['pipe','pipe','pipe']});
  let error='';child.stderr.on('data',b=>{error+=b.toString();});
  const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error(command+' failed: '+error.slice(0,500))));});
  const streams=[done];
  if(input)streams.push(pipeline(input,child.stdin));else child.stdin.end();
  if(output)streams.push(pipeline(child.stdout,output));else child.stdout.resume();
  await Promise.all(streams);
};
const pgTool=async(tool,db,input,output)=>{
  const container=process.env.VMMS_P02_PG_CONTAINER;
  if(container){
    assert.match(container,/^[a-f0-9]{12,64}$/);
    await run('docker',['exec','-i','-e','PGPASSWORD='+decodeURIComponent(endpoint.password),container,tool,'-h','127.0.0.1','-p','5432','-U','fixture_owner','-d',db,...(tool==='pg_dump'?['-Fc']:['--exit-on-error'])],{},input,output);
  }else{
    const bin=process.env.VMMS_P02_PG_BIN;
    assert.ok(bin,'PG17 client directory required.');
    await run(join(bin,tool),['-h','127.0.0.1','-p',endpoint.port,'-U','fixture_owner','-d',db,...(tool==='pg_dump'?['-Fc']:['--exit-on-error'])],{PGPASSWORD:decodeURIComponent(endpoint.password)},input,output);
  }
};
const createDb=async name=>{assert.match(name,/^(raymond_gray_vmms|vmms_p02_(pre|post|fresh)_[a-f0-9]{12})$/);await admin.query('CREATE DATABASE "'+name+'"');dbs.push(name);};
const connect=name=>proofPool(url(name));
const count=async pool=>(await pool.query('SELECT count(*)::int n FROM public.schema_migrations')).rows[0].n;
try{
  const version=(await admin.query("SELECT current_setting('server_version_num')::int/10000 AS major, current_user AS who, rolsuper FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.deepEqual(version,{major:17,who:'fixture_owner',rolsuper:true});
  const existing=await admin.query("SELECT 1 FROM pg_database WHERE datname='raymond_gray_vmms' UNION ALL SELECT 1 FROM pg_roles WHERE rolname IN ('vmms_runtime','vmms_cf_runtime')");
  assert.equal(existing.rowCount,0,'Refusing a cluster with existing VMMS databases or roles.');
  for(const role of ['vmms_runtime','vmms_cf_runtime']){
    await admin.query("CREATE ROLE "+role+" LOGIN PASSWORD 'synthetic-p02-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");roles.push(role);
  }
  await createDb(source);owner=connect(source);
  const dir=new URL('../apps/api/migrations/',import.meta.url);
  const allFiles=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
  assertReviewedManifest(allFiles,localMigrationLedger);
  // Preserve the historical P02 proof at its reviewed 382 boundary. Later
  // local-only migrations are exercised by the current PostgreSQL test suite.
  const files=[...productionLedger,'382_quality_inspection_report_audit.sql'];
  assert.deepEqual(allFiles.slice(0,files.length),files);assert.equal(files.length,177);
  const candidate=join(scratch,'candidate');
  await mkdir(join(candidate,'apps/api/scripts'),{recursive:true});
  await mkdir(join(candidate,'apps/api/src'),{recursive:true});
  await mkdir(join(candidate,'apps/api/migrations'),{recursive:true});
  await writeFile(join(candidate,'package.json'),'{"type":"module"}\n');
  await symlink(resolve('node_modules'),join(candidate,'node_modules'),'dir');
  await copyFile(resolve('apps/api/scripts/migrate.ts'),join(candidate,'apps/api/scripts/migrate.ts'));
  for(const name of ['migration-plan.ts','migration-checksums.ts','cloudflare-production-ledger.ts','reviewed-production-ledger.ts'])
    await copyFile(resolve('apps/api/src',name),join(candidate,'apps/api/src',name));
  await writeFile(join(candidate,'apps/api/src/local-migration-ledger.ts'),
    "import {productionLedger} from './cloudflare-production-ledger.js';\nexport const localMigrationLedger=[...productionLedger,'382_quality_inspection_report_audit.sql'] as const;\n");
  for(const name of files)await copyFile(new URL(name,dir),join(candidate,'apps/api/migrations',name));
  assert.equal(files.at(-1),'382_quality_inspection_report_audit.sql');
  assert.equal(files.at(-6),'377_vehicle_intake_battery_and_corrections.sql');
  assert.equal(files.at(-2),'381_vehicle_g5_handover_grant.sql');
  await owner.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  for(const name of files.slice(0,-6)){
    const c=await owner.connect();
    try{await c.query('BEGIN');await c.query(await readFile(new URL(name,dir),'utf8'));await c.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);await c.query('COMMIT');}
    catch(e){await c.query('ROLLBACK');throw Error('Baseline migration '+name+' failed: '+e.message,{cause:e});}
    finally{c.release();}
  }
  const grants=(await owner.query(grantQuery)).rows;
  for(const row of grants){
    assert.equal(row.is_grantable,false);assert.ok(!['TRUNCATE','CREATE'].includes(row.privilege_type));
    await owner.query(row.statement);
  }
  await owner.query('GRANT SELECT ON public.schema_migrations TO vmms_cf_runtime');
  const repair=await owner.connect();
  try{
    await repair.query('BEGIN');
    await repair.query('GRANT INSERT,UPDATE,DELETE ON public.schema_migrations TO vmms_cf_runtime');
    await repair.query('GRANT UPDATE ON public.vehicles TO vmms_cf_runtime');
    await repair.query('REVOKE EXECUTE ON FUNCTION public.lock_vehicle_operation_grant(text),public.lock_vehicle_payroll_grant(text),public.lock_vehicle_payroll_approve_grant() FROM vmms_cf_runtime');
    await prepareReleasePrivileges(repair,{ledger_readonly:false,vehicle_table_update:true});
    await repair.query('ROLLBACK');
  }catch(e){await repair.query('ROLLBACK');throw e;}finally{repair.release();}
  runtime=proofPool(url(source,'vmms_cf_runtime','synthetic-p02-only'));
  const applied=async()=> (await owner.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
  assert.deepEqual(migrationPlan(files,await applied()),files.slice(-6));
  const org=randomUUID(),site=randomUUID(),customer=randomUUID(),vehicle=randomUUID();
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic P02 organisation']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'P02','Synthetic P02 site']);
  await owner.query('INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,$3,$4,$5)',[customer,org,'Synthetic customer','+233200000000','']);
  await owner.query('INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,$4,$5,$6,$7)',[vehicle,org,customer,'WVWZZZ1JZXW000002','P02-001','Synthetic','Fixture']);
  const otherSite=randomUUID(),actor=randomUUID(),payer=randomUUID();
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[otherSite,org,'P03','Synthetic other site']);
  await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',[actor,'synthetic-p02','Synthetic staff','synthetic']);
  await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,site]);
  await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'person','Synthetic payer')",[payer,org]);
  const orders=[];
  for(const [index,location] of [site,otherSite].entries()){
    const visit=randomUUID(),order=randomUUID();orders.push(order);
    await owner.query('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[visit,org,location,vehicle]);
    await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order')",[order,org,location]);
    await owner.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,
      client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking)
      VALUES($1,$2,$3,$4,$5,$6,$7,100,$8,'P02',$9,'ICE','unknown')`,[order,org,location,visit,customer,vehicle,'P02-'+index,payer,index+1]);
  }
  for(const capability of ['invoice.issue','payroll.period.read','payroll.period.approve']){
    await owner.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
      VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic P02',now()-interval '1 day')`,[randomUUID(),org,site,actor,capability]);
  }
  const scoped=async(location,fn)=>{
    const c=await runtime.connect();
    try{await c.query('BEGIN');await c.query("SELECT set_config('app.organisation_id',$1,true),set_config('app.site_id',$2,true),set_config('app.actor_id',$3,true)",[org,location,actor]);return await fn(c);}
    finally{await c.query('ROLLBACK');c.release();}
  };
  assert.equal((await runtime.query('SELECT id FROM public.work_orders WHERE id=ANY($1::uuid[])',[orders])).rowCount,0);
  await scoped(site,async c=>{
    const projection=await detail(c,orders[0]);assert.equal(projection.sohPercent,null);
    const visible=await c.query('SELECT id FROM public.work_orders WHERE id=ANY($1::uuid[])',[orders]);
    assert.deepEqual(visible.rows.map(r=>r.id),[orders[0]]);
    const locks=(await c.query("SELECT public.lock_membership($1,$2) AS membership,public.lock_vehicle_operation_grant('invoice.issue') AS billing,public.lock_vehicle_payroll_grant('payroll.period.read') AS payroll,public.lock_vehicle_payroll_approve_grant() AS approval",[actor,site])).rows[0];
    assert.equal(locks.membership,true);assert.ok(locks.billing&&locks.payroll&&locks.approval);
  });
  await scoped(otherSite,async c=>{
    const locks=(await c.query("SELECT public.lock_membership($1,$2) AS membership,public.lock_vehicle_operation_grant('invoice.issue') AS billing,public.lock_vehicle_payroll_grant('payroll.period.read') AS payroll",[actor,otherSite])).rows[0];
    assert.ok(!locks.membership&&!locks.billing&&!locks.payroll);
  });
  const beforeFile=join(scratch,'before.dump'),afterFile=join(scratch,'after.dump');
  await pgTool('pg_dump',source,undefined,createWriteStream(beforeFile));
  // Rehearse the deployed 172-entry production baseline before applying P03.
  const deployed=await owner.connect();
  try{
    await deployed.query('BEGIN');
    await deployed.query(await readFile(new URL(files.at(-6),dir),'utf8'));
    await deployed.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[files.at(-6)]);
    await deployed.query('COMMIT');
  }catch(e){await deployed.query('ROLLBACK');throw e;}finally{deployed.release();}
  assert.equal(await count(owner),172);
  assert.deepEqual(migrationPlan(files,await applied()),files.slice(-5));
  // Exercise the actual migration runner against the isolated database.
  const migrate=()=>run(process.execPath,['--import','tsx',join(candidate,'apps/api/scripts/migrate.ts')],{
    NODE_ENV:'test',VMMS_MIGRATION_TARGET:'non-production',MIGRATION_DATABASE_URL:url(source),
  });
  await Promise.all([migrate(),migrate()]);
  assert.equal(await count(owner),177);
  assert.deepEqual(migrationPlan(files,await applied()),[]);
  await owner.query('UPDATE public.work_orders SET soh_percent=75 WHERE id=$1',[orders[0]]);
  await scoped(site,async c=>{const projection=await detail(c,orders[0]);assert.equal(projection.sohPercent,75);});
  await createDb(fresh);
  await run(process.execPath,['--import','tsx',join(candidate,'apps/api/scripts/migrate.ts')],{
    NODE_ENV:'test',VMMS_MIGRATION_TARGET:'non-production',MIGRATION_DATABASE_URL:url(fresh),
  });
  const freshOwner=connect(fresh);
  try{
    assert.equal(await count(freshOwner),177);
    const freshLedger=(await freshOwner.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
    assert.deepEqual(freshLedger,files);
    const freshSchema=(await freshOwner.query("SELECT has_column_privilege('vmms_runtime','public.vehicles','registration','UPDATE') AS correction, to_regprocedure('public.lock_membership(uuid,uuid)') IS NOT NULL AS membership")).rows[0];
    assert.ok(freshSchema.correction&&freshSchema.membership);
  }finally{await freshOwner.end();}

  await run(process.execPath,['--import','tsx',join(candidate,'apps/api/scripts/migrate.ts')],{
    NODE_ENV:'test',VMMS_MIGRATION_TARGET:'non-production',MIGRATION_DATABASE_URL:url(source),
  });
  const column=(await owner.query("SELECT data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='work_orders' AND column_name='soh_percent'")).rows[0];
  assert.deepEqual(column,{data_type:'integer',is_nullable:'YES'});
  const privileges=(await runtime.query(`SELECT current_user='vmms_cf_runtime' AS role,
    NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS restricted,
    has_column_privilege(current_user,'public.vehicles','registration','UPDATE') AS can_correct,
    NOT has_column_privilege(current_user,'public.vehicles','vin','UPDATE') AS no_vin,
    NOT has_column_privilege(current_user,'public.vehicles','customer_id','UPDATE') AS no_owner,
    NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,
    has_function_privilege(current_user,'public.lock_membership(uuid,uuid)','EXECUTE') AS membership,
    has_function_privilege(current_user,'public.lock_vehicle_operation_grant(text)','EXECUTE') AS billing,
    has_function_privilege(current_user,'public.lock_vehicle_g5_grant()','EXECUTE') AS g5,
    has_function_privilege(current_user,'public.lock_vehicle_payroll_grant(text)','EXECUTE') AS payroll,
    has_function_privilege(current_user,'public.lock_vehicle_payroll_approve_grant()','EXECUTE') AS approval,
    NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_read_only
    FROM pg_roles WHERE rolname=current_user`)).rows[0];
  assert.ok(Object.values(privileges).every(v=>v===true),JSON.stringify(privileges));
  for(const sql of ["UPDATE public.vehicles SET vin=vin WHERE false","UPDATE public.vehicles SET customer_id=customer_id WHERE false","DELETE FROM public.schema_migrations WHERE false"])
    await assert.rejects(()=>runtime.query(sql),e=>e.code==='42501');
  const rls=(await owner.query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN ('public.work_orders'::regclass,'public.service_requests'::regclass,'public.staff_role_placements'::regclass,'public.vehicle_services_booking_links'::regclass)")).rows;
  assert.equal(rls.length,4);assert.ok(rls.every(r=>r.relrowsecurity&&r.relforcerowsecurity));
  const structures=(await owner.query(`SELECT
    (SELECT indisvalid AND indisready FROM pg_index WHERE indexrelid='public.work_order_site_created'::regclass) AS work_index,
    (SELECT indisvalid AND indisready FROM pg_index WHERE indexrelid='public.vehicle_services_booking_revision'::regclass) AS booking_index,
    EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='memberships_epoch_on_reactivation' AND tgenabled='O') AS membership_trigger,
    EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='work_order_read_events_immutable' AND tgenabled='O') AS payroll_trigger`)).rows[0];
  assert.ok(Object.values(structures).every(v=>v===true),JSON.stringify(structures));
  // The lock functions must execute as the actual restricted role and deny absent context.
  const denied=(await runtime.query("SELECT public.lock_membership($1,$2) AS membership,public.lock_vehicle_payroll_grant('payroll.period.read') AS payroll",[randomUUID(),randomUUID()])).rows[0];
  assert.ok(!denied.membership&&!denied.payroll);
  // A post-upgrade write shows why rollback requires a write freeze or reconciliation.
  await owner.query("UPDATE public.vehicles SET registration='P02-002' WHERE id=$1",[vehicle]);
  await pgTool('pg_dump',source,undefined,createWriteStream(afterFile));
  for(const [name,file,expected] of [[pre,beforeFile,171],[post,afterFile,177]]){
    await createDb(name);await pgTool('pg_restore',name,createReadStream(file));
    const restored=connect(name);
    try{
      assert.equal(await count(restored),expected);
      const restoredRuntime=proofPool(url(name,'vmms_cf_runtime','synthetic-p02-only'));
      try{
        const ledger=(await restoredRuntime.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
        assert.equal(ledger.length,expected);
        // The deployed 171-only gate accepts the pre-upgrade restore and rejects 176.
        assert.equal(JSON.stringify(ledger)===JSON.stringify(files.slice(0,-6)),expected===171);
        assert.equal(JSON.stringify(ledger)===JSON.stringify(files),expected===177);
      }finally{await restoredRuntime.end();}
      const row=(await restored.query('SELECT vin,registration FROM public.vehicles WHERE id=$1',[vehicle])).rows[0];
      assert.deepEqual(row,{vin:'WVWZZZ1JZXW000002',registration:expected===177?'P02-002':'P02-001'});
      const has=(await restored.query("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='work_orders' AND column_name='soh_percent') AS present")).rows[0].present;
      assert.equal(has,expected===177);
      const acl=(await restored.query("SELECT has_column_privilege('vmms_cf_runtime','public.vehicles','registration','UPDATE') AS can_correct")).rows[0].can_correct;
      assert.equal(acl,expected===177);
    }finally{await restored.end();}
  }
  // A same-count substitution and a missing middle entry are rejected by the planner.
  const ledger=await applied();
  assert.throws(()=>migrationPlan(files,[...ledger.slice(0,-1),'999_unknown.sql']));
  assert.throws(()=>migrationPlan(files,ledger.filter(n=>n!==files[20])));
  await owner.query("UPDATE schema_migrations SET name='999_synthetic_unknown.sql' WHERE name=$1",[files[20]]);
  try{await assert.rejects(migrate,/unknown migration/);}
  finally{await owner.query("UPDATE schema_migrations SET name=$1 WHERE name='999_synthetic_unknown.sql'",[files[20]]);}
  assert.equal(await count(owner),177);
  // Rehearse a rollback into the canonical database name on this disposable cluster.
  // The post-upgrade write is absent after restoring the earlier snapshot.
  await runtime.end();runtime=undefined;await owner.end();owner=undefined;
  assert.ok(dbs.includes(source));
  await admin.query('DROP DATABASE "'+source+'" WITH (FORCE)');
  await admin.query('CREATE DATABASE "'+source+'"');
  await pgTool('pg_restore',source,createReadStream(beforeFile));
  const rollbackRuntime=proofPool(url(source,'vmms_cf_runtime','synthetic-p02-only'));
  try{
    const identity=(await rollbackRuntime.query('SELECT current_user AS role,current_database() AS db')).rows[0];
    assert.deepEqual(identity,{role:'vmms_cf_runtime',db:source});
    const rollbackLedger=(await rollbackRuntime.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
    assert.deepEqual(rollbackLedger,files.slice(0,-6));
    const restored=(await admin.query('SELECT 1')).rowCount;assert.equal(restored,1);
  }finally{await rollbackRuntime.end();}
  const rollbackOwner=connect(source);
  try{
    assert.equal((await rollbackOwner.query('SELECT registration FROM public.vehicles WHERE id=$1',[vehicle])).rows[0].registration,'P02-001');
  }finally{await rollbackOwner.end();}
  console.log(JSON.stringify({postgres:17,baseline:171,upgraded:177,baselineGrants:grants.length,restrictedRoleChecks:Object.keys(privileges).length,forcedRlsTables:rls.length,structureChecks:Object.keys(structures).length,concurrentMigrators:2,freshInstall:177,scopedReadsAndLocks:true,restoreBefore:171,restoreAfter:177,canonicalRollback:171,postUpgradeWriteRequiresReconciliation:true,syntheticRecordPreserved:true,productionTouched:false}));
}finally{
  await runtime?.end();await owner?.end();
  for(const name of dbs.reverse())await admin.query('DROP DATABASE "'+name+'" WITH (FORCE)').catch(e=>console.error('Cleanup database failed:',name,e.code));
  for(const role of roles.reverse())await admin.query('DROP ROLE '+role).catch(e=>console.error('Cleanup role failed:',role,e.code));
  await admin.end();await rm(scratch,{recursive:true,force:true});
}
