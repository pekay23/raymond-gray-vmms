import {proveReusableLifecycle} from './staff-ui-reusable-lifecycle-proof.js';
import {proveStaffUiDatabase} from './staff-ui-proof-postgres.js';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {readFile,readdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {catchmentStageFixture as f,receiveSyntheticCatchment,type CatchmentStageEnv} from '../apps/api/src/cloudflare-catchment-stage.js';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.js';
import {migrationChecksums} from '../apps/api/src/migration-checksums.js';
import {assertMigrationChecksum} from '../apps/api/src/migration-plan.js';
import {changeSyntheticCatchmentFixture} from './catchment-stage-fixture.js';

const port=Number(process.env.VMMS_STAGE_PROOF_PORT);
assert.ok(Number.isInteger(port)&&port>1024);
const require=createRequire(resolve('apps/api/package.json'));
const pg=require('pg');
const base='postgresql://vmms_staging_owner@127.0.0.1:'+port;
const admin=new pg.Pool({connectionString:base+'/postgres'});
await admin.query('CREATE ROLE vmms_runtime NOLOGIN');
await admin.query('CREATE DATABASE raymond_gray_vmms_employee_stage');
await admin.end();
const owner=new pg.Pool({connectionString:base+'/raymond_gray_vmms_employee_stage'});
try{
 await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
 assert.deepEqual(files,[...localMigrationLedger]);
 for(const file of files.filter(n=>n<='402_scoped_staff_realm_revocation.sql')){
  const sql=await readFile(new URL(file,dir),'utf8');assertMigrationChecksum(file,sql,migrationChecksums);
  const c=await owner.connect();
  try{await c.query('BEGIN');await c.query(sql);await c.query('INSERT INTO schema_migrations(name,sha256) VALUES($1,$2)',[file,migrationChecksums[file]]);await c.query('COMMIT');}
  catch(error){await c.query('ROLLBACK');throw new Error('Migration '+file,{cause:error});}finally{c.release();}
 }
 await owner.query('CREATE ROLE vmms_employee_stage_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
 await owner.query('GRANT vmms_staff_account_worker TO vmms_employee_stage_worker');
 await owner.query('GRANT SELECT ON schema_migrations TO vmms_employee_stage_worker');
 const privateDir=await mkdtemp(join(tmpdir(),'vmms-stage-proof-url-'));
 try{
  const urlFile=join(privateDir,'owner-url');
  await writeFile(urlFile,base+'/raymond_gray_vmms_employee_stage',{mode:0o600});
  const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',
   VMMS_CATCHMENT_STAGE_MIGRATION:'approved-synthetic-only',VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE:urlFile};
  execFileSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/catchment-stage-migrate.mjs'],{env:{...env,VMMS_CATCHMENT_STAGE_ROLLBACK_PROOF:'yes'},stdio:'pipe'});
  assert.equal((await owner.query("SELECT to_regclass('public.catchment_stage_call_budget') AS t")).rows[0].t,null);
  assert.equal((await owner.query("SELECT to_regclass('public.service_catchment_cases') AS t")).rows[0].t,null);
  execFileSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/catchment-stage-migrate.mjs'],{env,stdio:'pipe'});
 }finally{await rm(privateDir,{recursive:true,force:true});}
 await changeSyntheticCatchmentFixture(owner,'seed');
 let worker: {fetch(request:Request):Promise<Response>} | undefined;
 let mf: {dispose():Promise<void>} | undefined;
 if(process.env.VMMS_STAGE_PROOF_BUNDLE){
  const apiRequire=createRequire(resolve('apps/api/package.json'));
  const wranglerRequire=createRequire(apiRequire.resolve('wrangler/package.json'));
  const {Miniflare}=wranglerRequire('miniflare');
  const bundle=await readFile(process.env.VMMS_STAGE_PROOF_BUNDLE,'utf8');
  const txt=(value:string)=>({type:'text',value});
  const connectionString=base.replace('vmms_staging_owner','vmms_employee_stage_worker:synthetic')+'/raymond_gray_vmms_employee_stage';
  mf=new Miniflare({host:'127.0.0.1',port:0,workers:[{config:{name:'synthetic-stage',compatibilityDate:'2026-12-23',
   compatibilityFlags:['nodejs_compat','enable_nodejs_http_server_modules'],manifest:{mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents:bundle}}},
   env:{EMPLOYEE_STAGE_DB:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString}},
    VMMS_CATCHMENT_STAGE_ENABLED:txt('synthetic-only'),VMMS_CATCHMENT_STAGE_FROM:txt(new Date(Date.now()-1000).toISOString()),
    VMMS_CATCHMENT_STAGE_UNTIL:txt(new Date(Date.now()+60000).toISOString()),VMMS_CATCHMENT_STAGE_HMAC_SECRET:txt('synthetic-stage-proof-'.repeat(4))}}}]});
  await mf.ready;worker=await mf.getWorker('synthetic-stage');
 }
 const secret='synthetic-stage-proof-'.repeat(4),now=Date.now();
 const env:CatchmentStageEnv={EMPLOYEE_STAGE_DB:{connectionString:base.replace('vmms_staging_owner','vmms_employee_stage_worker')+'/raymond_gray_vmms_employee_stage'},
  VMMS_CATCHMENT_STAGE_ENABLED:'synthetic-only',VMMS_CATCHMENT_STAGE_FROM:new Date(now-1000).toISOString(),
  VMMS_CATCHMENT_STAGE_UNTIL:new Date(now+60000).toISOString(),VMMS_CATCHMENT_STAGE_HMAC_SECRET:secret};
 async function signed(path:string,body:unknown,id=randomUUID(),signedPath=path){
  const bytes=JSON.stringify(body),timestamp=new Date().toISOString(),digest=createHash('sha256').update(bytes).digest('hex');
  const signature=createHmac('sha256',secret).update(['POST',signedPath,timestamp,id,digest].join('\n')).digest('hex');
  const req=new Request(f.origin+path,{method:'POST',headers:{'content-type':'application/json',
   'x-vehicle-services-key-id':f.keyId,'x-vehicle-services-timestamp':timestamp,'x-vehicle-services-delivery-id':id,
   'x-vehicle-services-body-sha256':digest,'x-vehicle-services-signature':signature},body:bytes});
  return worker?worker.fetch(req):receiveSyntheticCatchment(req,env);
 }
 const root='/api/v1/integrations/vehicle-services/v2/';
 const location={address:'Synthetic',point:{lat:0,lng:0},correctedByCustomer:true,
  capture:{source:'manual',capturedAt:new Date().toISOString(),accuracyMetres:null}};
 const body={contractVersion:2,externalRequestId:f.externalRequestId,revision:1,customerSubject:f.customerSubject,
  vehicleReference:f.vehicleReference,service:'recovery',pickup:location,destination:null,condition:'Synthetic',destinationAgreement:false};
 const delivery=randomUUID();
 const first=await signed(root+'requests',body,delivery);
 assert.equal(first.status,200,await first.clone().text());
 const result=await first.json();assert.equal(result.state,'manual-review');
 const replay=await signed(root+'requests',body,delivery);assert.equal(replay.status,200);assert.deepEqual(await replay.json(),result);
 assert.equal((await signed(root+'requests',{...body,condition:'Changed'},delivery)).status,409);
 assert.equal((await signed(root+'requests',body,randomUUID(),root+'tracking')).status,401);
 const tracking={contractVersion:2,externalRequestId:f.externalRequestId,customerSubject:f.customerSubject};
 assert.equal((await signed(root+'tracking',tracking)).status,200);
 assert.equal((await signed(root+'tracking',{...tracking,customerSubject:'other'})).status,404);
 assert.equal((await signed(root+'zone',{contractVersion:2})).status,409);
 await changeSyntheticCatchmentFixture(owner,'retire');
 assert.equal((await signed(root+'requests',body,delivery)).status,403);
 // Exhaust the durable budget with authenticated denied requests, then fail closed.
 const used=Number((await owner.query('SELECT used FROM catchment_stage_call_budget')).rows[0].used);
 for(let i=used;i<20;i++)assert.equal((await signed(root+'tracking',tracking)).status,403);
 assert.equal((await signed(root+'tracking',tracking)).status,429);
 assert.equal(Number((await owner.query('SELECT used FROM catchment_stage_call_budget')).rows[0].used),20);
 await owner.query("UPDATE schema_migrations SET sha256=repeat('0',64) WHERE name='404_staff_role_access_reauthentication.sql'");
 assert.equal((await signed(root+'tracking',tracking)).status,503);
 const acl=(await owner.query(`SELECT
  NOT has_table_privilege('vmms_employee_stage_worker','public.catchment_v2_deliveries','UPDATE,DELETE,TRUNCATE') AS immutable,
  NOT has_column_privilege('vmms_employee_stage_worker','public.staff_users','password_hash','SELECT') AS no_password,
  NOT has_table_privilege('vmms_employee_stage_worker','public.staff_authority_grants','INSERT,UPDATE,DELETE') AS no_grants,
  NOT has_table_privilege('vmms_employee_stage_worker','public.schema_migrations','INSERT,UPDATE,DELETE') AS ledger_readonly`)).rows[0];
 assert.ok(Object.values(acl).every(Boolean));
 await mf?.dispose();
 await owner.query("UPDATE schema_migrations SET sha256=$1 WHERE name='404_staff_role_access_reauthentication.sql'",[migrationChecksums['404_staff_role_access_reauthentication.sql']]);
 if(process.env.VMMS_REUSABLE_LOCAL_PROOF==='yes')await proveReusableLifecycle(owner,base+'/raymond_gray_vmms_employee_stage');
 else await proveStaffUiDatabase(owner,base+'/raymond_gray_vmms_employee_stage');
 console.log('PASS restricted staging PostgreSQL'+(worker?' and Workerd':'')+': full checksummed ledger, exact ACLs, signed requests, replay/conflict, path/subject denial, unapproved zone, revocation');
}finally{await owner.end();}
