// Run only against a disposable, empty loopback PostgreSQL cluster.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const env=process.env;
assert.equal(env.VMMS_EMPLOYEE_STAGE_DISPOSABLE,'yes');
const ownerUrl=new URL(env.VMMS_EMPLOYEE_STAGE_TEST_OWNER_URL);
assert.equal(ownerUrl.hostname,'127.0.0.1');assert.equal(ownerUrl.pathname,'/synthetic');
const {Miniflare}=createRequire(resolve(env.VMMS_MINIFLARE_PACKAGE))('miniflare');
const pg=createRequire(resolve('apps/api/package.json'))('pg');
const owner=new pg.Pool({connectionString:ownerUrl.toString()});
const stageUrl=new URL(ownerUrl);stageUrl.pathname='/raymond_gray_vmms_employee_stage';
const db=new pg.Pool({connectionString:stageUrl.toString()});
let mf;
try{
 assert.equal((await owner.query("SELECT count(*)::int n FROM pg_database WHERE datname='raymond_gray_vmms_employee_stage'")).rows[0].n,0);
 await owner.query("CREATE ROLE vmms_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS");
 await owner.query('CREATE DATABASE raymond_gray_vmms_employee_stage');
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
 for(const file of files){
  try{await db.query(await readFile(new URL(file,dir),'utf8'));}catch(e){throw Error('Migration '+file,{cause:e});}
 }
 await db.query('CREATE TABLE schema_migrations(name text PRIMARY KEY)');
 for(const file of files)await db.query('INSERT INTO schema_migrations(name) VALUES($1)',[file]);
 const password='synthetic-stage-only-password';
 await db.query("CREATE ROLE vmms_employee_stage_worker LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD 'synthetic-stage-only-password'");
 await db.query('GRANT vmms_staff_account_worker TO vmms_employee_stage_worker');
 await db.query('GRANT SELECT ON schema_migrations TO vmms_employee_stage_worker');
 await db.query('CREATE SCHEMA employee_stage_proof');
 await db.query('CREATE TABLE employee_stage_proof.attempts(request_id uuid PRIMARY KEY, attempted_at timestamptz NOT NULL DEFAULT now())');
 await db.query('GRANT USAGE ON SCHEMA employee_stage_proof TO vmms_employee_stage_worker');
 await db.query('GRANT INSERT ON employee_stage_proof.attempts TO vmms_employee_stage_worker');
 const org=randomUUID(),site=randomUUID(),actor=randomUUID(),request=randomUUID();
 await db.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic']);
 await db.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'SYN','Synthetic']);
 await db.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[actor,'synthetic','synthetic']);
 await db.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-account-provisioning')",[request,org,site]);
 await db.query(`INSERT INTO staff_account_provisioning_requests(id,organisation_id,site_id,email,display_name,site_access,requested_by)
  VALUES($1,$2,$3,'head@example.test','Synthetic Head','write-enabled',$4)`,[request,org,site,actor]);
 const workerUrl=new URL(stageUrl);workerUrl.username='vmms_employee_stage_worker';workerUrl.password=password;
 const bundle=await readFile(env.VMMS_EMPLOYEE_STAGE_FIXTURE_BUNDLE,'utf8');
 const manifest={mainModule:'fixture.js',modulesRoot:process.cwd(),modules:{'fixture.js':{type:'esm',contents:bundle}}};
 const txt=value=>({type:'text',value});
 const authCode=`let claims=0,logins=0;
 export default {async fetch(req){
  const u=new URL(req.url),issuer='https://raymond-gray-auth-staging.mazisiparkes.workers.dev/api/auth';
  if(u.pathname==='/fixture-status')return Response.json({claims,logins});
  if(req.headers.get('x-rg-staging-token')!=='synthetic-gate')return new Response('',{status:403});
  if(u.pathname==='/api/auth/oauth2/token'){
   const f=new URLSearchParams(await req.text());
   if(f.get('scope')!=='employee.invitations'||f.get('resource')!=='https://raymond-gray-auth-staging.mazisiparkes.workers.dev/internal/v1/vmms/invitations'||f.get('client_secret')!=='s'.repeat(64))return new Response('',{status:403});
   return Response.json({access_token:'synthetic-token',token_type:'Bearer'});
  }
  if(u.pathname.endsWith('/synthetic-inbox')){
   if(req.headers.get('authorization')!=='Bearer synthetic-token')return new Response('',{status:403});
   return Response.json({email:'head@example.test',token:'t'.repeat(43)});
  }
  if(u.pathname==='/api/auth/sign-in/email'){
   const b=await req.json();if(b.email!=='head@example.test'||b.password!=='p'.repeat(64))return new Response('',{status:403});
   logins++;return Response.json({twoFactorRedirect:logins>1},{headers:{'set-cookie':logins>1?'session=pending; Secure; HttpOnly':'session=initial; Secure; HttpOnly'}});
  }
  if(u.pathname==='/api/auth/two-factor/enable'){
   if(req.headers.get('cookie')!=='session=initial')return new Response('',{status:403});
   return Response.json({totpURI:'otpauth://totp/Synthetic?secret=JBSWY3DPEHPK3PXP'});
  }
  if(u.pathname==='/api/auth/two-factor/verify-totp'){
   const b=await req.json(),cookie=req.headers.get('cookie');
   if(!/^\\d{6}$/.test(b.code)||!['session=initial','session=pending'].includes(cookie))return new Response('',{status:403});
   return Response.json({ok:true},{headers:{'set-cookie':'session=verified; Secure; HttpOnly'}});
  }
  if(u.pathname.startsWith('/employee-invitations/')&&u.pathname.endsWith('/claim')){
   const b=await req.json();
   if(req.headers.get('cookie')!=='session=verified'||b.consent!==true||b.token!=='t'.repeat(43))return new Response('',{status:403});
   claims++;return Response.json({state:'enrolled'});
  }
  if(u.pathname==='/api/auth/sign-out')return Response.json({ok:true});
  if(req.headers.get('authorization')!=='Bearer synthetic-token')return new Response('',{status:403});
  const body=req.method==='POST'?await req.json():null;
  if(body&&body.email!=='head@example.test')return new Response('',{status:400});
  const operationId=body?.operationId??u.pathname.split('/').at(-1);
  return Response.json({operationId,state:body?'invitation_sent':'enrolled',expiresAt:'2030-01-01T00:00:00Z',resendCount:0,
    ...(!body?{identity:{issuer,subject:'synthetic-subject'}}:{})});
 }}`;
 const authManifest={mainModule:'auth.js',modulesRoot:process.cwd(),modules:{'auth.js':{type:'esm',contents:authCode}}};
 mf=new Miniflare({host:'127.0.0.1',port:0,workers:[
  {config:{name:'employee-fixture',manifest,compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],env:{
    EMPLOYEE_STAGE_DB:{type:'hyperdrive',id:'00000000000000000000000000000000',dev:{remote:false,connectionString:workerUrl.toString()}},
    AUTH_EMPLOYEE_STAGE:{type:'worker',worker:'synthetic-auth'},VMMS_EMPLOYEE_STAGE_ENABLED:txt('synthetic-only'),
    VMMS_EMPLOYEE_STAGE_CLIENT_ID:txt('synthetic-client'),VMMS_EMPLOYEE_STAGE_CLIENT_SECRET:txt('s'.repeat(64)),
    AUTH_STAGING_ACCESS_TOKEN:txt('synthetic-gate'),
    VMMS_EMPLOYEE_STAGE_PROOF_REQUEST:txt(request),VMMS_EMPLOYEE_STAGE_PROOF_EMAIL:txt('head@example.test'),
    VMMS_EMPLOYEE_STAGE_SYNTHETIC_PASSWORD:txt('p'.repeat(64))}}},
  {config:{name:'synthetic-auth',manifest:authManifest,compatibilityDate:'2026-12-23'}},
  {config:{name:'disabled-fixture',manifest,compatibilityDate:'2026-12-23',compatibilityFlags:['nodejs_compat'],
    env:{VMMS_EMPLOYEE_STAGE_ENABLED:txt('disabled')}}}
 ]});
 await mf.ready;const worker=await mf.getWorker('employee-fixture');
 const disabled=await mf.getWorker('disabled-fixture');
 assert.equal((await disabled.fetch('https://local.example/run')).status,503);
 const run=()=>worker.fetch('https://local.example/run');
 assert.equal((await run()).status,200);
 assert.equal((await db.query('SELECT state FROM staff_account_provisioning_requests WHERE id=$1',[request])).rows[0].state,'invitation-issued');
 assert.equal((await db.query('SELECT subject FROM staff_verified_enrollments WHERE request_id=$1',[request])).rows[0].subject,'synthetic-subject');
 assert.equal((await db.query('SELECT count(*)::int n FROM staff_role_placements WHERE staff_user_id=$1',[actor])).rows[0].n,0);
 assert.equal((await db.query('SELECT count(*)::int n FROM employee_stage_proof.attempts WHERE request_id=$1',[request])).rows[0].n,1);
 assert.equal((await run()).status,200);
 const auth=await mf.getWorker('synthetic-auth');
 assert.deepEqual(await (await auth.fetch('https://local.example/fixture-status')).json(),{claims:1,logins:2});

 console.log('PASS local Workerd + disposable PG + synthetic Auth service binding: token, invitation, verified enrollment');
}finally{await mf?.dispose();await db.end();await owner.end();}
