import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './cloudflare-production-candidate.js';
const makeEnv=()=>{const requests:Request[]=[];return {requests,env:{CLOUDFLARE_PRODUCTION_ENABLED:'true',VMMS_EDGE_TOKEN:'f'.repeat(64),ASSETS:{async fetch(){return new Response('SPA')}},VMMS_API:{async fetch(r:Request){requests.push(r);return Response.json({status:'ready'})}}}}};
test('canonical frontend and exact legacy API host forward through same private binding; strip spoofed headers',async()=>{
 for(const host of ['vmms.raymond-gray.org','api.raymond-gray.org']){
  const {env,requests}=makeEnv();const r=await worker.fetch(new Request('https://'+host+'/api/v1/health',{headers:{'cf-connecting-ip':'192.0.2.33','x-vmms-edge-to-api':'bad','x-real-ip':'192.0.2.44','x-forwarded-for':'192.0.2.45'}}),env);
  assert.equal(r.status,200);assert.equal(requests[0]?.url,'https://vmms-production-api.internal/api/v1/health');assert.equal(requests[0]?.headers.get('x-vmms-edge-to-api'),env.VMMS_EDGE_TOKEN);assert.equal(requests[0]?.headers.get('x-vmms-verified-client-ip'),'192.0.2.33');assert.equal(requests[0]?.headers.get('x-real-ip'),null);assert.equal(requests[0]?.headers.get('x-forwarded-for'),null);
 }
});
test('legacy API root is service landing and never SPA; paths outside API deny',async()=>{
 const {env,requests}=makeEnv();const root=await worker.fetch(new Request('https://api.raymond-gray.org/'),env);assert.equal(root.status,200);assert.match(await root.text(),/Raymond Gray VMMS API/);
 assert.equal((await worker.fetch(new Request('https://api.raymond-gray.org/elsewhere'),env)).status,404);
 assert.equal((await worker.fetch(new Request('https://untrusted.example/api/v1/health'),env)).status,404);
 assert.equal(requests.length,0);
});
test('worker forwarding denied except exact same-zone signed backchannel and no arbitrary public CORS',async()=>{
 const {env,requests}=makeEnv();
 assert.equal((await worker.fetch(new Request('https://api.raymond-gray.org/api/v1/health',{headers:{'cf-worker':'raymond-gray.org','cf-connecting-ip':'192.0.2.1'}}),env)).status,403);
 const res=await worker.fetch(new Request('https://vmms.raymond-gray.org/api/v1/auth/oidc/backchannel-logout',{method:'POST',headers:{'cf-worker':'raymond-gray.org','content-type':'application/x-www-form-urlencoded'},body:'logout_token=invalid'}),env);assert.equal(res.status,200);assert.equal(requests[0]?.headers.get('x-vmms-verified-client-ip'),'auth-backchannel');
 assert.equal(res.headers.get('access-control-allow-origin'),null);
});
