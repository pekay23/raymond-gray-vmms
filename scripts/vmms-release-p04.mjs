// Release P04 on the deployed P03 schema. No database writes or migrations are performed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const configs={api:'apps/api/wrangler.production.jsonc',web:'apps/web/wrangler.production.jsonc'};
const baseline={api:'e4a90580-6f3b-4679-98d3-f1af0bb1e7d6',web:'515dd271-cfb1-4f7a-abe0-2405599bb07b'};
const manifest='/tmp/vmms-p04-release-versions.json';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function command(program,args){
 const r=spawnSync(program,args,{encoding:'utf8',maxBuffer:32*1024*1024,env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
 if(r.status!==0)throw Error(program+' failed for '+args.slice(0,2).join(' '));
 return r.stdout.replace(/\x1b\[[0-9;]*m/g,'').trim();
}
const sha=command('git',['rev-parse','HEAD']);
assert.equal(command('git',['status','--porcelain']),'','Release requires a clean checkout');
const cfg=kind=>['--config',configs[kind],...(kind==='web'?['--env=']:[])];
const wrangler=args=>command('bunx',['wrangler',...args]);
const json=args=>JSON.parse(wrangler(args));
function active(kind){
 const d=json(['deployments','list',...cfg(kind),'--json']).sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
 assert.equal(d.versions.length,1);assert.equal(d.versions[0].percentage,100);return d.versions[0].version_id;
}
function bindings(kind,id){
 assert.match(id,uuid);
 const v=json(['versions','view',id,...cfg(kind),'--json']);
 const b=new Map(v.resources.bindings.map(x=>[x.name,x]));
 const required=kind==='api'?['AUTH_PRODUCTION','HYPERDRIVE','VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET','OIDC_CLIENT_ID','OIDC_ISSUER','WEB_ORIGIN','OIDC_REQUIRE_MFA_ASSURANCE']:['VMMS_API','VMMS_EDGE_TOKEN','ASSETS','VMMS_DEPLOYMENT_STAGE'];
 for(const n of required)assert.ok(b.has(n),'Missing binding '+n);
 for(const n of kind==='api'?['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET']:['VMMS_EDGE_TOKEN'])assert.equal(b.get(n).type,'secret_text');
 if(kind==='api'){
  assert.equal(b.get('AUTH_PRODUCTION').service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE').id,'7786e1e6bd8f49ffa966902cbe610a4d');
 }else assert.equal(b.get('VMMS_API').service,'raymond-gray-vmms-api');
}
async function response(path,status){
 const r=await fetch('https://vmms.raymond-gray.org'+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(20000)});
 assert.equal(r.status,status,'Unexpected status for '+path);return r;
}
async function smoke(checkWeb=true){
 if(checkWeb){
  const home=await response('/',200);
  assert.match(home.headers.get('content-type')??'',/text\/html/);
  assert.match(await home.text(),/<!doctype html>/i);
 }
 const h=await response('/api/v1/health',200);assert.match(h.headers.get('content-type')??'',/application\/json/);assert.equal((await h.json()).status,'ready');
 const s=await response('/api/v1/session',200);assert.equal((await s.json()).authenticated,false);
 const a=await response('/api/v1/auth/oidc/start',302);const u=new URL(a.headers.get('location'));
 assert.equal(u.origin,'https://auth.raymond-gray.org');assert.equal(u.searchParams.get('acr_values'),'urn:raymond-gray:auth:mfa');
 const direct=await fetch('https://api.raymond-gray.org/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(20000)});
 assert.equal(direct.status,403);await direct.body?.cancel();
}
function deploy(kind,id){
 assert.match(id,uuid);bindings(kind,id);
 wrangler(['versions','deploy',id+'@100%',...cfg(kind),'--yes','--message','VMMS P04 '+sha]);
 assert.equal(active(kind),id);
}
function baselineCheck(){for(const k of ['api','web']){assert.equal(active(k),baseline[k]);bindings(k,baseline[k]);}}
try{
 const action=process.argv[2];
 if(action==='preflight'){baselineCheck();await smoke(false);console.log('Baseline versions and API smoke verified.');}
 else if(action==='upload'){
  baselineCheck();const versions={sha};
  for(const k of ['api','web']){
   const out=wrangler(['versions','upload',...cfg(k),'--tag',sha.slice(0,12),'--message','VMMS P04 '+sha]);
   const id=out.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
   assert.ok(id,'Version ID missing');bindings(k,id);versions[k]=id;
  }
  writeFileSync(manifest,JSON.stringify(versions,null,2),{mode:0o600});console.log(JSON.stringify(versions));
 }else if(action==='upload-web'){
  baselineCheck();await smoke(false);
  const out=wrangler(['versions','upload',...cfg('web'),'--tag',sha.slice(0,12),'--message','VMMS P04 asset routing '+sha]);
  const id=out.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
  assert.ok(id,'Version ID missing');bindings('web',id);
  const versions={sha,api:baseline.api,web:id};
  writeFileSync(manifest,JSON.stringify(versions,null,2),{mode:0o600});console.log(JSON.stringify(versions));
 }else if(action==='activate-web'){
  const v=JSON.parse(readFileSync(manifest,'utf8'));assert.equal(v.sha,sha);baselineCheck();
  try{deploy('web',v.web);await smoke();assert.equal(active('api'),v.api);console.log('Frontend active and full smoke verified:',JSON.stringify(v));}
  catch(e){if(active('web')!==baseline.web)deploy('web',baseline.web);throw e;}
 }else if(action==='activate'){
  const v=JSON.parse(readFileSync(manifest,'utf8'));assert.equal(v.sha,sha);baselineCheck();
  try{
   deploy('api',v.api);await smoke();
   deploy('web',v.web);await smoke();
   assert.equal(active('api'),v.api);assert.equal(active('web'),v.web);
   console.log('Production active and canonical smoke verified:',JSON.stringify(v));
  }catch(e){
   if(active('web')!==baseline.web)deploy('web',baseline.web);
   if(active('api')!==baseline.api)deploy('api',baseline.api);
   await smoke();throw e;
  }
 }else if(action==='verify'){
  const v=JSON.parse(readFileSync(manifest,'utf8'));assert.equal(v.sha,sha);
  assert.equal(active('api'),v.api);assert.equal(active('web'),v.web);await smoke();console.log('Production versions and smoke verified.');
 }else throw Error('Use preflight, upload, activate or verify');
}catch(e){console.error('Release stopped:',e.message.replace(/postgres(?:ql)?:\/\/\S+/g,'[redacted]'));process.exitCode=1;}
