import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {readdir} from 'node:fs/promises';
import {createServer} from 'node:net';

// Creates and removes only its own loopback cluster. Never uses configured database URLs.
const bin=name=>process.env.VMMS_PG_BIN?join(process.env.VMMS_PG_BIN,name):name;
const listener=createServer();
await new Promise((ok,bad)=>listener.once('error',bad).listen(0,'127.0.0.1',ok));
const port=listener.address().port;
await new Promise((ok,bad)=>listener.close(e=>e?bad(e):ok()));
const dir=await mkdtemp(join(tmpdir(),'vmms-stage-catchment-'));
const bundleDir=await mkdtemp(join(tmpdir(),'vmms-stage-worker-'));
let bundle;
let started=false;
try{
 if(process.argv.includes('--workerd')){
  execFileSync(resolve('apps/api/node_modules/.bin/wrangler'),['deploy','--dry-run','--config','apps/api/wrangler.employee-stage.jsonc','--outdir',bundleDir],
   {env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'},stdio:'ignore'});
  const files=await readdir(bundleDir);const name=files.find(x=>x.endsWith('.js'));
  if(!name)throw Error('Worker bundle missing.');
  bundle=join(bundleDir,name);
 }
 execFileSync(bin('initdb'),['-D',dir,'-A','trust','-U','vmms_staging_owner'],{stdio:'ignore'});
 execFileSync(bin('pg_ctl'),['-D',dir,'-l',join(dir,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{stdio:'ignore'});
 started=true;
 const result=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/catchment-stage-postgres-fixture.ts'],{
  env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',...(process.argv.includes('--reusable')?{VMMS_REUSABLE_LOCAL_PROOF:'yes'}:{}),VMMS_STAGE_PROOF_PORT:String(port),...(bundle?{VMMS_STAGE_PROOF_BUNDLE:bundle}:{})},
  stdio:'inherit',timeout:180000});
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
}finally{
 if(started)execFileSync(bin('pg_ctl'),['-D',dir,'-m','fast','-w','stop'],{stdio:'ignore'});
 await rm(dir,{recursive:true,force:true});
 await rm(bundleDir,{recursive:true,force:true});
}
