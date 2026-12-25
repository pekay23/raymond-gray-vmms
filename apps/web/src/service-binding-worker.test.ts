import assert from 'node:assert/strict';
import test from 'node:test';
import worker,{proxyPrivateVmmsApi} from './service-binding-worker.js';
test('binding proof fails closed without local enablement, on public hosts and without binding',async()=>{
 let calls=0;const binding={fetch:async()=>{calls++;return new Response('synthetic')}};
 assert.equal((await worker.fetch(new Request('https://vmms.raymond-gray.org/api/v1/health'),{VMMS_BINDING_TEST_ONLY:'true',VMMS_API:binding})).status,503);
 assert.equal((await worker.fetch(new Request('http://127.0.0.1/api/v1/health'),{VMMS_API:binding})).status,503);
 assert.equal((await worker.fetch(new Request('http://127.0.0.1/api/v1/health'),{VMMS_BINDING_TEST_ONLY:'true'})).status,503);
 assert.equal(calls,0);
});
test('private binding keeps exact direct signature headers, ordinary auth and URL; strips spoofed proxy/legacy headers',async()=>{
 let captured:Request|undefined;
 const binding={fetch:async(request:Request)=>{captured=request;return new Response('synthetic',{status:201,headers:{'Cache-Control':'public'}})}};
 const request=new Request('https://api.raymond-gray.org/api/v1/integrations/vehicle-services/requests?test=1',{method:'POST',body:'exact fixture bytes',headers:{
  'content-type':'application/json','cookie':'synthetic','x-csrftoken':'synthetic','authorization':'Bearer fixture',
  'x-vehicle-services-key-id':'fixture-key','x-vehicle-services-timestamp':'fixture-time','x-vehicle-services-delivery-id':'fixture-id','x-vehicle-services-body-sha256':'fixture-digest','x-vehicle-services-signature':'fixture-signature',
  'x-platform-signature':'unrelated-fixture','x-vercel-protection-bypass':'spoofed','x-forwarded-for':'spoofed','cf-connecting-ip':'spoofed','vmms-edge-token':'spoofed'}});
 const response=await proxyPrivateVmmsApi(request,binding);assert.equal(response.status,201);
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.ok(captured);assert.equal(captured.url,request.url);assert.equal(await captured.text(),'exact fixture bytes');
 assert.equal(captured.headers.get('x-vehicle-services-signature'),'fixture-signature');
 assert.equal(captured.headers.get('authorization'),'Bearer fixture');
 for(const key of ['x-platform-signature','x-vercel-protection-bypass','x-forwarded-for','cf-connecting-ip','vmms-edge-token'])assert.equal(captured.headers.get(key),null);
});
test('legacy platform specific headers remain path-scoped; OIDC manual redirect and multiple cookies preserved',async()=>{
 let captured:Request|undefined;
 const binding={fetch:async(request:Request)=>{captured=request;const headers=new Headers({location:'https://auth.example.invalid/authorize'});headers.append('set-cookie','synthetic_a=one; Path=/');headers.append('set-cookie','synthetic_b=two; Path=/');return new Response(null,{status:302,headers});}};
 const response=await proxyPrivateVmmsApi(new Request('https://vmms.raymond-gray.org/api/v1/integrations/platform/vehicle-bookings',{method:'POST',headers:{'x-platform-key-id':'fixture','x-vehicle-services-key-id':'unrelated'}}),binding);
 assert.equal(response.status,302);assert.equal(response.headers.get('location'),'https://auth.example.invalid/authorize');
 assert.equal(response.headers.getSetCookie().length,2);
 assert.ok(captured);assert.equal(captured.headers.get('x-platform-key-id'),'fixture');assert.equal(captured.headers.get('x-vehicle-services-key-id'),null);
 assert.equal(captured.redirect,'manual');
 await proxyPrivateVmmsApi(new Request('https://vmms.raymond-gray.org/api/v1/auth/oidc/start',{method:'POST',headers:{'x-platform-key-id':'spoofed'}}),binding);
 assert.equal(captured.headers.get('x-platform-key-id'),null);
});
