function requireIntegratedReleaseReview(){throw new Error('Integrated catchment release requires a separately reviewed 400 to 403 rollout.');}
requireIntegratedReleaseReview();
// Protected production release of the disabled-by-default catchment code.
import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {stripVTControlCharacters} from 'node:util';

const sha=process.env.GITHUB_SHA??'';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(sha,/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-catchment-'+sha);
assert.equal(process.env.VMMS_CATCHMENT_RELEASE_APPROVED_SHA,sha);
assert.equal(process.env.VMMS_CATCHMENT_BACKUP_VERIFIED_SHA,sha);
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),sha);
assert.equal(git('merge-base',sha,'origin/main'),sha);
const configs={
 bridge:['--config','apps/api/wrangler.catchment-bridge.jsonc'],
 api:['--config','apps/api/wrangler.catchment-candidate.jsonc'],
 web:['--config','apps/web/wrangler.production.jsonc','--env='],
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=v=>{assert.match(v??'',uuid);return v;};
const oldApi=id(process.env.VMMS_CATCHMENT_EXPECTED_API_VERSION);
const oldWeb=id(process.env.VMMS_CATCHMENT_EXPECTED_WEB_VERSION);
function wrangler(args){
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,
  env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error('Wrangler operation failed');
 return stripVTControlCharacters(r.stdout);
}
function active(kind){
 const d=JSON.parse(wrangler(['deployments','list',...configs[kind],'--json'])).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return id(d.versions[0].version_id);
}
function bindings(kind,version){
 const b=new Map(JSON.parse(wrangler(['versions','view',id(version),...configs[kind],'--json'])).resources.bindings.map(x=>[x.name,x]));
 assert.equal(b.get('VMMS_EDGE_TOKEN')?.type,'secret_text');
 if(kind==='web'){
  assert.equal(b.get('VMMS_API')?.service,'raymond-gray-vmms-api');assert.ok(b.has('ASSETS'));
 }else{
  for(const name of ['SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(name)?.type,'secret_text');
  assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
  for(const name of ['CATCHMENT_V2_ENABLED','CATCHMENT_V2_CONTRACT_CONFIRMED','CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED'])
   assert.ok(!b.has(name)||b.get(name).text==='false','Catchment must remain disabled in this code release');
 }
 return [...b.values()].filter(x=>['secret_text','service','hyperdrive','r2_bucket'].includes(x.type))
  .map(x=>[x.name,x.type,x.service??null,x.id??null]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function output(key,value){appendFileSync(process.env.GITHUB_OUTPUT,key+'='+id(value)+'\n');}
function deploy(kind,version){
 wrangler(['versions','deploy',id(version)+'@100%',...configs[kind],'--yes','--message','Catchment disabled code '+sha]);
 assert.equal(active(kind),version);
}
async function smoke(){
 async function get(path,status){
  const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
  assert.equal(r.status,status,'Hosted smoke status');return r;
 }
 assert.equal((await (await get('/api/v1/health',200)).json()).status,'ready');
 assert.equal((await (await get('/api/v1/session',200)).json()).authenticated,false);
 assert.equal(new URL((await get('/api/v1/auth/oidc/start',302)).headers.get('location')).origin,'https://auth.raymond-gray.org');
}
const {BRIDGE,API,WEB}=process.env;
const action=process.argv[2];
try{
 if(action==='preflight'){
  assert.equal(active('api'),oldApi);assert.equal(active('web'),oldWeb);
  bindings('api',oldApi);bindings('web',oldWeb);await smoke();
 }else if(action==='upload'){
  assert.equal(active('api'),oldApi);assert.equal(active('web'),oldWeb);
  const expected={bridge:bindings('api',oldApi),api:bindings('api',oldApi),web:bindings('web',oldWeb)};
  for(const kind of ['bridge','api','web']){
   const raw=wrangler(['versions','upload',...configs[kind],'--tag',sha.slice(0,12),'--message','Catchment disabled code '+sha]);
   const version=id(raw.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1]);
   assert.deepEqual(bindings(kind,version),expected[kind]);output(kind,version);
  }
 }else if(action==='bridge'){
  assert.equal(active('api'),oldApi);assert.equal(active('web'),oldWeb);bindings('bridge',BRIDGE);
  try{deploy('bridge',BRIDGE);await smoke();}catch(e){if(active('api')===BRIDGE){deploy('api',oldApi);await smoke();}throw e;}
 }else if(action==='assert-bridge'){
  assert.equal(active('api'),id(BRIDGE));assert.equal(active('web'),oldWeb);await smoke();
 }else if(action==='api'){
  assert.equal(active('api'),id(BRIDGE));assert.equal(active('web'),oldWeb);bindings('api',API);
  try{deploy('api',API);await smoke();}catch(e){if(active('api')===API){deploy('bridge',BRIDGE);await smoke();}throw e;}
 }else if(action==='web'){
  assert.equal(active('api'),id(API));assert.equal(active('web'),oldWeb);bindings('web',WEB);
  try{deploy('web',WEB);await smoke();}catch(e){
   if(active('web')===WEB)deploy('web',oldWeb);
   if(active('api')===API)deploy('bridge',BRIDGE);
   await smoke();throw e;
  }
 }else throw Error('Unknown action');
 console.log('Catchment disabled-code release step verified',action);
}catch{
 console.error('Catchment release stopped at',action,'Inspect active versions before recovery.');
 process.exitCode=1;
}
