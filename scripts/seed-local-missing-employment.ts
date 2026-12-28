// Repair only the identified disposable browser fixture. Never accepts a remote database URL.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes,randomUUID } from 'node:crypto';
import pg from 'pg';
import { makePool } from '../apps/api/src/db.js';
import { requestVehicleHr,decideVehicleHr } from '../apps/api/src/vehicle-hr.js';

assert(process.argv.includes('--run-local-synthetic'));
const fixtures={
 local:{container:'vmms-journey-00305a85548de733a5f376aa19a58c58',database:'vmms_evidence_browser_14709_3908458f3c',site:'08ddd332-3120-4442-aa43-01944afe551f'},
 chrome:{container:'vmms-journey-e6d189ab4240716cedc08abd97c9c819',database:'vmms_evidence_browser_15807_30ed891512',site:'e6ef34ed-f55a-44ea-8480-ba25e61ba4d8'},
} as const;
const fixture=process.argv.includes('--fixture=chrome')?fixtures.chrome:fixtures.local;
const {container,database,site}=fixture;
const inspected=JSON.parse(execFileSync('docker',['inspect',container],{encoding:'utf8'}))[0];
assert.equal(inspected.Config.Image,'postgres:17');
const binding=inspected.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');
const password=(inspected.Config.Env as string[]).find(v=>v.startsWith('POSTGRES_PASSWORD='))?.slice(18);assert(password);
const ownerUrl=new URL('postgresql://fixture_owner@127.0.0.1');ownerUrl.password=password;ownerUrl.port=binding.HostPort;ownerUrl.pathname='/'+database;
const admin=new pg.Pool({connectionString:ownerUrl.toString()});
const login='vmms_seed_'+randomBytes(6).toString('hex'),pass=randomBytes(24).toString('hex');
let created=false;let runtime:ReturnType<typeof makePool>|undefined;
try {
 const found=await admin.query('SELECT organisation_id,name FROM public.sites WHERE id=$1',[site]);
 assert.equal(found.rows[0]?.name,'Synthetic Browser Site');const org=found.rows[0].organisation_id as string;
 const users=(await admin.query(`SELECT u.id,u.username FROM public.staff_users u JOIN public.memberships m ON m.user_id=u.id
  WHERE m.site_id=$1 AND m.active AND u.active`,[site])).rows as {id:string;username:string}[];
 const actor=(name:string)=>{const u=users.find(v=>v.username===name);assert(u,name);return u.id;};
 const preparer=actor('browser-role-hr'),approver=actor('browser-role-compliance-records-hr'),alternate=actor('browser-creator');
 await admin.query(`CREATE ROLE ${login} LOGIN PASSWORD '${pass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);created=true;
 await admin.query(`GRANT vmms_runtime TO ${login}`);
 const url=new URL(ownerUrl);url.username=login;url.password=pass;url.searchParams.set('options','-c role=vmms_runtime');
 runtime=makePool(url.toString());assert.equal((await runtime.query('SELECT current_user')).rows[0].current_user,'vmms_runtime');
 const ensureGrant=async(o:string,t:string,person:string,cap:string,by:string)=>{
  const current=await admin.query(`SELECT 1 FROM public.staff_authority_grants WHERE organisation_id=$1 AND site_id=$2
   AND staff_user_id=$3 AND capability=$4 AND revoked_at IS NULL AND valid_from<=now()
   AND (valid_until IS NULL OR valid_until>now()) LIMIT 1`,[o,t,person,cap]);
  if(current.rowCount)return;
  await admin.query(`INSERT INTO public.staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from,valid_until)
   SELECT $1,$2,$3,$4,$5,coalesce(max(grant_revision),0)+1,$6,'Synthetic local employment fixture only',
    now()-interval '1 minute',now()+interval '8 hours' FROM public.staff_authority_grants
   WHERE organisation_id=$2 AND site_id=$3 AND staff_user_id=$4 AND capability=$5`,[randomUUID(),o,t,person,cap,by]);
 };
 await ensureGrant(org,site,preparer,'hr.record.prepare',approver);
 await ensureGrant(org,site,approver,'hr.record.approve',approver);
 await ensureGrant(org,site,alternate,'hr.record.approve',approver);
 const profile=async(o:string,t:string,subject:string,requester:string,reviewer:string,title:string)=>{
  const existing=await admin.query('SELECT 1 FROM public.vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3',[o,t,subject]);
  if(existing.rowCount)return false;
  const scope=(actorId:string)=>({organisationId:o,siteId:t,actorId});
  const request=await requestVehicleHr(runtime!,scope(requester),randomUUID(),{kind:'profile',subjectId:subject,
   content:{employmentClass:'permanent',employmentStart:'2020-01-01',employmentEnd:null,payrollStart:'2020-01-01',
    displayJobTitle:title,expectedRevision:0},reason:'Synthetic local employment fixture'});
  await decideVehicleHr(runtime!,scope(reviewer),randomUUID(),request.id,{decision:'approved',reason:'Synthetic independent fixture review'});
  return true;
 };
 let added=0;
 for(const u of users) if(await profile(org,site,u.id,preparer,u.id===approver?alternate:approver,
  'Synthetic '+u.username.replace(/^browser-(role-)?/,'').replaceAll('-',' ')))added++;
 // The creator can also switch to a second site in the same organisation.
 const secondSites=await admin.query("SELECT id FROM public.sites WHERE organisation_id=$1 AND id<>$2 AND name='Synthetic Second Site'",[org,site]);
 if(secondSites.rowCount===1) {
  const second=secondSites.rows[0].id as string,name='browser-second-site-hr-fixture';
  let helper=(await admin.query('SELECT id FROM public.staff_users WHERE username=$1',[name])).rows[0]?.id as string|undefined;
  if(!helper) {
   helper=randomUUID();await admin.query(`INSERT INTO public.staff_users(id,username,display_name,password_hash)
    SELECT $1,$2,'Synthetic second site HR reviewer',password_hash FROM public.staff_users WHERE id=$3`,[helper,name,alternate]);
   await admin.query('INSERT INTO public.memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[helper,second]);
  }
  for(const person of [alternate,helper]) for(const cap of ['hr.record.prepare','hr.record.approve'])
   await ensureGrant(org,second,person,cap,helper);
  if(await profile(org,second,alternate,alternate,helper,'Synthetic Head of Service Centre'))added++;
  if(await profile(org,second,helper,helper,alternate,'Synthetic HR reviewer'))added++;
 }
 // The other tenant has its own independent reviewer and no primary-tenant access.
 const others=await admin.query(`SELECT u.id,s.id AS site,s.organisation_id AS org FROM public.staff_users u
  JOIN public.memberships m ON m.user_id=u.id JOIN public.sites s ON s.id=m.site_id
  WHERE u.username='browser-other-tenant' AND s.organisation_id<>$1 AND m.active`,[org]);
 if(others.rowCount===1) {
  const other=others.rows[0],name='browser-other-tenant-hr-fixture';
  let helper=(await admin.query('SELECT id FROM public.staff_users WHERE username=$1',[name])).rows[0]?.id as string|undefined;
  if(!helper) {
   helper=randomUUID();await admin.query(`INSERT INTO public.staff_users(id,username,display_name,password_hash)
    SELECT $1,$2,'Synthetic other tenant HR reviewer',password_hash FROM public.staff_users WHERE id=$3`,[helper,name,other.id]);
   await admin.query('INSERT INTO public.memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[helper,other.site]);
  }
  for(const person of [other.id as string,helper]) for(const cap of ['hr.record.prepare','hr.record.approve'])
   await ensureGrant(other.org,other.site,person,cap,helper);
  if(await profile(other.org,other.site,other.id,other.id,helper,'Synthetic Head of Service Centre'))added++;
  if(await profile(other.org,other.site,helper,helper,other.id,'Synthetic HR reviewer'))added++;
 }
 const count=await admin.query(`SELECT count(*)::int AS missing FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id
  WHERE m.site_id=$1 AND m.active AND u.active AND NOT EXISTS(SELECT 1 FROM public.vehicle_employee_profiles p
  WHERE p.organisation_id=$2 AND p.site_id=$1 AND p.staff_user_id=m.user_id)`,[site,org]);
 assert.equal(count.rows[0].missing,0);
 console.log(`Added ${added} synthetic employment profiles. Primary site: ${users.length} accounts covered; separate tenant checked.`);
} finally {
 await runtime?.end();
 if(created){await admin.query(`REVOKE vmms_runtime FROM ${login}`);await admin.query(`DROP ROLE ${login}`);}
 await admin.end();
}
