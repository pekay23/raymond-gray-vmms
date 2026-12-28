import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Database } from '../../src/db.js';
import { requestVehicleHr, decideVehicleHr, recordVehicleAttendance } from '../../src/vehicle-hr.js';

export async function seedBrowserExamples(admin:Pool,runtime:Database,org:string,site:string,users:{id:string;username:string}[],otherOrg:string,otherSite:string,secondSite:string) {
 const actor=(name:string)=>{const row=users.find(u=>u.username===name);assert(row,name);return row.id;};
 {
 const preparer=actor('browser-role-hr'),approver=actor('browser-role-compliance-records-hr');
 const subjects=[actor('browser-advisor'),actor('browser-technician'),actor('browser-parts-inventory')];
 const readers=[actor('browser-creator'),actor('browser-role-finance-billing'),actor('browser-role-finance-approver'),
  actor('browser-role-billing'),preparer,approver];
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 for(const [person,cap] of [
  [preparer,'hr.record.prepare'],[approver,'hr.record.approve'],[actor('browser-creator'),'hr.record.approve'],
  [approver,'hr.attendance.review'],
  ...readers.map(person=>[person,'hr.record.read'] as const)
 ] as const) {
  await admin.query(`INSERT INTO public.staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,
    grant_revision,granted_by,basis_reference,valid_from,valid_until)
    VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic local HR review example only',now()-interval '1 minute',now()+interval '8 hours')`,
   [randomUUID(),org,site,person,cap,approver]);
 }
 // Verify administrative changes are recorded without pretending the database
 // principal is an authenticated staff identity. Roll back the probe.
 const probe=await admin.connect();
 try {
  await probe.query('BEGIN');
  const inserted=await probe.query("SELECT id FROM public.staff_authority_grants WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND capability='hr.record.read'",[org,site,readers[0]]);
  assert.equal(inserted.rowCount,1);
  const id=inserted.rows[0].id;
  await probe.query("UPDATE public.staff_authority_grants SET basis_reference='Synthetic audit probe' WHERE id=$1",[id]);
  await probe.query('DELETE FROM public.staff_authority_grants WHERE id=$1',[id]);
  const audit=await probe.query('SELECT operation,authenticated_actor_id,database_session_user,previous_state,new_state FROM public.staff_authority_registry_audit WHERE record_id=$1 ORDER BY recorded_at',[id]);
  assert.deepEqual(audit.rows.map(r=>r.operation),['INSERT','UPDATE','DELETE']);
  assert(audit.rows.every(r=>r.authenticated_actor_id===null && r.database_session_user));
  assert.equal(audit.rows[1].new_state.basis_reference,'Synthetic audit probe');
  await assert.rejects(probe.query('DELETE FROM public.staff_authority_registry_audit WHERE record_id=$1',[id]),/immutable/);
 } finally { await probe.query('ROLLBACK'); probe.release(); }
 // Every selectable local account needs an employment profile. The separate
 // tenant is provisioned independently below.
 const other=actor('browser-other-tenant');
 for(const user of users.filter(u=>u.id!==other)) {
  const reviewer=user.id===approver?actor('browser-creator'):approver;
  const title=subjects.includes(user.id)?['Service Advisor','Technician','Parts Assistant'][subjects.indexOf(user.id)]!
    :`Synthetic ${user.username.replace(/^browser-(role-)?/,'').replaceAll('-',' ')}`;
  const request=await requestVehicleHr(runtime,scope(preparer),randomUUID(),{kind:'profile',subjectId:user.id,
   content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
    displayJobTitle:title,expectedRevision:0},reason:'Synthetic employment example'});
  await decideVehicleHr(runtime,scope(reviewer),randomUUID(),request.id,{decision:'approved',reason:'Synthetic profile review'});
 }
 for(const [index,subjectId] of subjects.entries()) {
  await recordVehicleAttendance(runtime,scope(subjectId),randomUUID(),{kind:'in',location:{consent:true,latitude:5,longitude:-0.2,accuracyMetres:10},workContext:{kind:'client',reference:'Synthetic visit'}});
  if(index!==1) await recordVehicleAttendance(runtime,scope(subjectId),randomUUID(),{kind:'out'});
 }
 // Use a separate synthetic reviewer within the other tenant. No cross-tenant
 // authority or membership is granted to the primary site's accounts.
 const otherReviewer=randomUUID();
 await admin.query(`INSERT INTO public.staff_users(id,username,display_name,password_hash)
  SELECT $1,'browser-other-tenant-hr-fixture','Synthetic other tenant HR reviewer',password_hash
  FROM public.staff_users WHERE id=$2`,[otherReviewer,other]);
 await admin.query('INSERT INTO public.memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[otherReviewer,otherSite]);
 for(const person of [other,otherReviewer]) for(const cap of ['hr.record.prepare','hr.record.approve']) {
  await admin.query(`INSERT INTO public.staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from,valid_until)
   VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic separate tenant HR fixture',now()-interval '1 minute',now()+interval '8 hours')`,
   [randomUUID(),otherOrg,otherSite,person,cap,otherReviewer]);
 }
 const otherScope=(actorId:string)=>({organisationId:otherOrg,siteId:otherSite,actorId});
 for(const [subject,reviewer] of [[other,otherReviewer],[otherReviewer,other]] as const) {
  const request=await requestVehicleHr(runtime,otherScope(subject),randomUUID(),{kind:'profile',subjectId:subject,
   content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
    displayJobTitle:'Synthetic Head of Service Centre',expectedRevision:0},reason:'Synthetic separate tenant employment'});
  await decideVehicleHr(runtime,otherScope(reviewer),randomUUID(),request.id,{decision:'approved',reason:'Synthetic independent review'});
 }
 // The same creator can switch to a second site, which has its own profile.
 const secondReviewer=randomUUID(),creator=actor('browser-creator');
 await admin.query(`INSERT INTO public.staff_users(id,username,display_name,password_hash)
  SELECT $1,'browser-second-site-hr-fixture','Synthetic second site HR reviewer',password_hash
  FROM public.staff_users WHERE id=$2`,[secondReviewer,creator]);
 await admin.query('INSERT INTO public.memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[secondReviewer,secondSite]);
 for(const person of [creator,secondReviewer]) for(const cap of ['hr.record.prepare','hr.record.approve']) {
  await admin.query(`INSERT INTO public.staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from,valid_until)
   VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic second site HR fixture',now()-interval '1 minute',now()+interval '8 hours')`,
   [randomUUID(),org,secondSite,person,cap,secondReviewer]);
 }
 const secondScope=(actorId:string)=>({organisationId:org,siteId:secondSite,actorId});
 for(const [subject,reviewer] of [[creator,secondReviewer],[secondReviewer,creator]] as const) {
  const request=await requestVehicleHr(runtime,secondScope(subject),randomUUID(),{kind:'profile',subjectId:subject,
   content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
    displayJobTitle:'Synthetic second site staff',expectedRevision:0},reason:'Synthetic second site employment'});
  await decideVehicleHr(runtime,secondScope(reviewer),randomUUID(),request.id,{decision:'approved',reason:'Synthetic independent review'});
 }
 const profiles=await admin.query(`SELECT staff_user_id FROM public.vehicle_employee_profiles
  WHERE organisation_id=$1 AND site_id=$2`,[org,site]);
 assert.equal(profiles.rowCount,users.length-1,'Every primary tenant test account needs an employment profile.');
 const isolated=await admin.query(`SELECT staff_user_id FROM public.vehicle_employee_profiles
  WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3`,[otherOrg,otherSite,other]);
 assert.equal(isolated.rowCount,1,'Separate tenant test account needs its own employment profile.');
 }
}
