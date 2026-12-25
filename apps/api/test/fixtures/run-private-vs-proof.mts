// LOCAL VERIFICATION ONLY. Requires the disposable direct fixture already used by CI.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
assert.equal(process.env.VMMS_PRIVATE_VS_PROOF_RUN,'1','Explicit disposable proof opt-in required.');
const rootUrl=new URL(process.env.VMMS_FIXTURE_OWNER_URL!);
assert.equal(rootUrl.protocol,'postgresql:');assert.equal(rootUrl.hostname,'127.0.0.1');assert.equal(rootUrl.username,'fixture_owner');assert.ok(Number(rootUrl.port)>10000);
assert.match(rootUrl.pathname,/^\/vmms_direct_fixture_[a-f0-9]{12}$/);
const owner=new pg.Pool({connectionString:rootUrl.toString()});
const db='vmms_vs_fixture_'+randomBytes(6).toString('hex');
const syntheticPassword=randomBytes(24).toString('hex');
const owned=new URL(rootUrl);owned.pathname='/'+db;
const rt=new URL(owned);rt.username='vmms_cf_runtime';rt.password=syntheticPassword;
const scratch=await mkdtemp(resolve(tmpdir(),'vmms-private-vs-bundle-'));
let createdRole=false,createdDb=false;
const appRoot=fileURLToPath(new URL('../../',import.meta.url));
const fixtureDir=fileURLToPath(new URL('./',import.meta.url));
const env=Object.fromEntries(['PATH','HOME','TMPDIR','TEMP','TMP','LANG','LC_ALL','SYSTEMROOT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])) as NodeJS.ProcessEnv;
Object.assign(env,{NODE_ENV:'test',CI:'true',WRANGLER_SEND_METRICS:'false',TSX_DISABLE_CACHE:'1'});
function clean(value:string){for(const secret of [rootUrl.password,syntheticPassword,rootUrl.toString(),owned.toString(),rt.toString()])value=value.split(secret).join('[redacted]');return value.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi,'[database redacted]');}
try{
 const initial=await owner.query("SELECT current_user='fixture_owner' AS owner,current_database()=$1 AS db, EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime' AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) AS role, NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') AS unused",[rootUrl.pathname.slice(1)]);
 assert.ok(Object.values(initial.rows[0]).every(v=>v===true),'Must be isolated direct-fixture PostgreSQL; no existing cf role.');
 await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD '"+syntheticPassword+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");createdRole=true;
 await owner.query('CREATE DATABASE '+db);createdDb=true;
 const config=resolve(fixtureDir,'wrangler.private-vs-proof.json');
 const bundle=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--config',config,'--outdir',scratch],{cwd:appRoot,env,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
 if(bundle.status!==0)throw new Error(clean((bundle.stdout??'')+'\n'+(bundle.stderr??'')).slice(-3000));
 console.log('Disabled synthetic named-entrypoint bundle dry-run passed (no deployment).');
 const result=spawnSync(process.execPath,['--import','tsx',resolve(fixtureDir,'private-vs-proof.mts')],{cwd:appRoot,env:{...env,VMMS_FIXTURE_OWNER_URL:owned.toString(),VMMS_CF_FIXTURE_RUNTIME_URL:rt.toString(),VMMS_LOCAL_VS_BUNDLE:resolve(scratch,'private-vs-worker.js')},encoding:'utf8',timeout:180000,maxBuffer:20*1024*1024});
 const output=clean((result.stdout??'')+'\n'+(result.stderr??''));
 assert.ok(!output.toLowerCase().includes('vmms-email-leak-probe'),'Private email appeared in local Workerd output; suppressed.');
 if(result.status!==0)throw new Error(output.slice(-4500));
 for(const line of output.split('\n').filter(line=>line.startsWith('Actual restricted ')||line.startsWith('Actual named Workerd ')||line.startsWith('Optional email:'))) console.log(line);
 assert.ok(output.includes('Actual named Workerd service-binding entrypoint + restricted PG18'));
}finally{
 // Only this random local child DB, role and scratch created here.
 try{if(createdDb)await owner.query('DROP DATABASE '+db);}
 finally{try{if(createdRole)await owner.query('DROP ROLE vmms_cf_runtime');}finally{await owner.end();await rm(scratch,{recursive:true,force:true});}}
}
