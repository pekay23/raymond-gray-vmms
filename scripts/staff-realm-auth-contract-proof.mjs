// Synthetic cross-application proof. Run with tsx and an isolated Auth checkout.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {StaffRealmGuard} from '../apps/api/src/staff-realm.ts';
import {verifyBackchannelLogout} from '../apps/api/src/oidc-logout.ts';

assert.ok(process.env.VMMS_AUTH_FIXTURE_ROOT,'Provide the isolated Auth checkout root.');
const root=resolve(process.env.VMMS_AUTH_FIXTURE_ROOT,'identity/beta-evaluation');
const load=specifier=>import(pathToFileURL(requireFrom.resolve(specifier)).href);
const requireFrom=createRequire(resolve(root,'package.json'));
const {PGlite}=await load('@electric-sql/pglite');
const {PGLiteSocketServer}=await load('@electric-sql/pglite-socket');
const {signJWT}=await load('better-auth/plugins');
const local=name=>import(pathToFileURL(resolve(root,name)).href);
const {createEvaluationAuth}=await local('auth.mjs');
const {createManagedHandler}=await local('handler.mjs');
const {createScopedRealmLogout,scopedRealmConfig}=await local('scoped-realm-logout.mjs');
const portServer=createServer();
await new Promise((ok,fail)=>portServer.once('error',fail).listen(0,'127.0.0.1',ok));
const port=portServer.address().port;
await new Promise(ok=>portServer.close(ok));
const db=new PGlite(),socket=new PGLiteSocketServer({db,host:'127.0.0.1',port});
const query=async(sql,params)=>{const r=await db.query(sql,params);return {...r,rowCount:r.rows.length||r.affectedRows||0};};
const pool={query,connect:async()=>({query,release(){}})};
let auth,started=false;
try {
 await db.exec('create role raymond_auth_managed_runtime');
 for(const file of ['000_better_auth_schema.sql','001_auth_step_up_attempts.sql','002_identity_control_plane.sql',
  '003_audit_lookup_purpose.sql','004_client_operations.sql','005_oauth_provider_fields.sql',
  '006_central_identity_suspension.sql','007_durable_auth_rate_limit.sql','008_scoped_realm_logout.sql'])
  await db.exec(await readFile(resolve(root,'migrations',file),'utf8'));
 await socket.start();started=true;
 const service=createEvaluationAuth({IDENTITY_EVALUATION_DATABASE_URL:'postgresql://synthetic:synthetic@127.0.0.1:'+port+'/identity_evaluation'},{includeOAuth:false,requireMfa:true});
 auth=service;
 const context=await service.auth.$context;
 const origin='https://auth.example.test';
 const config=scopedRealmConfig({realmId:'realm-vmms',clientId:'client-vmms',serviceClientId:'svc-vmms',
  backchannelUri:'https://vmms.example.test/api/v1/auth/oidc/backchannel-logout'},origin);
 await query(`insert into "user"(id,name,email,"emailVerified",banned,"twoFactorEnabled") values
  ('admin','Admin','admin@example.test',true,false,true),('target','Target','target@example.test',true,false,true)`);
 await query(`insert into "managedRealm"(id,slug,name,status,"createdBy") values
  ('realm-vmms','vmms','VMMS','active','admin'),('realm-other','other','Other','active','admin')`);
 await query(`insert into "oauthClient"(id,"clientId","subjectType",disabled,"redirectUris","backchannelLogoutUri","backchannelLogoutSessionRequired",
  "tokenEndpointAuthMethod","grantTypes","clientCredentialsScopes") values
  ('c1','client-vmms','public',false,'[]',$1,false,'none','["authorization_code"]','[]'),
  ('c3','svc-vmms','public',false,'[]',null,false,'client_secret_post','["client_credentials"]','["realm.membership.read"]')`,[config.backchannelUri]);
 await query(`insert into "managedRealmClient"("realmId","clientId","createdBy") values ('realm-vmms','client-vmms','admin')`);
 await query(`insert into "managedRealmMembership"("realmId","userId","createdBy") values
  ('realm-vmms','target','admin'),('realm-other','target','admin')`);
 await query(`insert into session(id,token,"userId","expiresAt","twoFactorVerified","updatedAt") values
  ('s1','shared','target',now()+interval '1 hour',true,now())`);
 const jwks=await (await service.auth.handler(new Request(service.origin+'/api/auth/jwks'))).json();
 let delivered=0,failDelivery=true;
 const verifierConfig={OIDC_ISSUER:config.issuer,OIDC_CLIENT_ID:config.clientId,NODE_ENV:'test',
  VMMS_AUTH_REALM_REQUIRED:true,VMMS_AUTH_REALM_ID:config.realmId};
 const issuerFetch=async input=>new URL(input).pathname.endsWith('/jwks')?Response.json(jwks):
   Response.json({issuer:config.issuer,jwks_uri:config.issuer+'/jwks'});
 const scoped=createScopedRealmLogout({pool,auth:service.auth,config,fetcher:async(url,options)=>{
  assert.equal(url,config.backchannelUri);delivered++;
  const event=await verifyBackchannelLogout(options.body.get('logout_token'),verifierConfig,issuerFetch);
  assert.equal(event.subject,'target');assert.equal(event.realmRevocation.realmId,config.realmId);
  assert.equal(event.realmRevocation.version,2);
  return new Response(null,{status:failDelivery?503:204});
 }});
 const handler=createManagedHandler({auth:{...service.auth,$context:service.auth.$context,
  api:{getSession:async()=>({user:{id:'admin',email:'admin@example.test',emailVerified:true,twoFactorEnabled:true},
   session:{twoFactorVerified:true,twoFactorVerifiedAt:new Date()}})}},pool,origin,ownerEmail:'admin@example.test',scopedRealmLogout:scoped});
 const membership=action=>handler(new Request(origin+'/api/auth/managed/admin/memberships',{method:'POST',
  headers:{origin,'content-type':'application/json'},body:JSON.stringify({realmId:config.realmId,userId:'target',action})}));
 const guard=new StaffRealmGuard({...verifierConfig,VMMS_AUTH_REALM_CLIENT_ID:config.serviceClientId,
  VMMS_AUTH_REALM_CLIENT_SECRET:'s'.repeat(64)},async(input,init)=>{
  const url=new URL(input);
  if(url.pathname==='/api/auth/oauth2/token'){
   const form=new URLSearchParams(init.body);
   assert.equal(form.get('resource'),config.audience);assert.equal(form.get('scope'),'realm.membership.read');
   const now=Math.floor(Date.now()/1000);
   const token=await signJWT({context},{header:{typ:'at+jwt'},payload:{iss:config.issuer,aud:config.audience,
    sub:config.serviceClientId,client_id:config.serviceClientId,scope:'realm.membership.read',iat:now,exp:now+120}});
   return Response.json({access_token:token,token_type:'Bearer',expires_in:120});
  }
  return scoped.checkRequest(new Request(url,init));
 });
 assert.equal((await guard.check('target')).version,1);
 assert.equal((await membership('revoke')).status,200);
 assert.equal((await guard.check('target')).status,'suspended');
 await scoped.drain();assert.equal(delivered,1);
 failDelivery=false;await query('update "managedRealmLogoutOutbox" set "nextAttemptAt"=now()');
 await scoped.drain();assert.equal(delivered,2);
 assert.equal((await membership('grant')).status,200);
 const active=await guard.check('target');assert.equal(active.version,3);assert.ok(active.revoked_at);
 await assert.rejects(guard.forLogin('target',active.revoked_at));
 assert.equal((await query('select count(*)::int n from session')).rows[0].n,1);
 assert.equal((await query(`select status from "managedRealmMembership" where "realmId"='realm-other'`)).rows[0].status,'active');
 console.log('PASS actual Better Auth signed logout, retry, VMMS verification, scoped status, regrant cutoff and shared-session isolation');
} finally {
 if(auth)await auth.close();
 if(started)await socket.stop();
 await db.close();
}
