import test from 'node:test';
import assert from 'node:assert/strict';
import {productionConfig,type ProductionIdentityEnv} from '../apps/api/src/cloudflare-production-config.ts';
import {clientNetworkKey,evidencePathBlocked} from '../apps/api/src/cloudflare-ingress.ts';
import front,{candidateNetworkKey} from '../apps/web/src/cloudflare-production-candidate.ts';
import type {FastifyRequest} from 'fastify';
const env:ProductionIdentityEnv={SESSION_SECRET:'x'.repeat(48),OIDC_CLIENT_SECRET:'x'.repeat(48),OIDC_CLIENT_ID:'iWhmINEHowvMTCbzcFLfjUPkLgLeDFDr',OIDC_ISSUER:'https://auth.raymond-gray.org/api/auth',WEB_ORIGIN:'https://vmms.raymond-gray.org',OIDC_CALLBACK_URL:'https://vmms.raymond-gray.org/api/v1/auth/oidc/callback',OIDC_LOGOUT_CALLBACK_URL:'https://vmms.raymond-gray.org/api/v1/auth/oidc/logout/callback',OIDC_REQUIRE_MFA_ASSURANCE:'true',STAFF_MESSAGES_ENABLED:'false',EVIDENCE_MODE:'disabled',CLOUDFLARE_PRODUCTION_ENABLED:'true'};
const req=(h:Record<string,string>,path='/api/v1/session',method='GET')=>new Request(env.WEB_ORIGIN+path,{method,headers:h});
test('exact identity, MFA, disabled evidence and explicit approval gate fail closed',()=>{
 const cfg=productionConfig(env,'postgresql://synthetic-fixture.invalid/db');assert.equal(cfg.NODE_ENV,'production');assert.equal(cfg.cloudflareVerifiedIngress,true);assert.equal(cfg.TRUSTED_PROXY_CIDRS.length,0);
 for(const bad of [{CLOUDFLARE_PRODUCTION_ENABLED:'false'},{OIDC_REQUIRE_MFA_ASSURANCE:'false'},{OIDC_CLIENT_ID:'wrong'},{OIDC_ISSUER:'https://evil.invalid/api/auth'},{OIDC_CALLBACK_URL:env.OIDC_CALLBACK_URL+'?wrong=true'},{OIDC_LOGOUT_CALLBACK_URL:'https://other.invalid/callback'},{EVIDENCE_MODE:'enabled'},{STAFF_MESSAGES_ENABLED:'true'},{SESSION_SECRET:''},{OIDC_CLIENT_SECRET:'short'}]) assert.throws(()=>productionConfig({...env,...bad},'postgresql://synthetic-fixture.invalid/db'));
});
test('only verified visitor IP accepted; worker spoofing or arbitrary forwarded headers denied',()=>{
 assert.equal(candidateNetworkKey(req({'cf-connecting-ip':'203.0.113.10','x-forwarded-for':'1.1.1.1','x-vmms-verified-client-ip':'9.9.9.9'})),'203.0.113.10');
 assert.equal(candidateNetworkKey(req({'x-forwarded-for':'1.1.1.1'})),undefined);
 assert.equal(candidateNetworkKey(req({'cf-connecting-ip':'not-an-ip'})),undefined);
 assert.equal(candidateNetworkKey(req({'cf-worker':'raymond-gray.org','cf-connecting-ip':'203.0.113.10'})),undefined);
 assert.equal(candidateNetworkKey(req({'cf-worker':'evil.invalid'},'/api/v1/auth/oidc/backchannel-logout','POST')),undefined);
 assert.equal(candidateNetworkKey(req({'cf-worker':'raymond-gray.org'},'/api/v1/auth/oidc/backchannel-logout','POST')),'auth-backchannel');
 assert.equal(candidateNetworkKey(req({'cf-worker':'raymond-gray.org'},'/api/v1/auth/oidc/backchannel-logout','GET')),undefined);
});
test('private frontend forwarding never trusts browser-injected internal auth/IP or unrelated cookies',async()=>{
 let called=0;
 const bindings={CLOUDFLARE_PRODUCTION_ENABLED:'true',VMMS_EDGE_TOKEN:'x'.repeat(64),ASSETS:{async fetch(){return new Response('asset')}},VMMS_API:{async fetch(r:Request){called++;assert.equal(new URL(r.url).origin,'https://vmms-production-api.internal');assert.equal(r.headers.get('x-vmms-edge-to-api'),'x'.repeat(64));assert.equal(r.headers.get('x-vmms-verified-client-ip'),'203.0.113.10');assert.equal(r.headers.get('x-forwarded-for'),null);assert.equal(r.headers.get('cookie'),'vmms_session=fixture');return Response.json({authenticated:false});}}};
 assert.equal((await front.fetch(req({'cf-connecting-ip':'203.0.113.10','x-forwarded-for':'1.1.1.1','x-vmms-edge-to-api':'spoof','x-vmms-verified-client-ip':'9.9.9.9','cookie':'vmms_session=fixture; cf_clearance=unrelated'}),bindings)).status,200);
 assert.equal((await front.fetch(req({'x-forwarded-for':'1.1.1.1'}),bindings)).status,403);
 assert.equal((await front.fetch(new Request('https://raymond-gray-vmms-web.workers.dev/api/v1/session'),bindings)).status,404);
 assert.equal((await front.fetch(req({'cf-connecting-ip':'203.0.113.10'}),{...bindings,CLOUDFLARE_PRODUCTION_ENABLED:'false'})).status,503);assert.equal(called,1);
});
test('verified ingress clientNetworkKey gated by explicit worker config and exact backchannel path',()=>{
 const cfg=productionConfig(env,'postgresql://synthetic-fixture.invalid/db');
 const r=(h:Record<string,string>,path='/api/v1/session',method='GET')=>({headers:h,ip:'127.0.0.1',method,routeOptions:{url:path}}) as unknown as FastifyRequest;
 assert.equal(clientNetworkKey(r({'x-vmms-verified-client-ip':'203.0.113.10'}),cfg),'203.0.113.10');
 assert.throws(()=>clientNetworkKey(r({'x-forwarded-for':'1.1.1.1'}),cfg));
 assert.throws(()=>clientNetworkKey(r({'x-vmms-verified-client-ip':'auth-backchannel'}),cfg));
 assert.equal(clientNetworkKey(r({'x-vmms-verified-client-ip':'auth-backchannel'},'/api/v1/auth/oidc/backchannel-logout','POST'),cfg),'auth-backchannel');
 const {cloudflareVerifiedIngress,...legacy}=cfg;assert.equal(clientNetworkKey(r({'x-vmms-verified-client-ip':'1.1.1.1'}),legacy),'127.0.0.1');
});
test('all evidence intents, streams, attachment/download paths blocked',()=>{
 for(const p of ['/api/v1/sites/x/work-orders/y/evidence/intents','/api/v1/sites/x/evidence/intents/y/content','/api/v1/sites/x/my-tasks/y/z/work-evidence','/api/v1/sites/x/documents/y/download'])assert.equal(evidencePathBlocked(p),true);
 assert.equal(evidencePathBlocked('/api/v1/sites/x/work-orders'),false);
});
