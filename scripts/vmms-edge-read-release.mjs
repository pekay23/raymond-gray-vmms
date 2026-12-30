import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {stripVTControlCharacters} from 'node:util';
assert.equal(process.env.GITHUB_ACTIONS,'true');
const sha=process.env.GITHUB_SHA;
assert.match(sha??'',/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-edge-read-'+sha);
const config=['--config','apps/api/wrangler.edge-read-bridge.jsonc'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oldApi='266c6212-22da-4392-977d-4f45358c34c1';
const oldWeb='39c68dc8-af73-4d19-af9e-63701ce6bc44';
function wrangler(args){
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}});
 if(r.status!==0)throw Error('Wrangler operation failed');
 return stripVTControlCharacters(r.stdout);
}
function active(web=false){
 const cfg=web?['--config','apps/web/wrangler.production.jsonc','--env=']:config;
 const d=JSON.parse(wrangler(['deployments','list',...cfg,'--json'])).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
}
function bindings(id){
 assert.match(id,uuid);
 const b=new Map(JSON.parse(wrangler(['versions','view',id,...config,'--json'])).resources.bindings.map(x=>[x.name,x]));
 for(const n of ['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(n)?.type,'secret_text');
 assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
 assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
}
async function smoke(){
 async function get(path,status){
  const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(r.status===403&&r.headers.get('cf-mitigated')==='challenge'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
   await r.body?.cancel();const e=Error('Cloudflare challenge');e.challenge=true;throw e;
  }
  assert.equal(r.status,status,'Public status '+path);return r;
 }
 try{
 assert.equal((await (await get('/api/v1/health',200)).json()).status,'ready');
 assert.equal((await (await get('/api/v1/session',200)).json()).authenticated,false);
 assert.equal(new URL((await get('/api/v1/auth/oidc/start',302)).headers.get('location')).origin,'https://auth.raymond-gray.org');
 assert.equal((await fetch('https://api.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(15000)})).status,403);
 }catch(e){if(e.challenge){console.log('Public smoke challenged by Cloudflare; independent local smoke is required before migration approval.');return;}throw e;}
}
const action=process.argv[2],bridge=process.env.BRIDGE;
try{
 if(action==='preflight'){
  assert.equal(active(),oldApi);assert.equal(active(true),oldWeb);bindings(oldApi);await smoke();
 }else if(action==='upload'){
  assert.equal(active(),oldApi);assert.equal(active(true),oldWeb);
  const out=wrangler(['versions','upload',...config,'--tag',sha.slice(0,12),'--message','VMMS edge read '+sha]);
  const id=out.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];assert.match(id??'',uuid);bindings(id);
  appendFileSync(process.env.GITHUB_OUTPUT,'bridge='+id+'\n');
 }else if(action==='activate'){
  assert.equal(active(),oldApi);assert.equal(active(true),oldWeb);bindings(bridge);
  wrangler(['versions','deploy',bridge+'@100%',...config,'--yes','--message','VMMS edge read '+sha]);
  assert.equal(active(),bridge);
  try{await smoke();}catch(e){
   // This step runs before migration only. The old version is safe on 399.
   wrangler(['versions','deploy',oldApi+'@100%',...config,'--yes','--message','Restore pre-migration API']);
   assert.equal(active(),oldApi);throw e;
  }
 }else if(action==='assert-bridge'){
  assert.match(bridge??'',uuid);assert.equal(active(),bridge);assert.equal(active(true),oldWeb);bindings(bridge);await smoke();
 }else throw Error('Unknown operation');
 console.log('Edge release verified:',action);
}catch(e){console.error('Edge release stopped:',e.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
