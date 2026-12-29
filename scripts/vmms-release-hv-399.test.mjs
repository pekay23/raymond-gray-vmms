import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const ids=Array.from({length:5},(_,i)=>'11111111-1111-4111-8111-'+String(i+1).padStart(12,'0'));
const [oldApi,oldWeb,bridge,api,web]=ids;
test('HV release preserves the bridge on failed strict activation and rejects ordinary denial',()=>{
 const dir=mkdtempSync(join(tmpdir(),'vmms-hv-release-test-'));
 try{
  const state=join(dir,'state.json'),output=join(dir,'output'),preload=join(dir,'fetch.mjs');
  writeFileSync(state,JSON.stringify({api:oldApi,web:oldWeb}));
  writeFileSync(join(dir,'bunx'),`#!/usr/bin/env node
const fs=require('node:fs'),p=process.env.FAKE_STATE,s=JSON.parse(fs.readFileSync(p)),a=process.argv.slice(2);
const web=a.some(x=>x.includes('web/wrangler')),k=web?'web':'api';
if(a[1]==='deployments')console.log(JSON.stringify([{created_on:'now',versions:[{version_id:s[k],percentage:100}]}]));
else if(a[1]==='versions'&&a[2]==='view')console.log(JSON.stringify({resources:{bindings:web?
[{name:'VMMS_EDGE_TOKEN',type:'secret_text'},{name:'VMMS_API',service:'raymond-gray-vmms-api'},{name:'ASSETS'}]:
['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET'].map(name=>({name,type:'secret_text'})).concat([{name:'AUTH_PRODUCTION',service:'raymond-gray-auth'},{name:'HYPERDRIVE',id:'7786e1e6bd8f49ffa966902cbe610a4d'}])}}));
else if(a[1]==='versions'&&a[2]==='upload')console.log('Version ID: '+(web?'${web}':a.some(x=>x.includes('/tmp/vmms-hv-bridge'))?'${bridge}':'${api}'));
else if(a[1]==='versions'&&a[2]==='deploy'){s[k]=a[3].split('@')[0];fs.writeFileSync(p,JSON.stringify(s));}
else process.exit(1);
`,{mode:0o755});
  writeFileSync(preload,`globalThis.fetch=async input=>{
const u=new URL(input);
if(process.env.FAKE_CHALLENGE==='yes'&&u.hostname==='vmms.raymond-gray.org')return new Response('',{status:403,headers:{'cf-mitigated':'challenge'}});
if(process.env.FAKE_DENY==='yes'&&u.hostname==='vmms.raymond-gray.org')return new Response('',{status:403});
if(process.env.FAKE_FAIL==='yes'&&u.hostname==='vmms.raymond-gray.org')return new Response('',{status:503});
if(u.hostname==='api.raymond-gray.org')return new Response('',{status:403});
if(u.pathname.endsWith('/health'))return Response.json({status:'ready'});
if(u.pathname.endsWith('/session'))return Response.json({authenticated:false});
if(u.pathname.endsWith('/start'))return new Response('',{status:302,headers:{location:'https://auth.raymond-gray.org/login'}});
throw Error('Unexpected request');};`);
  const sha='a'.repeat(40),env={...process.env,PATH:dir+':'+process.env.PATH,GITHUB_ACTIONS:'true',GITHUB_SHA:sha,
   GITHUB_REF_NAME:'vmms-release-hv-399-'+sha,GITHUB_OUTPUT:output,FAKE_STATE:state,
   VMMS_EXPECTED_API_VERSION:oldApi,VMMS_EXPECTED_WEB_VERSION:oldWeb,OLD_API:oldApi,OLD_WEB:oldWeb,BRIDGE:bridge,API:api,WEB:web};
  const run=(action,extra={})=>spawnSync(process.execPath,['--import',preload,resolve('scripts/vmms-release-hv-399.mjs'),action],{env:{...env,...extra},encoding:'utf8'});
  for(const action of ['preflight','upload','bridge','assert-bridge']){const r=run(action);assert.equal(r.status,0,r.stderr);}
  assert.notEqual(run('api',{FAKE_FAIL:'yes'}).status,0);
  assert.equal(JSON.parse(readFileSync(state)).api,bridge);
  assert.notEqual(run('preflight',{FAKE_DENY:'yes',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'yes'}).status,0);
  writeFileSync(state,JSON.stringify({api:oldApi,web:oldWeb}));
  const challenged=run('preflight',{FAKE_CHALLENGE:'yes',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'yes'});assert.equal(challenged.status,0,challenged.stderr);
  writeFileSync(state,JSON.stringify({api:bridge,web:oldWeb}));
  for(const action of ['api','web']){const r=run(action);assert.equal(r.status,0,r.stderr);}
  assert.deepEqual(JSON.parse(readFileSync(state)),{api,web});
  assert.notEqual(run('preflight',{GITHUB_REF_NAME:'wrong'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
