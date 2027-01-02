import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Config} from '../src/config.js';
import {StaffRealmGuard,checkStaffRealmSession} from '../src/staff-realm.js';
import type {Database} from '../src/db.js';

const config={
  OIDC_ISSUER:'https://auth.example.test/api/auth',OIDC_CLIENT_ID:'vmms-client',
  VMMS_AUTH_REALM_REQUIRED:true,VMMS_AUTH_REALM_ID:'vmms-realm',
  VMMS_AUTH_REALM_CLIENT_ID:'vmms-service',VMMS_AUTH_REALM_CLIENT_SECRET:'s'.repeat(64),
} as Config;

test('realm checks use scoped service credentials, validate identity and fail closed',async()=>{
  const now=Math.floor(Date.now()/1000);
  let state={issuer:config.OIDC_ISSUER,client_id:'vmms-client',realm_id:'vmms-realm',subject:'subject',
    status:'active',version:3,revoked_at:now-20 as number|null};
  let tokens=0,checks=0,outage=false;
  const fetcher:typeof fetch=async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:input.toString());
    if(url.pathname==='/api/auth/oauth2/token'){
      tokens++;
      const body=new URLSearchParams(init?.body as URLSearchParams);
      assert.equal(body.get('grant_type'),'client_credentials');
      assert.equal(body.get('scope'),'realm.membership.read');
      assert.equal(body.get('resource'),'https://auth.example.test/internal/v1/realm-memberships/check');
      assert.equal(body.get('client_id'),'vmms-service');
      return Response.json({access_token:'synthetic-token',token_type:'Bearer',expires_in:300});
    }
    assert.equal(url.pathname,'/internal/v1/realm-memberships/check');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer synthetic-token');
    assert.deepEqual(JSON.parse(init?.body as string),{subject:'subject'});checks++;
    return outage?new Response(null,{status:503}):Response.json(state);
  };
  const guard=new StaffRealmGuard(config,fetcher);
  assert.equal(await guard.forLogin('subject',now),3);
  await assert.rejects(guard.forLogin('subject',now-20),/fresh sign-in/);
  state={...state,status:'suspended',version:4};
  await assert.rejects(guard.forLogin('subject',now),/fresh sign-in/);
  state={...state,status:'active',version:5,realm_id:'other'};
  await assert.rejects(guard.check('subject'),/temporarily unavailable/);
  state={...state,realm_id:'vmms-realm',subject:'other'};
  await assert.rejects(guard.check('subject'),/temporarily unavailable/);
  outage=true;
  await assert.rejects(guard.check('subject'),/temporarily unavailable/);
  assert.equal(tokens,1);assert.equal(checks,6);
});

test('session version and realm must match current membership, with local-only revocation',async()=>{
  let revoked=0;
  const pool={query:async(sql:string)=>sql.includes('realm_context')?
    {rows:[{issuer:config.OIDC_ISSUER,client_id:'vmms-client',realm_id:'vmms-realm',subject:'subject',version:'1'}]}:
    (revoked++,{rows:[]})} as unknown as Database;
  const guard={check:async()=>({issuer:config.OIDC_ISSUER,client_id:'vmms-client',realm_id:'vmms-realm',
    subject:'subject',status:'active',version:3,revoked_at:100})} as unknown as StaffRealmGuard;
  assert.equal(await checkStaffRealmSession(pool,'hash',guard),false);
  assert.equal(revoked,1);
});
