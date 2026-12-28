// Exact-version release operations. Only the approved tagged workflow supplies
// Cloudflare credentials. Keep the bridge active if an additive migration fails.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
const configs={bridge:process.env.VMMS_BRIDGE_ROOT+'/apps/api/wrangler.production.jsonc',
 api:'apps/api/wrangler.production.jsonc',web:'apps/web/wrangler.production.jsonc'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function wrangler(args){
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,
  env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error('Wrangler failed: '+args.slice(0,2).join(' '));
 return r.stdout.replace(/\x1b\[[0-9;]*m/g,'');
}
const cfg=k=>['--config',configs[k],...(k==='web'?['--env=']:[])];
const json=args=>JSON.parse(wrangler(args));
function active(k){
 const d=json(['deployments','list',...cfg(k),'--json']).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
}
function bindings(k,id){
 assert.match(id,uuid);
 const b=new Map(json(['versions','view',id,...cfg(k),'--json']).resources.bindings.map(x=>[x.name,x]));
 for(const name of k==='web'?['VMMS_API','VMMS_EDGE_TOKEN','ASSETS','VMMS_DEPLOYMENT_STAGE']:
  ['AUTH_PRODUCTION','HYPERDRIVE','VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET','OIDC_CLIENT_ID','OIDC_ISSUER','WEB_ORIGIN','OIDC_REQUIRE_MFA_ASSURANCE'])
  assert.ok(b.has(name),'Missing binding '+name);
 for(const name of k==='web'?['VMMS_EDGE_TOKEN']:['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])
  assert.equal(b.get(name).type,'secret_text');
 if(k==='web')assert.equal(b.get('VMMS_API').service,'raymond-gray-vmms-api');
 else {assert.equal(b.get('AUTH_PRODUCTION').service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE').id,'7786e1e6bd8f49ffa966902cbe610a4d');}
}
function deploy(k,id){
 assert.match(id,uuid);wrangler(['versions','deploy',id+'@100%',...cfg(k),'--yes','--message','VMMS parts '+process.env.GITHUB_SHA]);
 assert.equal(active(k),id);
}
async function req(url,status){
 const r=await fetch(url,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
 assert.equal(r.status,status,'Unexpected status at '+new URL(url).pathname);return r;
}
async function smoke(){
 const h=await fetch('https://vmms.raymond-gray.org/api/v1/health',{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(h.status===403&&h.headers.get('cf-mitigated')==='challenge'&&process.env.GITHUB_ACTIONS==='true'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
  await h.body?.cancel();console.log('Public health challenged; independent public verification required.');return;
 }
 assert.equal(h.status,200);assert.equal((await h.json()).status,'ready');
 assert.equal((await (await req('https://vmms.raymond-gray.org/api/v1/session',200)).json()).authenticated,false);
 await req('https://api.raymond-gray.org/api/v1/health',403);
 const start=await req('https://vmms.raymond-gray.org/api/v1/auth/oidc/start',302);
 const location=new URL(start.headers.get('location'));assert.equal(location.origin,'https://auth.raymond-gray.org');
 assert.equal(location.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');
}
const out=(k,v)=>appendFileSync(process.env.GITHUB_OUTPUT,k+'='+v+'\n');
const {OLD_API,OLD_WEB,BRIDGE,API,WEB}=process.env;
try{
 const [action,id]=process.argv.slice(2);
 if(action==='preflight'){
  const api=active('api'),web=active('web');bindings('api',api);bindings('web',web);await smoke();out('api',api);out('web',web);
 }else if(action==='upload'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);
  for(const k of ['bridge','api','web']){
   const output=wrangler(['versions','upload',...cfg(k),'--tag',process.env.GITHUB_SHA.slice(0,12),'--message','VMMS parts '+process.env.GITHUB_SHA]);
   const match=output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i);assert.ok(match,'Missing version ID');
   bindings(k,match[1]);out(k,match[1]);
  }
 }else if(action==='bridge'){
  assert.equal(active('api'),OLD_API);assert.equal(active('web'),OLD_WEB);bindings('bridge',id);
  try{deploy('bridge',id);await smoke();}catch(e){if(active('api')!==OLD_API){deploy('api',OLD_API);await smoke();}throw e;}
 }else if(action==='assert-bridge'){
  assert.equal(active('api'),BRIDGE);await smoke();
 }else if(action==='api'){
  assert.equal(active('api'),BRIDGE);assert.equal(active('web'),OLD_WEB);bindings('api',id);
  try{deploy('api',id);await smoke();}catch(e){if(active('api')!==BRIDGE){deploy('bridge',BRIDGE);await smoke();}throw e;}
 }else if(action==='web'){
  assert.equal(active('api'),API);assert.equal(active('web'),OLD_WEB);bindings('web',id);
  try{deploy('web',id);await smoke();}catch(e){if(active('web')!==OLD_WEB){deploy('web',OLD_WEB);await smoke();}throw e;}
 }else if(action==='smoke'){
  assert.equal(active('api'),API);assert.equal(active('web'),WEB);await smoke();
 }else throw Error('Unknown action');
 console.log('Parts release step verified:',action);
}catch(e){console.error('Parts release failed:',e.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
