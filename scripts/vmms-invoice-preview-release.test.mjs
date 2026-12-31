import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const old = {api:'dfd462af-4a12-43b3-910d-33d3e5b4dea9',web:'10ca7867-706a-4578-a07b-9d3be2daa88f'};
const next = {api:'11111111-1111-4111-8111-111111111111',web:'22222222-2222-4222-8222-222222222222'};
function run(mode) {
  const dir=mkdtempSync(join(tmpdir(),'vmms-release-test-'));
  try {
    const state=join(dir,'state.json'), mock=join(dir,'bunx'), preload=join(dir,'fetch.mjs');
    writeFileSync(state,JSON.stringify({active:{...old},events:[]}));
    writeFileSync(mock,`#!/usr/bin/env node
const fs=require('node:fs');const p=process.env.MOCK_STATE,s=JSON.parse(fs.readFileSync(p,'utf8'));
const a=process.argv.slice(2),k=a.some(x=>x.includes('apps/web/'))?'web':'api';
const old=${JSON.stringify(old)},next=${JSON.stringify(next)};
if(a[1]==='deployments'&&a[2]==='list') console.log(JSON.stringify([{created_on:'2026-01-01',versions:[{version_id:s.active[k],percentage:100}]}]));
else if(a[1]==='versions'&&a[2]==='view'){
const b=[{name:'VMMS_EDGE_TOKEN',type:'secret_text'},...(k==='api'?
[{name:'SESSION_SECRET',type:'secret_text'},{name:'OIDC_CLIENT_SECRET',type:'secret_text'},{name:'AUTH_PRODUCTION',service:'raymond-gray-auth'},{name:'HYPERDRIVE',id:'7786e1e6bd8f49ffa966902cbe610a4d'}]:
[{name:'VMMS_API',service:'raymond-gray-vmms-api'},{name:'ASSETS'}])];
console.log(JSON.stringify({resources:{bindings:b}}));}
else if(a[1]==='versions'&&a[2]==='upload') console.log('Version ID: '+next[k]);
else if(a[1]==='versions'&&a[2]==='deploy'){s.active[k]=a[3].split('@')[0];s.events.push(k+':'+s.active[k]);fs.writeFileSync(p,JSON.stringify(s));}
else process.exit(1);
`,{mode:0o755});
    writeFileSync(preload,`import {readFileSync} from 'node:fs';
globalThis.fetch=async url=>{
 const s=JSON.parse(readFileSync(process.env.MOCK_STATE,'utf8'));
 if(process.env.MOCK_MODE==='challenge')return new Response('',{status:403,headers:{'cf-mitigated':'challenge'}});
 if(process.env.MOCK_MODE==='smoke-fail'&&s.active.web===${JSON.stringify(next.web)}) throw Error('synthetic smoke failure');
 if(url.includes('api.raymond-gray.org'))return new Response('',{status:403});
 if(url.endsWith('/health'))return Response.json({status:'ready'});
 if(url.endsWith('/session'))return Response.json({authenticated:false});
 return new Response('',{status:302,headers:{location:'https://auth.raymond-gray.org/login'}});
};`);
    if(mode==='concurrent')writeFileSync(state,JSON.stringify({active:{...old,api:next.api},events:[]}));
    const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
    const result=spawnSync(process.execPath,['scripts/vmms-invoice-preview-release.mjs'],{
      encoding:'utf8',env:{...process.env,PATH:dir+':'+process.env.PATH,NODE_OPTIONS:'--import='+preload,
        GITHUB_ACTIONS:'true',VMMS_HOSTED_PUBLIC_CHALLENGE_OK:'yes',GITHUB_SHA:sha,GITHUB_REF_NAME:'vmms-invoice-preview-'+sha,MOCK_STATE:state,MOCK_MODE:mode},
    });
    return {status:result.status,state:JSON.parse(readFileSync(state,'utf8'))};
  } finally {rmSync(dir,{recursive:true,force:true});}
}
test('uploads and activates API before web with the same bindings',()=>{
  const r=run('success');assert.equal(r.status,0);assert.deepEqual(r.state.active,next);
  assert.deepEqual(r.state.events,['api:'+next.api,'web:'+next.web]);
});
test('failed smoke restores web and API in reverse order',()=>{
  const r=run('smoke-fail');assert.equal(r.status,1);assert.deepEqual(r.state.active,old);
  assert.deepEqual(r.state.events,['api:'+next.api,'web:'+next.web,'web:'+old.web,'api:'+old.api]);
});
test('concurrent deployment is never overwritten',()=>{
  const r=run('concurrent');assert.equal(r.status,1);assert.deepEqual(r.state.events,[]);
});

test('a documented hosted challenge is recorded without treating it as a public success',()=>{
  const r=run('challenge');assert.equal(r.status,0);assert.deepEqual(r.state.active,next);
});
