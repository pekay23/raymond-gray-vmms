import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const wranglerRequire=createRequire(require.resolve('wrangler'));
const {Miniflare}=wranglerRequire('miniflare');
const apiRequire=createRequire(new URL('../apps/api/package.json',import.meta.url));
const ts=apiRequire('typescript');
const text=await readFile(new URL('../apps/web/src/service-binding-worker.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const fixture=`export default {async fetch(request) {
 const url=new URL(request.url);
 if(url.pathname==='/api/v1/auth/oidc/start'){
  const headers=new Headers({location:'https://auth.example.invalid/synthetic'});
  headers.append('set-cookie','fixture_csrf=synthetic; Path=/; SameSite=Strict');
  headers.append('set-cookie','fixture_session=synthetic; Path=/; HttpOnly; SameSite=Strict');
  return new Response(null,{status:302,headers});
 }
 return Response.json({path:url.pathname,query:url.search,method:request.method,body:await request.text(),
  direct:request.headers.get('x-vehicle-services-signature'),legacy:request.headers.get('x-platform-signature'),
  csrf:request.headers.get('x-csrftoken'),cookie:request.headers.get('cookie'),
  forwarded:request.headers.get('x-forwarded-for'),vercel:request.headers.get('x-vercel-protection-bypass'),
  cf:request.headers.get('cf-connecting-ip'),edge:request.headers.get('vmms-edge-token')},
  {status:200,headers:{'cache-control':'public,max-age=60'}});
}}`;
// Installed Miniflare v5 expects WorkerOptions.config, manifest and typed env bindings.
const manifest=(contents)=>({mainModule:'worker.js',modulesRoot:process.cwd(),modules:{'worker.js':{type:'esm',contents}}});
const mf=new Miniflare({host:'127.0.0.1',port:0,workers:[
 {config:{name:'raymond-gray-vmms-web-binding-local',manifest:manifest(outputText),compatibilityDate:'2026-11-10',
  env:{VMMS_BINDING_TEST_ONLY:{type:'text',value:'true'},VMMS_API:{type:'worker',worker:'raymond-gray-vmms-api-binding-fixture'}}}},
 {config:{name:'raymond-gray-vmms-api-binding-fixture',manifest:manifest(fixture),compatibilityDate:'2026-11-10'}}
]});
try{
 const origin=await mf.ready;assert.equal(origin.hostname,'127.0.0.1');
 const direct=await fetch(new URL('/api/v1/integrations/vehicle-services/requests?mode=fixture',origin),{method:'POST',body:'fixture body',headers:{'x-vehicle-services-signature':'direct-fixture','x-platform-signature':'unrelated','x-csrftoken':'fixture-csrf','cookie':'fixture=synthetic','x-vercel-protection-bypass':'forbidden','x-forwarded-for':'spoofed','cf-connecting-ip':'203.0.113.99','vmms-edge-token':'spoofed'}});
 assert.equal(direct.status,200);assert.equal(direct.headers.get('cache-control'),'no-store');
 const data=await direct.json();
 assert.deepEqual({path:data.path,query:data.query,method:data.method,body:data.body,direct:data.direct,legacy:data.legacy,csrf:data.csrf,cookie:data.cookie,vercel:data.vercel,edge:data.edge},{path:'/api/v1/integrations/vehicle-services/requests',query:'?mode=fixture',method:'POST',body:'fixture body',direct:'direct-fixture',legacy:null,csrf:'fixture-csrf',cookie:'fixture=synthetic',vercel:null,edge:null});
 assert.notEqual(data.forwarded,'spoofed');assert.notEqual(data.cf,'203.0.113.99');
 const legacy=await fetch(new URL('/api/v1/integrations/platform/vehicle-bookings',origin),{method:'POST',headers:{'x-platform-signature':'legacy-fixture','x-vehicle-services-signature':'unrelated'}});
 const legacyData=await legacy.json();assert.equal(legacyData.legacy,'legacy-fixture');assert.equal(legacyData.direct,null);
 const redirect=await fetch(new URL('/api/v1/auth/oidc/start',origin),{method:'POST',redirect:'manual'});
 assert.equal(redirect.status,302);assert.equal(redirect.headers.get('location'),'https://auth.example.invalid/synthetic');
 assert.equal(redirect.headers.getSetCookie().length,2);
 assert.equal((await fetch(new URL('/unexpected',origin))).status,404);
 console.log('Workerd private local VMMS_API binding passed actual loopback routes, source isolation, spoof stripping and manual redirect/cookies. No production edge-token contract was simulated.');
}finally{await mf.dispose();}
