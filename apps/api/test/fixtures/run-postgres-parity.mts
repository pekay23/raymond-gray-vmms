// Verification ONLY: exact isolated PostgreSQL service container, no live database.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
assert.equal(process.env.VMMS_PG_PARITY_RUN,'1');
const major=Number(process.env.VMMS_PG_PARITY_EXPECTED_MAJOR);
assert.ok(major===17||major===18);
if(process.env.GITHUB_ACTIONS==='true')assert.equal(major,17);
const owner=new URL(process.env.VMMS_PG_PARITY_OWNER_URL!);
assert.equal(owner.protocol,'postgresql:');assert.equal(owner.hostname,'127.0.0.1');assert.equal(owner.pathname,'/raymond_gray_vmms');assert.equal(owner.username,'fixture_owner');assert.ok(Number(owner.port)>10000);
assert.match(owner.password,/^(ci_pg17_fixture_owner_only|[a-f0-9]{48})$/);
const container=process.env.VMMS_FIXTURE_CONTAINER!;assert.match(container,/^[a-f0-9]{64}$/);
const context=process.env.VMMS_PG_PARITY_DOCKER_CONTEXT??'';assert.ok(context===''||context==='orbstack');
const dockerPrefix=context?['--context',context]:[];
const environment=Object.fromEntries(['PATH','HOME','TMPDIR','TEMP','TMP','LANG','LC_ALL','SYSTEMROOT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])) as NodeJS.ProcessEnv;
Object.assign(environment,{NODE_ENV:'test',CI:'true',WRANGLER_SEND_METRICS:'false',TSX_DISABLE_CACHE:'1'});
function docker(args:string[],input?:Buffer){
 const r=spawnSync('docker',[...dockerPrefix,...args],{env:environment,input,timeout:120000,maxBuffer:16*1024*1024,encoding:'utf8'});
 assert.equal(r.status,0,'Disposable fixture container command failed: '+args[0]);
 return r.stdout.trim();
}
assert.equal(docker(['inspect','--format','{{.Config.Image}}',container]),'postgres:'+major+'-alpine');
assert.equal(docker(['port',container,'5432/tcp']),'127.0.0.1:'+owner.port);
const mounts=JSON.parse(docker(['inspect','--format','{{json .Mounts}}',container]));assert.ok(Array.isArray(mounts)&&mounts.every((x:any)=>x.Type==='volume'),'No host data mounts.');
assert.equal(docker(['exec',container,'psql','-U','fixture_owner','-d','raymond_gray_vmms','-tA','-c',"SELECT current_database()||':'||current_user||':'||(SELECT count(*) FROM information_schema.tables WHERE table_schema='public')"]),'raymond_gray_vmms:fixture_owner:0');
const check=new pg.Pool({connectionString:owner.toString()});
try{
 const row=(await check.query("SELECT current_database()='raymond_gray_vmms' AS db,current_user='fixture_owner' AS owner,(SELECT count(*) FROM information_schema.tables WHERE table_schema='public')=0 AS empty,NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('vmms_runtime','vmms_cf_runtime')) AS fresh, current_setting('server_version_num')::integer/10000=$1 AS major",[major])).rows[0];
 assert.ok(Object.values(row).every(v=>v===true),'Fresh isolated owner/service identity required.');
}finally{await check.end();}
const runtime=new URL(owner);runtime.username='vmms_cf_runtime';runtime.password=randomBytes(24).toString('hex');
const scratch=await mkdtemp(resolve(tmpdir(),'vmms-pg-parity-'));
const appRoot=fileURLToPath(new URL('../../',import.meta.url));const fixtures=fileURLToPath(new URL('./',import.meta.url));
const childEnv={...environment,VMMS_PG_PARITY_RUN:'1',VMMS_PG_PARITY_EXPECTED_MAJOR:String(major),VMMS_PG_PARITY_SCRATCH:scratch,VMMS_PG_PARITY_DOCKER_CONTEXT:context,VMMS_FIXTURE_CONTAINER:container,VMMS_FIXTURE_OWNER_URL:owner.toString(),VMMS_CF_FIXTURE_RUNTIME_URL:runtime.toString(),MIGRATION_DATABASE_URL:owner.toString(),DATABASE_URL:runtime.toString()};
const created:string[]=[];
function run(label:string,args:string[]){
 const r=spawnSync(process.execPath,args,{cwd:appRoot,env:childEnv,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
 let out=(r.stdout??'')+'\n'+(r.stderr??'');
 assert.ok(!out.toLowerCase().includes('synthetic-pg-parity-probe'),'Synthetic private email appeared in verification output (suppressed).');
 for(const value of [owner.password,runtime.password,owner.toString(),runtime.toString()])out=out.split(value).join('[redacted]');
 out=out.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi,'[database redacted]');
 if(r.status!==0)throw Error(label+' failed: '+out.slice(-4500));
 console.log(label+' PASS');
 console.log(out.trim());
}
try{
 run('Exact baseline upgrade',['--import','tsx',join(fixtures,'pg-parity-upgrade.mts')]);
 // Only the positively identified dedicated synthetic service container, with no host mounts.
 docker(['exec',container,'psql','-U','fixture_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c','DROP DATABASE raymond_gray_vmms']);
 docker(['exec',container,'psql','-U','fixture_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE DATABASE raymond_gray_vmms OWNER fixture_owner']);
 const backup=await readFile(join(scratch,'baseline.synthetic.dump'));assert.ok(backup.length>1000);
 docker(['exec','-i',container,'pg_restore','--exit-on-error','-U','fixture_owner','-d','raymond_gray_vmms'],backup);
 run('Rollback baseline restore',['--import','tsx',join(fixtures,'pg-parity-restore.mts')]);
 // Run existing approved workflow tests unchanged except disposable exact cf-role ACL setup.
 const tests=['vehicle-billing-postgres.test.ts','vehicle-payroll-postgres.test.ts','greenfield-csv-postgres.test.ts'];
 for(const name of tests){
  const source=await readFile(join(appRoot,'test',name),'utf8');
  const anchor=name.startsWith('vehicle-billing')?"  await admin.query(await readFile(new URL(file,directory),'utf8'));":"  for(const f of (await readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await admin.query(await readFile(new URL(f,dir),'utf8'));";
  assert.equal(source.split(anchor).length,2);
  const runtimeVar=name.startsWith('vehicle-billing')?'runtime':'db';
  const file=join(appRoot,'test','pg-parity-'+randomBytes(6).toString('hex')+'-'+name);
  await writeFile(file,"import {prepareRestrictedCfFixture} from './fixtures/cf-role-fixture.mjs';\n"+source.replace(anchor,anchor+'\n  await prepareRestrictedCfFixture(admin,'+runtimeVar+');'),{flag:'wx'});
  created.push(file);
  run('Restricted '+name,['--import','tsx','--test',file]);
 }
 console.log('PostgreSQL '+major+' parity proof passed: upgrade, rollback, ordinary billing/HR/ledger/payroll/CSV restricted role and denial checks.');
}finally{
 for(const file of created)await unlink(file);
 await rm(scratch,{recursive:true,force:true});
}
