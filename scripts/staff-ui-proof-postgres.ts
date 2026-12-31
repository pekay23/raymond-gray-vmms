import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import type {Pool} from 'pg';
import {readRoleSwitch,switchStaffRole,readSiteOrganogram} from '../apps/api/src/workforce.js';
import {staffUiProof as f} from '../apps/api/src/staff-ui-proof-config.js';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
/** Called only from the disposable full-ledger fixture. Never accepts hosted URLs. */
export async function proveStaffUiDatabase(owner:Pool,base:string) {
 const url=new URL(base);
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms_employee_stage');
 const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg') as typeof import('pg');
 await owner.query('CREATE ROLE vmms_staff_ui_proof_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS');
 await owner.query(await readFile(new URL('./sql/staff-ui-proof-restricted-grants.sql',import.meta.url),'utf8'));
 const runtimeUrl=new URL(base);runtimeUrl.username=f.role;
 const runtime=new pg.Pool({connectionString:runtimeUrl.toString()});
 const org='c02b4b5b-8b6f-4a31-8c09-1c81a9b90011',admin='c02b4b5b-8b6f-4a31-8c09-1c81a9b90014';
 const adminPlacement=randomUUID(),headPlacement=randomUUID();
 const scope={organisationId:org,siteId:f.site,actorId:admin};
 try {
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic UI proof']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[f.site,org,'SYNTHETIC-UI','Synthetic UI proof']);
  for(const [id,name,subject] of [[admin,'synthetic-ui-admin',f.subjects[0]],[f.switchUser,'synthetic-ui-switch',f.subjects[1]]]) {
   await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[id,name,'disabled-synthetic']);
   await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,f.site]);
   await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[f.issuer,subject,id]);
  }
  // Explicit independent fixture placements, with no financial or technical grants.
  for(const [id,user,role] of [[adminPlacement,admin,'system-administrator'],
    [randomUUID(),admin,'head-service-centre'],[headPlacement,f.switchUser,'head-service-centre']]) {
   await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[id,org,f.site]);
   await owner.query('INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$6)',
     [id,org,f.site,user,role,admin]);
  }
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
  console.log('PASS synthetic UI restricted SQL, independent role switch both directions, session invalidation, self-denial and audit');
 }finally{await runtime.end();}
}
