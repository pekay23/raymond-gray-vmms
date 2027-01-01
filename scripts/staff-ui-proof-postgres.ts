import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import type {Pool} from 'pg';
import {requireOrphanRole,requireNoRoleConnections} from './staff-ui-proof-recovery-guards.mjs';
import {readRoleSwitch,switchStaffRole,readSiteOrganogram,assignExistingRole} from '../apps/api/src/workforce.js';
import {staffUiProof as f} from '../apps/api/src/staff-ui-proof-config.js';
import {changeStaffUiFixture,fixtureOrg as org,fixtureAdmin as admin} from './staff-ui-proof-fixture.js';
import {requestStaffAccountProvisioning} from '../apps/api/src/staff-account-admin.js';
import {cancelStaffUiProofInvitation,processStaffUiProofInvitations} from '../apps/api/src/staff-ui-proof-invitations.js';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
/** Called only from the disposable full-ledger fixture. Never accepts hosted URLs. */
export async function proveStaffUiDatabase(owner:Pool,base:string) {
 const url=new URL(base);
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms_employee_stage');
 const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg') as typeof import('pg');
 // Model a pre-existing non-inherited membership from a
 // different grantor. The grant and retirement must preserve it.
 await owner.query(`CREATE ROLE ui_proof_membership_grantor NOLOGIN;
  GRANT vmms_identity_function_owner TO ui_proof_membership_grantor WITH ADMIN TRUE;
  GRANT vmms_identity_function_owner TO vmms_staging_owner
    WITH ADMIN FALSE, INHERIT FALSE, SET FALSE GRANTED BY ui_proof_membership_grantor`);
 const membershipSql=`SELECT grantor,admin_option,inherit_option,set_option FROM pg_auth_members
  WHERE roleid='vmms_identity_function_owner'::regrole AND member='vmms_staging_owner'::regrole
  ORDER BY grantor`;
 const membershipBefore=(await owner.query(membershipSql)).rows;
 await owner.query('CREATE ROLE vmms_staff_ui_proof_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS');
 // The recovery guard must recognize only the role created by this exact bootstrap.
 const bootstrapSha='a'.repeat(40);
 await owner.query("COMMENT ON ROLE vmms_staff_ui_proof_worker IS 'vmms-ui-proof-bootstrap:"+bootstrapSha+"'");
 await requireOrphanRole(owner,bootstrapSha);
 await assert.rejects(requireOrphanRole(owner,'b'.repeat(40)));
 await owner.query('ALTER ROLE vmms_staff_ui_proof_worker CREATEDB');
 await assert.rejects(requireOrphanRole(owner,bootstrapSha));
 await owner.query('ALTER ROLE vmms_staff_ui_proof_worker NOCREATEDB');
 const probeUrl=new URL(base);probeUrl.username=f.role;
 const probe=new pg.Client({connectionString:probeUrl.toString()});
 await probe.connect();
 try{await assert.rejects(requireNoRoleConnections(owner));}finally{await probe.end();}
 await requireNoRoleConnections(owner);
 // A checksum change or extra migration must block orphan recovery.
 const ledgerRow=(await owner.query('SELECT name,sha256 FROM schema_migrations ORDER BY name LIMIT 1')).rows[0];
 await owner.query('UPDATE schema_migrations SET sha256=$1 WHERE name=$2',['0'.repeat(64),ledgerRow.name]);
 try{await assert.rejects(requireOrphanRole(owner,bootstrapSha));}
 finally{await owner.query('UPDATE schema_migrations SET sha256=$1 WHERE name=$2',[ledgerRow.sha256,ledgerRow.name]);}
 await owner.query(await readFile(new URL('./sql/staff-ui-proof-restricted-grants.sql',import.meta.url),'utf8'));
 await owner.query(await readFile(new URL('./sql/staff-ui-proof-queue-guard.sql',import.meta.url),'utf8'));
 const runtimeUrl=new URL(base);runtimeUrl.username=f.role;
 const runtime=new pg.Pool({connectionString:runtimeUrl.toString()});
 const scope={organisationId:org,siteId:f.site,actorId:admin};
 try {
  await changeStaffUiFixture(owner,'check');
  assert.equal((await owner.query('SELECT 1 FROM organisations WHERE id=$1',[org])).rowCount,0);
  await changeStaffUiFixture(owner,'retire');
  assert.equal((await owner.query('SELECT 1 FROM organisations WHERE id=$1',[org])).rowCount,0);
  await changeStaffUiFixture(owner,'seed');
  await assignExistingRole(runtime,scope,randomUUID(),{staffUserId:f.switchUser,roleCode:'head-service-centre',
    reportsToPlacementId:null,expectedVersion:0,reason:'Synthetic independent Head appointment'});
  const acl=(await runtime.query(`SELECT
   NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') no_password,
   NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE') ledger_readonly,
   NOT has_table_privilege(current_user,'public.staff_authority_grants','INSERT,UPDATE,DELETE') no_grants,
   NOT has_schema_privilege(current_user,'public','CREATE') no_create`)).rows[0];
  assert.ok(Object.values(acl).every(v=>v===true));
  await assert.rejects(runtime.query('SELECT password_hash FROM staff_users'));
  const headSession=hash('synthetic-head-session');
  await runtime.query('SELECT public.create_staff_session($1,$2,$3,$4,$5,NULL,now())',
    [headSession,f.switchUser,f.issuer,f.client,hash(f.subjects[1])]);
  assert.equal((await runtime.query('SELECT * FROM public.current_staff_site_access($1,$2)',[headSession,f.site])).rowCount,1);
  const initial=await readRoleSwitch(runtime,scope,f.switchUser);
  assert.equal(initial.roleCode,'head-service-centre');
  const first=await switchStaffRole(runtime,scope,randomUUID(),f.switchUser,{expectedPlacementId:initial.placementId,
    expectedVersion:initial.revision,toRole:'system-administrator',reason:'Synthetic independent proof'});
  assert.equal(first.roleCode,'system-administrator');
  assert.equal((await runtime.query('SELECT * FROM public.current_staff_site_access($1,$2)',[headSession,f.site])).rowCount,0);
  const second=await switchStaffRole(runtime,scope,randomUUID(),f.switchUser,{expectedPlacementId:first.placementId,
    expectedVersion:first.revision,toRole:'head-service-centre',reason:'Synthetic independent proof'});
  assert.equal(second.roleCode,'head-service-centre');
  await assert.rejects(switchStaffRole(runtime,{...scope,actorId:f.switchUser},randomUUID(),f.switchUser,
    {expectedPlacementId:second.placementId,expectedVersion:second.revision,toRole:'system-administrator',reason:'Denied'}));
  const organogram=await readSiteOrganogram(runtime,scope,randomUUID());
  assert.equal(organogram.staff.length,2);
  const audit=(await owner.query("SELECT count(*)::int n FROM domain_events WHERE site_id=$1 AND event_type='workforce.test-role-switched'",[f.site])).rows[0];
  assert.equal(audit.n,2);
  // Exercise the actual durable request and worker using a strictly synthetic Auth transport.
  const request=await requestStaffAccountProvisioning(runtime,scope,randomUUID(),{
   email:f.invitationEmail,displayName:'Synthetic UI Head',siteAccess:'write-enabled',
   requestedRole:'head-service-centre',reason:'Synthetic staging invitation proof'});
  const workerUrl=new URL(base);workerUrl.username='vmms_employee_stage_worker';
  const now=Date.now(),secret='synthetic-secret-'.repeat(4);
  const env={STAFF_UI_PROOF_ENABLED:'synthetic-only',STAFF_UI_PROOF_FROM:new Date(now-1000).toISOString(),
   STAFF_UI_PROOF_UNTIL:new Date(now+60000).toISOString(),SESSION_SECRET:secret,OIDC_CLIENT_SECRET:secret,
   REALM_CLIENT_SECRET:secret,AUTH_STAGING_ACCESS_TOKEN:secret,VMMS_EMPLOYEE_STAGE_CLIENT_SECRET:secret,
   EMPLOYEE_STAGE_DB:{connectionString:runtimeUrl.toString()},EMPLOYEE_WORKER_DB:{connectionString:workerUrl.toString()},
   AUTH_STAGE:{async fetch(){return new Response();}},ASSETS:{async fetch(){return new Response();}}};
  let issued=false,cancelKey='';
  const authFetch:typeof fetch=async(input,init)=>{
   const r=input instanceof Request?input:new Request(input,init),url=new URL(r.url);
   if(url.pathname.endsWith('/oauth2/token'))return Response.json({access_token:secret,token_type:'Bearer',expires_in:300});
   assert.equal(url.origin,new URL(f.issuer).origin);
   if(url.pathname.endsWith('/cancel')){
    const key=r.headers.get('idempotency-key')!;assert.ok(key);
    if(cancelKey)assert.equal(key,cancelKey);cancelKey=key;
    return Response.json({operationId:request.id,state:'cancelled',expiresAt:new Date(now+60000).toISOString(),resendCount:0});
   }
   if(r.method==='POST'){
    const body=await r.json() as {operationId:string;email:string};
    assert.equal(body.operationId,request.id);assert.equal(body.email,f.invitationEmail);issued=true;
   }
   return Response.json({operationId:request.id,state:'invitation_sent',expiresAt:new Date(now+60000).toISOString(),resendCount:0});
  };
  await processStaffUiProofInvitations(env,authFetch);
  assert.equal(issued,true);
  assert.equal((await owner.query('SELECT state,remote_state FROM staff_account_provisioning_requests WHERE id=$1',[request.id])).rows[0]?.state,'invitation-issued');
  await assert.rejects(cancelStaffUiProofInvitation(runtime,{...scope,actorId:f.switchUser},request.id,env,authFetch));
  await assert.rejects(cancelStaffUiProofInvitation(runtime,scope,randomUUID(),env,authFetch));
  assert.equal((await cancelStaffUiProofInvitation(runtime,scope,request.id,env,authFetch)).state,'cancelled');
  await cancelStaffUiProofInvitation(runtime,scope,request.id,env,authFetch);
  await assert.rejects(owner.query('SELECT public.staff_ui_proof_queue_guard()'));
  await changeStaffUiFixture(owner,'retire');
  assert.equal((await owner.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) AND active',[[admin,f.switchUser]])).rowCount,0);
  // A second pilot retains audit/history from the first. Reject any unexpected
  // change to the retired fixture before allowing its narrowly scoped reuse.
  await owner.query("UPDATE staff_users SET username='unexpected-fixture' WHERE id=$1",[f.switchUser]);
  await assert.rejects(changeStaffUiFixture(owner,'check'));
  await assert.rejects(changeStaffUiFixture(owner,'seed'));
  await owner.query("UPDATE staff_users SET username='synthetic-ui-switch' WHERE id=$1",[f.switchUser]);
  await changeStaffUiFixture(owner,'check');
  assert.equal((await owner.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) AND active',[[admin,f.switchUser]])).rowCount,0);
  await changeStaffUiFixture(owner,'seed');
  assert.equal((await owner.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) AND active',[[admin,f.switchUser]])).rowCount,2);
  await changeStaffUiFixture(owner,'retire');
  assert.equal((await owner.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) AND active',[[admin,f.switchUser]])).rowCount,0);
  console.log('PASS synthetic UI restricted SQL, independent role switch both directions, session invalidation, self-denial, audit and guarded invitation processing');
 }finally{await runtime.end();}
 await owner.query(await readFile(new URL('./sql/staff-ui-proof-revoke-grants.sql',import.meta.url),'utf8'));
 assert.deepEqual((await owner.query(membershipSql)).rows,membershipBefore);
 await owner.query('DROP ROLE vmms_staff_ui_proof_worker');
 await assert.rejects(requireOrphanRole(owner,bootstrapSha));

}
