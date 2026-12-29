// Run only in the explicitly tagged post-398 production release workflow.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {stripVTControlCharacters} from 'node:util';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(process.env.GITHUB_SHA??'',/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-release-integrated-'+process.env.GITHUB_SHA);
const configs={api:['--config','apps/api/wrangler.production.jsonc'],web:['--config','apps/web/wrangler.production.jsonc','--env=']};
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
 if(kind==='api'){
  for(const n of ['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(n)?.type,'secret_text');
  assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
 }else{
  assert.equal(b.get('VMMS_EDGE_TOKEN')?.type,'secret_text');
  assert.equal(b.get('VMMS_API')?.service,'raymond-gray-vmms-api');assert.ok(b.has('ASSETS'));
 }
}
const output=(key,value)=>{assert.match(value,uuid);appendFileSync(process.env.GITHUB_OUTPUT,key+'='+value+'\n');};
function activate(kind,id){assert.match(id,uuid);wrangler(['versions','deploy',id+'@100%',...configs[kind],'--yes','--message','VMMS integrated '+process.env.GITHUB_SHA]);assert.equal(active(kind),id);}
async function get(path,status){
 const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(r.status===403&&r.headers.get('cf-mitigated')==='challenge'&&process.env.GITHUB_ACTIONS==='true'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
  await r.body?.cancel();const e=Error('Hosted public verification challenged');e.hostedChallenge=true;throw e;
 }
 assert.equal(r.status,status,'Unexpected public status');return r;
}
async function smoke(){
 try{
 const page=await get('/sites/vmms/intake',200);
 assert.match(page.headers.get('content-type')??'',/text\/html/i);
 assert.equal((await (await get('/api/v1/health',200)).json()).status,'ready');
 assert.equal((await (await get('/api/v1/session',200)).json()).authenticated,false);
 const start=await get('/api/v1/auth/oidc/start',302);
 assert.equal(new URL(start.headers.get('location')).origin,'https://auth.raymond-gray.org');
 const direct=await fetch('https://api.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(15000)});
 assert.equal(direct.status,403);
 }catch(e){if(e.hostedChallenge){console.log('Hosted smoke challenged. Independent local public verification required.');return;}throw e;}
}
const oldExpected=process.env.VMMS_EXPECTED_API_VERSION;
const oldWebExpected=process.env.VMMS_EXPECTED_WEB_VERSION;
assert.match(oldExpected??'',uuid);assert.match(oldWebExpected??'',uuid);
const {OLD_API,OLD_WEB,API,WEB}=process.env;
try{
 const [action]=process.argv.slice(2);
 if(action==='preflight'){
  assert.equal(active('api'),oldExpected);bindings('api',oldExpected);
  const web=active('web');assert.equal(web,oldWebExpected);bindings('web',web);await smoke();output('api',oldExpected);output('web',web);
 }else if(action==='upload'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);
  for(const kind of ['api','web']){
   const raw=wrangler(['versions','upload',...configs[kind],'--tag',process.env.GITHUB_SHA.slice(0,12),'--message','VMMS integrated '+process.env.GITHUB_SHA]);
   const id=raw.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
   assert.ok(id,'Version ID missing');bindings(kind,id);output(kind,id);
  }
 }else if(action==='api'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);bindings('api',API);
  try{activate('api',API);await smoke();}catch(error){if(active('api')===API&&active('web')===OLD_WEB){activate('api',OLD_API);await smoke();}throw error;}
 }else if(action==='assert-api'){
  assert.equal(active('api'),API);assert.equal(active('web'),OLD_WEB);await smoke();
 }else if(action==='web'){
  assert.equal(active('api'),API);assert.equal(active('web'),OLD_WEB);
  try{bindings('web',WEB);activate('web',WEB);await smoke();}catch(error){if(active('web')===WEB&&active('api')===API){activate('web',OLD_WEB);await smoke();}if(active('api')===API&&active('web')===OLD_WEB){activate('api',OLD_API);await smoke();}throw error;}
 }else throw Error('Unknown release operation');
 console.log('Integrated release step verified:',action);
}catch(error){console.error('Integrated release stopped:',error.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
