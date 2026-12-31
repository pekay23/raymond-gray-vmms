// Disposable loopback PostgreSQL and local Workerd only. No hosted resources.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
assert.equal(process.env.VMMS_REALM_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_REALM_STAGE_TEST_OWNER_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms_employee_stage');
const require=createRequire(resolve('apps/api/package.json')),pg=require('pg');
const {Miniflare}=createRequire(resolve(process.env.VMMS_MINIFLARE_PACKAGE))('miniflare');
const {generateKeyPair,exportJWK,SignJWT}=await import(pathToFileURL(require.resolve('jose')).href);
const owner=new pg.Pool({connectionString:url.toString()});
let mf;
try{
 const empty=(await owner.query("SELECT current_database() db,(SELECT count(*)::int FROM pg_tables WHERE schemaname='public') n")).rows[0];
 assert.deepEqual(empty,{db:'raymond_gray_vmms_employee_stage',n:0});
 await owner.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime') THEN CREATE ROLE vmms_runtime LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS; END IF; END $$");
 await owner.query('CREATE ROLE vmms_employee_stage_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&n<='402_scoped_staff_realm_revocation.sql').sort();
 for(const file of files){
  const c=await owner.connect();
  try{await c.query('BEGIN');await c.query(await readFile(new URL(file,dir),'utf8'));await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error('Migration '+file,{cause:e});}finally{c.release();}
 }
 await owner.query('GRANT EXECUTE ON FUNCTION public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text) TO vmms_employee_stage_worker');
 const issuer='https://raymond-gray-auth-staging.mazisiparkes.workers.dev/api/auth';
 const client='rg-vmms-employee-pilot-oidc-v1',realm='rg-vmms-employee-pilot',subject='rg-employee-pilot-head-7dfd58ac';
 const hash=s=>createHash('sha256').update(s).digest('hex'),user=randomUUID();
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[user,'synthetic','synthetic']);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,subject,user]);
 const session=async(token,version)=>{
  await owner.query('SELECT public.create_staff_session($1,$2,$3,$4,$5,NULL,now())',[hash(token),user,issuer,client,hash(subject)]);
  assert.equal((await owner.query('SELECT public.bind_staff_session_realm_version($1,$2,$3) bound',[hash(token),realm,version])).rows[0].bound,true);
 };
 await session('old',1);
 const keys=await generateKeyPair('EdDSA',{extractable:true}),jwk={...await exportJWK(keys.publicKey),kid:'synthetic-ed',alg:'EdDSA',use:'sig'};
 const now=Math.floor(Date.now()/1000);
 const sign=async changes=>new SignJWT({iss:issuer,aud:client,sub:subject,iat:now,exp:now+120,jti:'synthetic-event',
  events:{'http://schemas.openid.net/event/backchannel-logout':{}},rg_realm_id:realm,
  rg_membership_version:2,rg_revoked_at:now-1,rg_membership_status:'suspended',...changes})
  .setProtectedHeader({alg:'EdDSA',typ:'logout+jwt',kid:'synthetic-ed'}).sign(keys.privateKey);
 const manifest=async(path,name)=>({mainModule:name,modulesRoot:process.cwd(),modules:{[name]:{type:'esm',contents:await readFile(path,'utf8')}}});
 const workerManifest=await manifest(process.env.VMMS_REALM_WORKER_BUNDLE,'worker.js');
 const authCode=`export default {async fetch(r){if(r.headers.get('x-rg-staging-token')!=='synthetic-gate')return new Response(null,{status:403});
 const u=new URL(r.url);
 if(u.pathname.endsWith('/oauth2/token')){const f=new URLSearchParams(await r.text());
  if(f.get('client_id')!=='rg-vmms-membership-read-pilot-v1'||f.get('client_secret')!=='s'.repeat(64)||
   f.get('scope')!=='realm.membership.read'||f.get('resource')!=='https://raymond-gray-auth-staging.mazisiparkes.workers.dev/internal/v1/realm-memberships/check')return new Response(null,{status:403});
  return Response.json({access_token:'synthetic-token',token_type:'Bearer',expires_in:120});}
 if(u.pathname==='/internal/v1/realm-memberships/check'){
  if(r.headers.get('authorization')!=='Bearer synthetic-token')return new Response(null,{status:403});
  const b=await r.json();return Response.json({issuer:${JSON.stringify(issuer)},client_id:${JSON.stringify(client)},
    realm_id:${JSON.stringify(realm)},subject:b.subject,status:'suspended',version:2,revoked_at:${now-1}});}
 if(u.pathname.endsWith('/jwks'))return Response.json({keys:[${JSON.stringify(jwk)}]});
 if(u.pathname.endsWith('/.well-known/openid-configuration'))return Response.json({issuer:${JSON.stringify(issuer)},jwks_uri:${JSON.stringify(issuer+'/jwks')}});
 return new Response(null,{status:404});}}`;
 const authManifest={mainModule:'auth.js',modulesRoot:process.cwd(),modules:{'auth.js':{type:'esm',contents:authCode}}};
 const workerUrl=new URL(url);workerUrl.username='vmms_employee_stage_worker';workerUrl.password='synthetic-only-password';
 const txt=value=>({type:'text',value});
 const env={EMPLOYEE_STAGE_DB:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:workerUrl.toString()}},
  AUTH_EMPLOYEE_STAGE:{type:'worker',worker:'auth'},AUTH_STAGING_ACCESS_TOKEN:txt('synthetic-gate'),VMMS_REALM_STAGE_CLIENT_SECRET:txt('s'.repeat(64)),
  VMMS_REALM_STAGE_ENABLED:txt('synthetic-only'),VMMS_REALM_STAGE_UNTIL:txt(new Date(Date.now()+300000).toISOString())};
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[
  {config:{name:'receiver',manifest:workerManifest,compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env}},
  {config:{name:'disabled',manifest:workerManifest,compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env:{...env,VMMS_REALM_STAGE_ENABLED:txt('disabled')}}},
  {config:{name:'auth',manifest:authManifest,compatibilityDate:'2026-12-23'}}
 ]});
 await mf.ready;const worker=await mf.getWorker('receiver'),disabled=await mf.getWorker('disabled');
 const target='https://raymond-gray-vmms-employee-stage.workers.dev/api/v1/auth/oidc/backchannel-logout';
 const send=(w,t,path=target)=>w.fetch(path,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({logout_token:t}).toString()});
 const token=await sign({});
 assert.equal((await send(disabled,token)).status,404);
 assert.equal((await send(worker,token,target+'?extra=1')).status,404);
 assert.equal((await send(worker,await sign({aud:'other'}))).status,400);
 assert.equal((await send(worker,await sign({sub:'other-synthetic-subject'}))).status,400);
 assert.equal((await send(worker,await sign({rg_realm_id:'other'}))).status,400);
 assert.equal((await send(worker,token)).status,204);
 const exists=async t=>(await owner.query('SELECT count(*)::int n FROM staff_sessions WHERE token_hash=$1',[hash(t)])).rows[0].n;
 assert.equal(await exists('old'),0);
 await session('regrant',3);
 assert.equal((await send(worker,token)).status,204);assert.equal(await exists('regrant'),1);
 console.log('PASS private Workerd receiver, signed JWKS, restricted PG grants, disabled gate, wrong audience/realm, replay and regrant');
}finally{await mf?.dispose();await owner.end();}
