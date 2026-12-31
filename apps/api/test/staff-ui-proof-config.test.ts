import test from 'node:test';
import assert from 'node:assert/strict';
import {staffUiProof as p,staffUiProofConfig,staffUiProofPath,syntheticOidcProvider} from '../src/staff-ui-proof-config.js';
import type {OidcProvider} from '../src/oidc-client.js';

const now=Date.now();
const env={STAFF_UI_PROOF_ENABLED:'synthetic-only',STAFF_UI_PROOF_FROM:new Date(now-1000).toISOString(),
 STAFF_UI_PROOF_UNTIL:new Date(now+60000).toISOString(),SESSION_SECRET:'s'.repeat(40),
 OIDC_CLIENT_SECRET:'o'.repeat(40),REALM_CLIENT_SECRET:'r'.repeat(40),AUTH_STAGING_ACCESS_TOKEN:'a'.repeat(40),
 EMPLOYEE_STAGE_DB:{connectionString:'postgres://synthetic@localhost/'+p.database},
 AUTH_STAGE:{async fetch(){return new Response();}},ASSETS:{async fetch(){return new Response();}}};

test('synthetic UI is closed by default, bounded and requires all protected bindings',()=>{
 assert.throws(()=>staffUiProofConfig({}));
 assert.throws(()=>staffUiProofConfig({...env,STAFF_UI_PROOF_UNTIL:new Date(now+31*60000).toISOString()},now));
 assert.throws(()=>staffUiProofConfig(env,now+60001));
 assert.throws(()=>staffUiProofConfig({...env,REALM_CLIENT_SECRET:''},now));
 const config=staffUiProofConfig(env,now);
 assert.equal(config.VMMS_DEPLOYMENT_STAGE,'staging');
 assert.equal(config.VMMS_AUTH_REALM_REQUIRED,true);
 assert.equal(config.OIDC_REQUIRE_MFA_ASSURANCE,true);
 assert.equal(config.OIDC_CALLBACK_URL,p.origin+'/api/v1/auth/oidc/callback');
});

test('only fixed origin, site and intended methods reach the API',()=>{
 const route=(path:string,method='GET')=>staffUiProofPath(new Request(p.origin+path,{method}));
 assert.equal(route('/'),'asset');
 assert.equal(route('/api/v1/session'),'api');
 assert.equal(route('/api/v1/session','POST'),'deny');
 assert.equal(route('/api/v1/sites/'+p.site+'/staff/test-role-switch','POST'),'api');
 assert.equal(route('/api/v1/sites/'+p.site+'/vehicle-payroll/periods','POST'),'deny');
 assert.equal(route('/api/v1/sites/00000000-0000-0000-0000-000000000000/staff/organogram'),'deny');
 assert.equal(staffUiProofPath(new Request('https://example.org/')),'deny');
 assert.equal(route('/api'),'deny');
});

test('verified OIDC subject must match the synthetic allowlist and exact issuer',async()=>{
 let subject:string=p.subjects[0],issuer:string=p.issuer;
 const provider:OidcProvider={async createAuthorizationUrl(){return new URL(p.origin);},
  async createLogoutUrl(){return new URL(p.origin);},async exchangeAuthorizationCode(){return {subject,issuer,issuedAt:1};}};
 const wrapped=syntheticOidcProvider(provider);
 const input={state:'s',nonce:'n',codeVerifier:'v',callbackUrl:new URL(p.origin)};
 assert.equal((await wrapped.exchangeAuthorizationCode(input)).subject,subject);
 subject='unrelated';await assert.rejects(wrapped.exchangeAuthorizationCode(input));
 subject=p.subjects[0];issuer='https://other.example/api/auth';await assert.rejects(wrapped.exchangeAuthorizationCode(input));
});
