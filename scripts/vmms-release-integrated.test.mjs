import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const oldApi='766ee020-6610-4f73-a0c9-d2c83aabeb31';
const oldWeb='11111111-1111-4111-8111-111111111111';
const newApi='22222222-2222-4222-8222-222222222222';
const newWeb='33333333-3333-4333-8333-333333333333';
test('integrated release checks pinned versions, bindings and activation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'vmms-integrated-release-test-'));
 try{
  const state=join(dir,'state.json'),output=join(dir,'output'),preload=join(dir,'fetch.mjs');
  writeFileSync(state,JSON.stringify({api:oldApi,web:oldWeb}));
  writeFileSync(join(dir,'bunx'),`#!/usr/bin/env node
const fs=require('node:fs'),p=process.env.FAKE_STATE,s=JSON.parse(fs.readFileSync(p,'utf8')),a=process.argv.slice(2);
const api=a.some(x=>x.includes('api/wrangler')),k=api?'api':'web';
if(a[1]==='deployments'){console.log(JSON.stringify([{created_on:'now',versions:[{version_id:s[k],percentage:100}]}]));}
else if(a[1]==='versions'&&a[2]==='view'){const bindings=api?
['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'].map(name=>({name,type:'secret_text'})).concat([{name:'AUTH_PRODUCTION',service:'raymond-gray-auth'},{name:'HYPERDRIVE',id:'7786e1e6bd8f49ffa966902cbe610a4d'}]):
[{name:'VMMS_EDGE_TOKEN',type:'secret_text'},{name:'VMMS_API',service:'raymond-gray-vmms-api'},{name:'ASSETS'}];
console.log(JSON.stringify({resources:{bindings}}));}
else if(a[1]==='versions'&&a[2]==='upload'){console.log('Version ID: '+(api?'${newApi}':'${newWeb}'));}
else if(a[1]==='versions'&&a[2]==='deploy'){s[k]=a[3].split('@')[0];fs.writeFileSync(p,JSON.stringify(s));}
else process.exit(1);
`,{mode:0o755});
  writeFileSync(preload,`globalThis.fetch=async input=>{
const u=new URL(input);
if(process.env.FAKE_CHALLENGE==='yes'&&u.hostname==='vmms.raymond-gray.org')return new Response('',{status:403,headers:{'cf-mitigated':'challenge'}});
if(process.env.FAKE_DENY==='yes'&&u.hostname==='vmms.raymond-gray.org')return new Response('',{status:403});
const state=JSON.parse((await import('node:fs')).readFileSync(process.env.FAKE_STATE,'utf8'));
if(process.env.FAKE_FAIL==='web'&&state.web==='${newWeb}'&&u.pathname.endsWith('/health')&&!globalThis.failedOnce){globalThis.failedOnce=true;return new Response('',{status:503});}
if(process.env.FAKE_FAIL==='yes'&&u.pathname.endsWith('/health')&&!globalThis.failedOnce){globalThis.failedOnce=true;return new Response('',{status:503});}
if(u.hostname==='api.raymond-gray.org')return new Response('',{status:403});
if(u.pathname==='/sites/vmms/intake')return new Response('<html></html>',{headers:{'content-type':'text/html'}});
if(u.pathname.endsWith('/health'))return Response.json({status:'ready'});
if(u.pathname.endsWith('/session'))return Response.json({authenticated:false});
if(u.pathname.endsWith('/start'))return new Response('',{status:302,headers:{location:'https://auth.raymond-gray.org/login'}});
throw Error('Unexpected request');
};`);
  const sha='a'.repeat(40),env={...process.env,PATH:dir+':'+process.env.PATH,GITHUB_ACTIONS:'true',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'',
   GITHUB_SHA:sha,GITHUB_REF_NAME:'vmms-release-integrated-'+sha,GITHUB_OUTPUT:output,FAKE_STATE:state,
   VMMS_EXPECTED_API_VERSION:oldApi,VMMS_EXPECTED_WEB_VERSION:oldWeb,OLD_API:oldApi,OLD_WEB:oldWeb,API:newApi,WEB:newWeb};
  const run=(action,extra={})=>spawnSync(process.execPath,['--import',preload,resolve('scripts/vmms-release-integrated.mjs'),action],
   {env:{...env,...extra},encoding:'utf8'});
  for(const action of ['preflight','upload']){const r=run(action);assert.equal(r.status,0,r.stderr);}
  assert.notEqual(run('preflight',{FAKE_CHALLENGE:'yes'}).status,0);
  assert.equal(run('preflight',{FAKE_CHALLENGE:'yes',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'yes'}).status,0);
  assert.notEqual(run('preflight',{FAKE_DENY:'yes',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'yes'}).status,0);
  assert.notEqual(run('api',{FAKE_FAIL:'yes'}).status,0);
  assert.equal(JSON.parse(readFileSync(state)).api,oldApi);
  for(const action of ['api','assert-api']){const r=run(action);assert.equal(r.status,0,r.stderr);}
  assert.notEqual(run('web',{FAKE_FAIL:'web'}).status,0);
  assert.deepEqual(JSON.parse(readFileSync(state)),{api:oldApi,web:oldWeb});
  for(const action of ['api','web']){const r=run(action);assert.equal(r.status,0,r.stderr);}
  assert.deepEqual(JSON.parse(readFileSync(state)),{api:newApi,web:newWeb});
  assert.notEqual(run('api').status,0);
  assert.notEqual(run('preflight',{GITHUB_REF_NAME:'wrong'}).status,0);
  assert.notEqual(run('preflight',{VMMS_EXPECTED_API_VERSION:newApi}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
