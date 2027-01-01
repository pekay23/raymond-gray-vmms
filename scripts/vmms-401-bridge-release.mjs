// Activate a 400/401-compatible API only. Never activate catchment or modify web.
import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {stripVTControlCharacters} from 'node:util';
const sha=process.env.GITHUB_SHA??'';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(sha,/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-migration-401-'+sha);
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),sha);
assert.equal(git('rev-parse','origin/main'),sha);
const oldApi='b180708b-d332-4306-b93f-03567f13e181',oldWeb='4067e129-9381-41a0-a314-7467544f7098';
const config=['--config','apps/api/wrangler.production.jsonc'],webConfig=['--config','apps/web/wrangler.production.jsonc','--env='];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function wrangler(args){
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,
  env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}});
 if(r.status!==0)throw Error('Cloudflare operation failed');
 return stripVTControlCharacters(r.stdout);
}
function active(web=false){
 const list=JSON.parse(wrangler(['deployments','list',...(web?webConfig:config),'--json']));
 const d=list.sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
}
function bindings(id){
 assert.match(id??'',uuid);
 const b=new Map(JSON.parse(wrangler(['versions','view',id,...config,'--json'])).resources.bindings.map(x=>[x.name,x]));
 for(const n of ['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(n)?.type,'secret_text');
 assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
 assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
}
async function smoke(){
 async function get(path,status){
  const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
  console.log('Public smoke',path,r.status);
  if(r.status===403&&r.headers.get('cf-mitigated')==='challenge'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
   await r.body?.cancel();const e=Error('Hosted challenge requires independent verification');e.hostedChallenge=true;throw e;
  }
  assert.equal(r.status,status,'Public smoke '+path);return r;
 }
 assert.equal((await (await get('/api/v1/health',200)).json()).status,'ready');
 assert.equal((await (await get('/api/v1/session',200)).json()).authenticated,false);
 assert.equal(new URL((await get('/api/v1/auth/oidc/start',302)).headers.get('location')).origin,'https://auth.raymond-gray.org');
 assert.equal((await fetch('https://api.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(15000)})).status,403);
}
async function guardedSmoke(){
 try{await smoke();}catch(e){
  if(!e.hostedChallenge)throw e;
  console.log('Public smoke challenged. Independently verify health, session and sign-in before migration approval.');
 }
}
const action=process.argv[2],bridge=process.env.BRIDGE;
let stage='initial';
try{
 if(action==='preflight'){
  stage='active API';assert.equal(active(),oldApi);stage='active web';assert.equal(active(true),oldWeb);stage='API bindings';bindings(oldApi);stage='public smoke';await guardedSmoke();
 }else if(action==='upload'){
  stage='upload versions';assert.equal(active(),oldApi);assert.equal(active(true),oldWeb);
  const out=wrangler(['versions','upload',...config,'--tag',sha.slice(0,12),'--message','VMMS 401 compatible bridge '+sha]);
  const id=out.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];assert.match(id??'',uuid);
  bindings(id);appendFileSync(process.env.GITHUB_OUTPUT,'bridge='+id+'\n');
 }else if(action==='activate'){
  stage='activate bridge';assert.equal(active(),oldApi);assert.equal(active(true),oldWeb);bindings(bridge);
  wrangler(['versions','deploy',bridge+'@100%',...config,'--yes','--message','VMMS 401 compatible bridge '+sha]);
  assert.equal(active(),bridge);
  try{stage='bridge public smoke';await guardedSmoke();}catch(e){
   // Migration has not run in this step.
   wrangler(['versions','deploy',oldApi+'@100%',...config,'--yes','--message','Restore pre-migration API']);
   assert.equal(active(),oldApi);throw e;
  }
 }else if(action==='assert-bridge'){
  assert.match(bridge??'',uuid);assert.equal(active(),bridge);assert.equal(active(true),oldWeb);bindings(bridge);stage='bridge assertion smoke';await guardedSmoke();
 }else throw Error('Unknown action');
 console.log('401 bridge verified',action);
}catch{console.error('401 bridge stopped at',action,'stage:',stage,'Inspect deployment metadata before recovery.');process.exitCode=1;}
