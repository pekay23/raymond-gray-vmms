import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { SharedAuthProvisioningClient } from '../src/shared-auth-provisioning-client.js';

test('role-free invitation contract, explicit actions, verified identity and closed states',async()=>{
 const id=randomUUID(), actionId=randomUUID(), issuer='https://auth.example.test/api/auth';
 let state='queued', identity:unknown;
 const requests:{path:string;method:string;key:string|null;body:unknown}[]=[];
 const client=new SharedAuthProvisioningClient({endpoint:'https://auth.example.test',identityIssuer:issuer,accessToken:async()=>'synthetic',
  fetch:async(input,init)=>{
   const h=new Headers(init?.headers);
   assert.equal(h.get('authorization'),'Bearer synthetic');
   requests.push({path:new URL(String(input)).pathname,method:init?.method??'GET',key:h.get('idempotency-key'),body:init?.body?JSON.parse(String(init.body)):null});
   return Response.json({operationId:id,state,expiresAt:'2030-01-01T00:00:00.000Z',resendCount:0,...(identity?{identity}:{})});
  }});
 const input={operationId:id,email:'employee@example.test',displayName:'Synthetic Employee'};
 assert.equal((await client.createInvitation(input)).kind,'pending');
 state='delivery_uncertain';
 assert.equal((await client.createInvitation(input)).kind,'invitation-issued');
 assert.equal((await client.readEnrollment(id)).state,'delivery_uncertain');
 await client.resendInvitation(id,actionId);
 await client.cancelInvitation(id,actionId);
 assert.deepEqual(requests[0],{path:'/internal/v1/vmms/invitations',method:'POST',key:id,body:input});
 assert.deepEqual(requests[3],{path:'/internal/v1/vmms/invitations/'+id+'/resend',method:'POST',key:actionId,body:null});
 assert.equal(requests[4]?.path,'/internal/v1/vmms/invitations/'+id+'/cancel');
 state='cancelled';assert.equal((await client.readEnrollment(id)).state,'failed');
 state='enrolled';identity={issuer:'https://wrong.example.test',subject:'subject'};
 await assert.rejects(()=>client.readEnrollment(id));
 identity={issuer,subject:'subject'};
 assert.deepEqual((await client.readEnrollment(id)).identity,identity);
 state='invitation_sent';await assert.rejects(()=>client.readEnrollment(id));
});
