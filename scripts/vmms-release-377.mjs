// Explicitly tagged production release. Version uploads are checked before activation.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
const configs={api:'apps/api/wrangler.production.jsonc',web:'apps/web/wrangler.production.jsonc'};
const old={api:'763309df-4882-4902-ab8d-9f57a07bd527',web:'34165fec-3570-43b2-9057-a0a20ebcf7f2'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wrangler=(args)=>{
 const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error('Wrangler failed: '+args.slice(0,2).join(' '));
 return r.stdout.replace(/\x1b\[[0-9;]*m/g,'');
};
const cfg=kind=>['--config',configs[kind],...(kind==='web'?['--env=']:[])];
const json=(args)=>JSON.parse(wrangler(args));
const active=kind=>{
 const d=json(['deployments','list',...cfg(kind),'--json']).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
};
const checkBindings=(kind,id)=>{
 assert.match(id,uuid);
 const v=json(['versions','view',id,...cfg(kind),'--json']);
 const bindings=new Map(v.resources.bindings.map(b=>[b.name,b]));
 const required=kind==='api'?['AUTH_PRODUCTION','HYPERDRIVE','VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET','OIDC_CLIENT_ID','OIDC_ISSUER','WEB_ORIGIN','OIDC_REQUIRE_MFA_ASSURANCE']:['VMMS_API','VMMS_EDGE_TOKEN','ASSETS','VMMS_DEPLOYMENT_STAGE'];
 for(const name of required)assert.ok(bindings.has(name),'Missing binding '+name);
 for(const name of kind==='api'?['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET']:['VMMS_EDGE_TOKEN'])assert.equal(bindings.get(name).type,'secret_text');
 if(kind==='api'){
  assert.equal(bindings.get('AUTH_PRODUCTION').service,'raymond-gray-auth');
  assert.equal(bindings.get('HYPERDRIVE').id,'7786e1e6bd8f49ffa966902cbe610a4d');
 }else assert.equal(bindings.get('VMMS_API').service,'raymond-gray-vmms-api');
};
const request=async(url,status)=>{
 const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store'});
 assert.equal(r.status,status,'Unexpected HTTP status for '+new URL(url).pathname);return r;
};
const smoke=async()=>{
 const h=await fetch('https://vmms.raymond-gray.org/api/v1/health',{
  redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store'
 });
 if(h.status===403 && h.headers.get('cf-mitigated')==='challenge' &&
    process.env.GITHUB_ACTIONS==='true' && process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK==='yes'){
  await h.body?.cancel();
  console.log('Cloudflare challenged hosted public smoke. Independent non-hosted live verification is required.');
  return;
 }
 assert.equal(h.status,200,'Unexpected HTTP status for /api/v1/health');
 assert.equal((await h.json()).status,'ready');
 const s=await request('https://vmms.raymond-gray.org/api/v1/session',200);
 assert.equal((await s.json()).authenticated,false);
 await request('https://api.raymond-gray.org/api/v1/health',403);
 const a=await request('https://vmms.raymond-gray.org/api/v1/auth/oidc/start',302);
 const location=new URL(a.headers.get('location'));
 assert.equal(location.origin,'https://auth.raymond-gray.org');
 assert.equal(location.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');
};
const deploy=(kind,id)=>{
 assert.match(id,uuid);
 wrangler(['versions','deploy',id+'@100%',...cfg(kind),'--yes','--message','VMMS 377 '+process.env.GITHUB_SHA]);
 assert.equal(active(kind),id);
};
try{
 const [action,id]=process.argv.slice(2);
 if(action==='preflight'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);await smoke();
  console.log('Live baseline and canonical smoke verified.');
 }else if(action==='upload'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);
  for(const kind of ['api','web']){
   const output=wrangler(['versions','upload',...cfg(kind),'--tag',process.env.GITHUB_SHA.slice(0,12),'--message','VMMS 377 '+process.env.GITHUB_SHA]);
   const match=output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i);
   assert.ok(match,'Version ID missing from upload output');checkBindings(kind,match[1]);
   appendFileSync(process.env.GITHUB_OUTPUT,kind+'='+match[1]+'\n');
   console.log(kind+' inactive version verified:',match[1]);
  }
 }else if(action==='activate-api'){
  assert.equal(active('api'),old.api);assert.equal(active('web'),old.web);checkBindings('api',id);
  try{deploy('api',id);await smoke();}
  catch(e){if(active('api')!==old.api){deploy('api',old.api);await smoke();}throw e;}
  console.log('Bridge API active:',id);
 }else if(action==='assert-api'){
  assert.equal(active('api'),id);await smoke();
 }else if(action==='activate-web'){
  const api=process.env.VMMS_RELEASE_API_VERSION;
  assert.equal(active('api'),api);assert.equal(active('web'),old.web);checkBindings('web',id);
  try{deploy('web',id);await smoke();}
  catch(e){if(active('web')!==old.web){deploy('web',old.web);await smoke();}throw e;}
  console.log('Web active:',id,'API:',api);
 }else if(action==='smoke'){
  assert.equal(active('api'),process.env.VMMS_RELEASE_API_VERSION);
  assert.equal(active('web'),process.env.VMMS_RELEASE_WEB_VERSION);
  await smoke();console.log('Production versions and canonical smoke verified.');
 }else throw Error('Unknown release action');
}catch(e){console.error('Release check failed:',e.message?.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
