import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catchmentStageFixture as f,catchmentStageWindow,prepareCatchmentStageRequest,receiveSyntheticCatchment,type CatchmentStageEnv} from '../src/cloudflare-catchment-stage.js';
import {vehicleServicesCatchmentV2Paths as p,vehicleServicesCatchmentV2PrivatePaths as q} from '../src/vehicle-services-catchment-contract.js';

const now=Date.now();
const env:CatchmentStageEnv={
 VMMS_CATCHMENT_STAGE_ENABLED:'synthetic-only',
 VMMS_CATCHMENT_STAGE_FROM:new Date(now-1000).toISOString(),
 VMMS_CATCHMENT_STAGE_UNTIL:new Date(now+60000).toISOString(),
 VMMS_CATCHMENT_STAGE_HMAC_SECRET:'synthetic-test-secret-'.repeat(3),
 EMPLOYEE_STAGE_DB:{connectionString:'synthetic-unused'},
};
const request=(path:string,body:unknown,origin:string=f.origin,method='POST')=>new Request(origin+path,{
 method,headers:{'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})
});
const base={contractVersion:2,customerSubject:f.customerSubject,externalRequestId:f.externalRequestId,vehicleReference:f.vehicleReference};

test('private staging requires a bounded active window and protected configuration',async()=>{
 assert.equal(catchmentStageWindow(env,now),true);
 for(const change of [{VMMS_CATCHMENT_STAGE_ENABLED:'disabled'},{VMMS_CATCHMENT_STAGE_UNTIL:new Date(now-1).toISOString()},
  {VMMS_CATCHMENT_STAGE_UNTIL:new Date(now+31*60000).toISOString()},{VMMS_CATCHMENT_STAGE_HMAC_SECRET:''},{EMPLOYEE_STAGE_DB:{connectionString:''}}]){
  const e={...env,...change};
  assert.equal(catchmentStageWindow(e,now),false);
  assert.equal((await receiveSyntheticCatchment(request(p.submission,base),e)).status,404);
 }
});
test('only exact private synthetic routes and identities reach the signed owning handler',async()=>{
 for(const path of [p.submission,p.tracking,p.approval,q.invoice]){
  const ready=await prepareCatchmentStageRequest(request(path,base),env,now);
  assert.equal(ready?.path,path);
  assert.equal(ready?.bytes.toString(),JSON.stringify(base));
 }
 assert.ok(await prepareCatchmentStageRequest(request(q.zone,{contractVersion:2}),env,now));
 for(const req of [
  request(p.submission,{...base,customerSubject:'other'}),
  request(p.submission,{...base,vehicleReference:'other'}),
  request(p.tracking,{...base,externalRequestId:'other'}),
  request(p.submission,base,'https://example.org'),
  request(p.submission+'?x=1',base),
  request('/api/v1/health',base),
  request(p.submission,base,f.origin,'GET'),
  request(q.zone,{contractVersion:2,extra:true}),
  request(p.submission,{...base,oversized:'a'.repeat(17000)}),
 ])assert.equal(await prepareCatchmentStageRequest(req,env,now),null);
});
