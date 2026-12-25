import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { makePool } from '../src/db.js';
import { applyCsvRow,csvHeader,csvPreviewWithDigests } from '../src/greenfield-csv.js';
import { approveVehiclePayrollPolicy } from '../src/vehicle-payroll-policy.js';

const ownerUrl=process.env.MIGRATION_DATABASE_URL,runtimeUrl=process.env.DATABASE_URL;
test('greenfield imports create canonical records and proposals with safe retries',
 {skip:!ownerUrl||!runtimeUrl},async()=>{
 const name='vmms_csv_'+process.pid+'_'+randomBytes(3).toString('hex'),owner=new pg.Pool({connectionString:ownerUrl});
 const au=new URL(ownerUrl!),ru=new URL(runtimeUrl!);au.pathname='/'+name;ru.pathname='/'+name;
 const admin=new pg.Pool({connectionString:au.toString()}),db=makePool(ru.toString());
 const org=randomUUID(),site=randomUUID(),actor=randomUUID(),other=randomUUID();
 const s={organisationId:org,siteId:site,actorId:actor};
 try{
  await owner.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime') THEN CREATE ROLE vmms_runtime LOGIN PASSWORD 'vmms_runtime_local_development_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS; END IF; END $$");
  await owner.query('CREATE DATABASE '+name);
  const dir=new URL('../migrations/',import.meta.url);
  for(const f of (await readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await admin.query(await readFile(new URL(f,dir),'utf8'));
  await admin.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'CSV fixture']);
  await admin.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'CSV','Fixture']);
  for(const [i,id] of [actor,other].entries()){
   await admin.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[id,'csv-'+i,'synthetic']);
   await admin.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,site]);
  }
  for(const cap of ['data.greenfield.import','hr.record.prepare','finance.rate-card.prepare','payroll.policy.prepare'])
   await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,$5,1,$4,'Fixture',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
  const inputs=[
   ['parties','P1,organisation,Example,,,AB'],
   ['vehicles','V1,WVWZZZ1JZXW000001,TEST,Example,Model,,ICE'],
   ['service-requests','R1,routine-maintenance,Example concern,Test,000,TEST,Example'],
   ['vehicle-hr-profiles',`H1,${other},permanent,2026-01-01,,,Technician,Initial profile`],
   ['service-rates','T1,routine-service,GHS,2026-01-01T00:00:00Z,,40000,60,30000,60000,Fixture tariff'],
   ['payroll-policies','Y1,mobile-collective,GHS,2026-01-01,,10000,20000,excluded,150000,350000,,,Fixture policy'],
  ] as const;
  for(const [kind,line] of inputs){
   const header=kind==='payroll-policies'?csvHeader(kind).replace(',technician_max_total_minor,manager_max_total_minor',''):csvHeader(kind);
   const csv=header+'\n'+line+'\n',p=csvPreviewWithDigests(kind,csv)[0]!;
   assert.equal(p.valid,true,kind+' '+p.errors.join(' '));
   const first=await applyCsvRow(db,s,kind,csv,2,p.digest!);
   assert.deepEqual(await applyCsvRow(db,s,kind,csv,2,p.digest!),first);
   await assert.rejects(()=>applyCsvRow(db,{...s,actorId:other},kind,csv,2,p.digest!));
   await assert.rejects(()=>applyCsvRow(db,s,kind,csv,2,'0'.repeat(64)));
  }
  const changed=csvHeader('parties')+'\nP1,organisation,Changed,,,AB\n';
  await assert.rejects(()=>applyCsvRow(db,s,'parties',changed,2,csvPreviewWithDigests('parties',changed)[0]!.digest!));
  const count=await admin.query('SELECT count(*)::int AS n FROM greenfield_import_entries WHERE result IS NOT NULL');
  assert.equal(count.rows[0].n,6);
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM service_rate_card_versions')).rows[0].n,0);
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM vehicle_employee_profiles')).rows[0].n,0);
  // A new, explicitly capped CSV policy is still a pending proposal; a legacy retry with blank new columns remains identical.
  const oldRow=inputs.find(([kind])=>kind==='payroll-policies')![1];
  const currentHeader=csvHeader('payroll-policies'),legacyHeader=currentHeader.replace(',technician_max_total_minor,manager_max_total_minor','');
  const oldCsv=legacyHeader+'\n'+oldRow,blankCsv=currentHeader+'\n'+oldRow+',,';
  const oldPreview=csvPreviewWithDigests('payroll-policies',oldCsv)[0]!,blankPreview=csvPreviewWithDigests('payroll-policies',blankCsv)[0]!;
  assert.equal(oldPreview.digest,blankPreview.digest);
  assert.deepEqual(await applyCsvRow(db,s,'payroll-policies',oldCsv,2,oldPreview.digest!),await applyCsvRow(db,s,'payroll-policies',blankCsv,2,blankPreview.digest!));
  const explicitCsv=currentHeader+'\nDEMO-MAX,workshop,GHS,2026-03-01,,100,200,excluded,150000,400000,1500000,2000000,Fictional fixture,500000,3000000';
  const preview=csvPreviewWithDigests('payroll-policies',explicitCsv)[0]!;
  assert.equal(preview.valid,true);
  const proposal=await applyCsvRow(db,s,'payroll-policies',explicitCsv,2,preview.digest!);
  assert.equal(proposal.state,'draft');
  const stored=(await admin.query('SELECT content FROM vehicle_payroll_policy_proposals WHERE id=$1',[proposal.id])).rows[0].content;
  assert.equal(stored.technicianMaxTotalMinor,'500000');assert.equal(stored.managerMaxTotalMinor,'3000000');
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM vehicle_payroll_policy_revisions')).rows[0].n,0);
  for(const cap of ['payroll.policy.approve','payroll.period.read'])
   await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic fixture',now()-interval '1 day')`,[randomUUID(),org,site,other,cap]);
  const approved=await approveVehiclePayrollPolicy(db,{...s,actorId:other},randomUUID(),proposal.id,'Independent fictional approval');
  const revision=(await admin.query('SELECT technician_max_total_minor::text AS technician,manager_max_total_minor::text AS manager FROM vehicle_payroll_policy_revisions WHERE id=$1',[approved.policyId])).rows[0];
  assert.deepEqual(revision,{technician:'500000',manager:'3000000'});
 }finally{
  await db.end();await admin.end();
  // Scoped fixture pools are closed; no forced termination is needed.
  try { await owner.query('DROP DATABASE IF EXISTS '+name); } finally { await owner.end(); }
 }
});
