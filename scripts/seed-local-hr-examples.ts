// One-off synthetic examples for a disposable local VMMS browser database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { makePool } from '../apps/api/src/db.js';
import { requestVehicleHr, decideVehicleHr, recordVehicleAttendance } from '../apps/api/src/vehicle-hr.js';

assert(process.argv.includes('--run-local-synthetic'), 'Explicit local synthetic seed flag required.');
const container='vmms-journey-1202eecd7e2b9e3836551652ad409486';
const database='vmms_evidence_browser_7980_a736b09390';
const site='3a9821b9-fdd1-45bd-b232-babfa6579b9f';
const inspect=JSON.parse(execFileSync('docker',['inspect',container],{encoding:'utf8'}))[0];
assert.equal(inspect.Config.Image,'postgres:17');
const env: string[]=inspect.Config.Env;
const password=env.find(v=>v.startsWith('POSTGRES_PASSWORD='))?.slice('POSTGRES_PASSWORD='.length);
assert(password);
const binding=inspect.NetworkSettings.Ports['5432/tcp'][0];
assert.equal(binding.HostIp,'127.0.0.1');
const ownerUrl=new URL('postgresql://fixture_owner@127.0.0.1');
ownerUrl.password=password;ownerUrl.port=binding.HostPort;ownerUrl.pathname='/'+database;
const admin=new pg.Pool({connectionString:ownerUrl.toString()});
const login='vmms_seed_'+randomBytes(6).toString('hex'), loginPassword=randomBytes(24).toString('hex');
let runtime: ReturnType<typeof makePool>|undefined, created=false;
try {
 const siteRow=await admin.query("SELECT organisation_id,name FROM public.sites WHERE id=$1",[site]);
 assert.equal(siteRow.rowCount,1);assert.equal(siteRow.rows[0].name,'Synthetic Browser Site');
 const org=siteRow.rows[0].organisation_id as string;
 const existing=await admin.query("SELECT 1 FROM public.vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 LIMIT 1",[org,site]);
 assert.equal(existing.rowCount,0,'Employment examples already exist; refusing to duplicate.');
 const users=await admin.query(`SELECT u.id,u.username FROM public.staff_users u JOIN public.memberships m ON m.user_id=u.id
   WHERE m.site_id=$1 AND m.active AND u.active`,[site]);
 const actor=(name:string)=>{const row=users.rows.find(r=>r.username===name);assert(row,name);return row.id as string;};
 const preparer=actor('browser-role-hr'),approver=actor('browser-role-compliance-records-hr');
 const subjects=[actor('browser-advisor'),actor('browser-technician'),actor('browser-parts-inventory')];
 const readers=[actor('browser-creator'),actor('browser-role-finance-billing'),actor('browser-role-finance-approver'),
  actor('browser-role-billing'),preparer,approver];
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 await admin.query(`CREATE ROLE ${login} LOGIN PASSWORD '${loginPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
 created=true;
 await admin.query(`GRANT vmms_runtime TO ${login}`);
 const runtimeUrl=new URL(ownerUrl);runtimeUrl.username=login;runtimeUrl.password=loginPassword;
 runtimeUrl.searchParams.set('options','-c role=vmms_runtime');
 runtime=makePool(runtimeUrl.toString());
 const role=await runtime.query('SELECT current_user');assert.equal(role.rows[0].current_user,'vmms_runtime');

 for(const [person,cap] of [
  [preparer,'hr.record.prepare'],[approver,'hr.record.approve'],
  ...readers.map(person=>[person,'hr.record.read'] as const)
 ] as const) {
  await admin.query(`INSERT INTO public.staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,
    grant_revision,granted_by,basis_reference,valid_from,valid_until)
    VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic local HR review example only',now()-interval '1 minute',now()+interval '8 hours')`,
   [randomUUID(),org,site,person,cap,approver]);
 }
 for(const [index,subjectId] of subjects.entries()) {
  const request=await requestVehicleHr(runtime,scope(preparer),randomUUID(),{kind:'profile',subjectId,
   content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
    displayJobTitle:['Service Advisor','Technician','Parts Assistant'][index],expectedRevision:0},
   reason:'Synthetic employment example'});
  await decideVehicleHr(runtime,scope(approver),randomUUID(),request.id,{decision:'approved',reason:'Synthetic profile review'});
  await recordVehicleAttendance(runtime,scope(subjectId),randomUUID(),{kind:'in',location:{consent:true,latitude:5,longitude:-0.2,accuracyMetres:10},workContext:{kind:'client',reference:'Synthetic visit'}});
  if(index!==1) await recordVehicleAttendance(runtime,scope(subjectId),randomUUID(),{kind:'out'});
 }
 console.log('Created three synthetic employment profiles and five attendance events; granted temporary read access to designated test accounts.');
} finally {
 await runtime?.end();
 if(created) { await admin.query(`REVOKE vmms_runtime FROM ${login}`); await admin.query(`DROP ROLE ${login}`); }
 await admin.end();
}
