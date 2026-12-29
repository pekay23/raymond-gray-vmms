// Run only in the explicitly tagged post-398 production release workflow.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {stripVTControlCharacters} from 'node:util';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(process.env.GITHUB_SHA??'',/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-release-hv-399-'+process.env.GITHUB_SHA);
const configs={api:['--config','apps/api/wrangler.production.jsonc'],strict:['--config','apps/api/wrangler.hv-candidate.jsonc'],bridge:['--config','/tmp/vmms-hv-bridge/apps/api/wrangler.production.jsonc'],web:['--config','apps/web/wrangler.production.jsonc','--env=']};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function wrangler(args){
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,
  env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error('Wrangler operation failed');
 return stripVTControlCharacters(r.stdout);
}
function active(kind){
 const d=JSON.parse(wrangler(['deployments','list',...configs[kind],'--json'])).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
}
function bindings(kind,id){
 assert.match(id,uuid);
 const b=new Map(JSON.parse(wrangler(['versions','view',id,...configs[kind],'--json'])).resources.bindings.map(x=>[x.name,x]));
 if(kind!=='web'){
  for(const n of ['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(n)?.type,'secret_text');
  assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
 }else{
  assert.equal(b.get('VMMS_EDGE_TOKEN')?.type,'secret_text');
  assert.equal(b.get('VMMS_API')?.service,'raymond-gray-vmms-api');assert.ok(b.has('ASSETS'));
 }
}
const output=(key,value)=>{assert.match(value,uuid);appendFileSync(process.env.GITHUB_OUTPUT,key+'='+value+'\n');};
function activate(kind,id){assert.match(id,uuid);wrangler(['versions','deploy',id+'@100%',...configs[kind],'--yes','--message','VMMS HV 399 '+process.env.GITHUB_SHA]);assert.equal(active(kind),id);}
async function smoke(){
 try{
  async function get(path,status){
   const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(r.status===403&&r.headers.get('cf-mitigated')==='challenge'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
    await r.body?.cancel();const e=Error('Hosted challenge');e.hostedChallenge=true;throw e;
   }
   assert.equal(r.status,status,'Unexpected public status');return r;
  }
  assert.equal((await (await get('/api/v1/health',200)).json()).status,'ready');
  assert.equal((await (await get('/api/v1/session',200)).json()).authenticated,false);
  const start=await get('/api/v1/auth/oidc/start',302);
  assert.equal(new URL(start.headers.get('location')).origin,'https://auth.raymond-gray.org');
  assert.equal((await fetch('https://api.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(15000)})).status,403);
 }catch(e){if(e.hostedChallenge){console.log('Hosted smoke challenged. Independent local public verification required.');return;}throw e;}
}
const oldExpected=process.env.VMMS_EXPECTED_API_VERSION;
const oldWebExpected=process.env.VMMS_EXPECTED_WEB_VERSION;
assert.match(oldExpected??'',uuid);assert.match(oldWebExpected??'',uuid);
const {OLD_API,OLD_WEB,BRIDGE,API,WEB}=process.env;
try{
 const [action]=process.argv.slice(2);
 if(action==='preflight'){
  assert.equal(active('api'),oldExpected);assert.equal(active('web'),oldWebExpected);
  bindings('api',oldExpected);bindings('web',oldWebExpected);await smoke();
  output('api',oldExpected);output('web',oldWebExpected);
 }else if(action==='upload'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);
  for(const kind of ['bridge','strict','web']){
   const raw=wrangler(['versions','upload',...configs[kind],'--tag',process.env.GITHUB_SHA.slice(0,12),'--message','VMMS HV 399 '+process.env.GITHUB_SHA]);
   const id=raw.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
   assert.ok(id,'Version ID missing');bindings(kind,id);output(kind==='strict'?'api':kind,id);
  }
 }else if(action==='bridge'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);bindings('bridge',BRIDGE);
  try{activate('bridge',BRIDGE);await smoke();}catch(e){if(active('api')===BRIDGE){activate('api',OLD_API);await smoke();}throw e;}
 }else if(action==='assert-bridge'){
  assert.equal(active('api'),BRIDGE);assert.equal(active('web'),OLD_WEB);await smoke();
 }else if(action==='api'){
  assert.equal(active('api'),BRIDGE);assert.equal(active('web'),OLD_WEB);bindings('strict',API);
  try{activate('strict',API);await smoke();}catch(e){if(active('api')===API){activate('bridge',BRIDGE);await smoke();}throw e;}
 }else if(action==='web'){
  assert.equal(active('api'),API);assert.equal(active('web'),OLD_WEB);bindings('web',WEB);
  try{activate('web',WEB);await smoke();}catch(e){
   if(active('web')===WEB)activate('web',OLD_WEB);
   if(active('api')===API)activate('bridge',BRIDGE);
   await smoke();throw e;
  }
 }else throw Error('Unknown release operation');
 console.log('HV release step verified:',action);
}catch(error){console.error('HV release stopped:',error.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
