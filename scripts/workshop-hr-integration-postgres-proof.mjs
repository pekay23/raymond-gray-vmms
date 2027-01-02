// Disposable loopback PostgreSQL only. Never reads configured database URLs.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const bin=name=>process.env.VMMS_PG_BIN?join(process.env.VMMS_PG_BIN,name):name;
const listener=createServer();
await new Promise((ok,bad)=>listener.once('error',bad).listen(0,'127.0.0.1',ok));
const port=listener.address().port;
await new Promise((ok,bad)=>listener.close(e=>e?bad(e):ok()));
const dir=await mkdtemp(join(tmpdir(),'vmms-workshop-hr-'));
let started=false;
try{
 execFileSync(bin('initdb'),['-D',dir,'-A','trust','-U','postgres'],{stdio:'ignore'});
 execFileSync(bin('pg_ctl'),['-D',dir,'-l',join(dir,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{stdio:'ignore'});
 started=true;
 const owner='postgresql://postgres@127.0.0.1:'+port;
 const runtime='postgresql://vmms_runtime@127.0.0.1:'+port;
 const admin=new pg.Client({connectionString:owner+'/postgres'});
 await admin.connect();
 try{
  await admin.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
  await admin.query('CREATE DATABASE synthetic');
 }finally{await admin.end();}
 const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',
  MIGRATION_DATABASE_URL:owner+'/postgres',DATABASE_URL:runtime+'/postgres',
  CATCHMENT_TEST_OWNER_URL:owner+'/synthetic',CATCHMENT_TEST_RUNTIME_URL:runtime+'/synthetic'};
 const ledger=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/workshop-hr-integration-ledger-proof.ts'],
  {env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',VMMS_SYNTHETIC_LEDGER_OWNER_URL:owner+'/synthetic'},stdio:'inherit',timeout:180000});
 if(ledger.error)throw ledger.error;
 if(ledger.status!==0)throw Error('Synthetic ledger proof failed');
 const cases=[
  {file:'enquiries.test.ts',pattern:undefined,extra:{}},
  {file:'foundation.test.ts',pattern:'intake observations|G1 evidence guidance|approved employment end|owner invitations are identity-bound',extra:{VMMS_TEST_OFFBOARDING_RESTRICTED:'yes'}},
  {file:'vehicle-billing-postgres.test.ts',pattern:'approved source through checked invoice',extra:{VMMS_TEST_G5_CF_RESTRICTED:'yes'}},
  {file:'service-catchment-postgres.test.ts',pattern:undefined,extra:{}},
 ];
 for(const c of cases){
  const args=['--import','tsx','--test',...(c.pattern?['--test-name-pattern='+c.pattern]:[]),'apps/api/test/'+c.file];
  const result=spawnSync(process.execPath,args,{cwd:resolve('.'),env:{...env,...c.extra},stdio:'inherit',timeout:180000});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('Synthetic integration test failed: '+c.file);
 }
}finally{
 if(started)execFileSync(bin('pg_ctl'),['-D',dir,'-m','fast','-w','stop'],{stdio:'ignore'});
 await rm(dir,{recursive:true,force:true});
}
