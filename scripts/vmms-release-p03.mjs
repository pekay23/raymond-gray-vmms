// Activate only the reviewed versions for an exact verified release SHA.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
const configs={bridge:process.env.VMMS_BRIDGE_ROOT+'/apps/api/wrangler.production.jsonc',api:'apps/api/wrangler.production.jsonc',web:'apps/web/wrangler.production.jsonc'};
const old={api:'76dbf707-5abc-4b84-9182-f677fa59f592',web:'9368715f-5c1a-4e99-9f59-669de1e5fe40'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wrangler=(args)=>{
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error('Wrangler failed: '+args.slice(0,2).join(' '));
 return r.stdout.replace(/\x1b\[[0-9;]*m/g,'');
};
const cfg=kind=>['--config',configs[kind],...(kind==='web'?['--env=']:[])];
const json=args=>JSON.parse(wrangler(args));
const active=kind=>{
 const d=json(['deployments','list',...cfg(kind),'--json']).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
};
const bindings=(kind,id)=>{
 assert.match(id,uuid);
 const b=new Map(json(['versions','view',id,...cfg(kind),'--json']).resources.bindings.map(x=>[x.name,x]));
 const required=kind==='web'?['VMMS_API','VMMS_EDGE_TOKEN','ASSETS','VMMS_DEPLOYMENT_STAGE']:
  ['AUTH_PRODUCTION','HYPERDRIVE','VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET','OIDC_CLIENT_ID','OIDC_ISSUER','WEB_ORIGIN','OIDC_REQUIRE_MFA_ASSURANCE'];
 for(const name of required)assert.ok(b.has(name),'Missing binding '+name);
 for(const name of kind==='web'?['VMMS_EDGE_TOKEN']:['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'])assert.equal(b.get(name).type,'secret_text');
 if(kind==='web')assert.equal(b.get('VMMS_API').service,'raymond-gray-vmms-api');
 else {assert.equal(b.get('AUTH_PRODUCTION').service,'raymond-gray-auth');assert.equal(b.get('HYPERDRIVE').id,'7786e1e6bd8f49ffa966902cbe610a4d');}
};
const deploy=(kind,id)=>{
 assert.match(id,uuid);
 wrangler(['versions','deploy',id+'@100%',...cfg(kind),'--yes','--message','VMMS P03 '+process.env.GITHUB_SHA]);
 assert.equal(active(kind),id);
};
const request=async(url,status)=>{
 const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store'});
 assert.equal(r.status,status,'Unexpected HTTP status for '+new URL(url).pathname);return r;
};
const smoke=async()=>{
 const h=await fetch('https://vmms.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store'});
 if(h.status===403&&h.headers.get('cf-mitigated')==='challenge'&&process.env.GITHUB_ACTIONS==='true'&&process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
  await h.body?.cancel();console.log('Hosted public smoke challenged. Independent local smoke remains required.');return;
 }
 assert.equal(h.status,200);assert.equal((await h.json()).status,'ready');
 const s=await request('https://vmms.raymond-gray.org/api/v1/session',200);assert.equal((await s.json()).authenticated,false);
 await request('https://api.raymond-gray.org/api/v1/health',403);
 const a=await request('https://vmms.raymond-gray.org/api/v1/auth/oidc/start',302);
 const location=new URL(a.headers.get('location'));assert.equal(location.origin,'https://auth.raymond-gray.org');
 assert.equal(location.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');
};
try{
 const [action,id]=process.argv.slice(2);
 const bridge=process.env.VMMS_RELEASE_BRIDGE_VERSION,api=process.env.VMMS_RELEASE_API_VERSION,web=process.env.VMMS_RELEASE_WEB_VERSION;
 if(action==='preflight'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);await smoke();
 }else if(action==='upload'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);
  for(const kind of ['bridge','api','web']){
   const output=wrangler(['versions','upload',...cfg(kind),'--tag',process.env.GITHUB_SHA.slice(0,12),'--message','VMMS P03 '+process.env.GITHUB_SHA]);
   const match=output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i);assert.ok(match,'Missing version ID');
   bindings(kind,match[1]);appendFileSync(process.env.GITHUB_OUTPUT,kind+'='+match[1]+'\n');
  }
 }else if(action==='activate-bridge'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);bindings('bridge',id);
  try{deploy('bridge',id);await smoke();}catch(e){if(active('api')!==old.api){deploy('api',old.api);await smoke();}throw e;}
 }else if(action==='assert-bridge'){
  assert.equal(active('api'),id);await smoke();
 }else if(action==='activate-api'){
  assert.equal(active('api'),bridge);assert.equal(active('web'),old.web);bindings('api',id);
  try{deploy('api',id);await smoke();}catch(e){if(active('api')!==bridge){deploy('bridge',bridge);await smoke();}throw e;}
 }else if(action==='activate-web'){
  assert.equal(active('api'),api);assert.equal(active('web'),old.web);bindings('web',id);
  try{deploy('web',id);await smoke();}catch(e){if(active('web')!==old.web){deploy('web',old.web);await smoke();}throw e;}
 }else if(action==='smoke'){
  assert.equal(active('api'),api);assert.equal(active('web'),web);await smoke();
 }else throw Error('Unknown release action');
 console.log('P03 release step verified:',action);
}catch(e){console.error('P03 release check failed:',e.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
