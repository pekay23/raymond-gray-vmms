import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { makePool } from '../src/db.js';
import { prepareVehiclePayrollPeriod,lockVehiclePayrollPeriod } from '../src/vehicle-payroll-periods.js';
import { proposeVehiclePayrollRoster,approveVehiclePayrollRoster } from '../src/vehicle-payroll-roster.js';
import { readPayrollWorkspace,payrollWorkspaceActions,proposePayrollContribution,approvePayrollContribution,preparePayrollCalculation,proposePayrollAdjustment,approvePayrollAdjustment } from '../src/vehicle-payroll-calculations.js';
import { proposeVehiclePayrollPolicy,approveVehiclePayrollPolicy } from '../src/vehicle-payroll-policy.js';
import { approveVehiclePayrollPeriod } from '../src/vehicle-payroll-approval.js';
import { postVehiclePayrollPayables } from '../src/vehicle-payroll-payables.js';

const ownerUrl=process.env.MIGRATION_DATABASE_URL,runtimeUrl=process.env.DATABASE_URL;
test('independent payroll review reconciles verified handovers, statements and liabilities',
 {skip:!ownerUrl||!runtimeUrl},async()=>{
 const name='vmms_pay_'+process.pid+'_'+randomBytes(3).toString('hex'),owner=new pg.Pool({connectionString:ownerUrl});
 const au=new URL(ownerUrl!),ru=new URL(runtimeUrl!);au.pathname='/'+name;ru.pathname='/'+name;
 const admin=new pg.Pool({connectionString:au.toString()}),db=makePool(ru.toString());
 const org=randomUUID(),site=randomUUID(),people=Array.from({length:5},()=>randomUUID()),[maker,reviewer,poster,employee]=people as [string,string,string,string,string];
 const work=randomUUID(),release=randomUUID(),invoice=randomUUID(),handover=randomUUID();
 const scope=(actorId:string)=>({organisationId:org,siteId:site,actorId});
 try{
  await owner.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime') THEN CREATE ROLE vmms_runtime LOGIN PASSWORD 'vmms_runtime_local_development_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS; END IF; END $$");
  await owner.query('CREATE DATABASE '+name);
  const dir=new URL('../migrations/',import.meta.url);
  for(const f of (await readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await admin.query(await readFile(new URL(f,dir),'utf8'));
  await admin.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Payroll fixture']);
  await admin.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'PAY','Fixture']);
  for(const [i,id] of people.entries()){
   await admin.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[id,'pay-'+i,'synthetic']);
   await admin.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,site]);
  }
  const caps=['payroll.policy.prepare','payroll.policy.approve','payroll.period.read','payroll.period.prepare','payroll.period.approve','payroll.period.lock','payroll.payable.post',
   'payroll.roster.prepare','payroll.roster.approve','payroll.contribution.prepare','payroll.contribution.approve','payroll.calculation.prepare'];
  for(const actor of [maker,reviewer,poster])for(const cap of caps)
   await admin.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,$5,1,$4,'Fixture',now()-interval '1 day')`,[randomUUID(),org,site,actor,cap]);
  // Synthetic upstream records in this disposable database only.
  const c=await admin.connect();
  try{
   await c.query('BEGIN');await c.query('SET LOCAL session_replication_role=replica');
   await c.query(`INSERT INTO vehicle_employee_profiles(id,organisation_id,site_id,staff_user_id,employment_class,employment_start,payroll_start,profile_revision)
    VALUES($1,$2,$3,$4,'permanent','2025-01-01','2025-01-01',1)`,[randomUUID(),org,site,employee]);
   await c.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,service_kind)
    VALUES($1,$2,$3,$4,$5,$6,'PAY-1',100,'routine-maintenance')`,[work,org,site,randomUUID(),randomUUID(),randomUUID()]);
   await c.query(`INSERT INTO vehicle_technical_release_decisions(id,organisation_id,site_id,work_order_id,completion_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason)
    VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,1,'Fixture')`,[release,org,site,work,randomUUID(),randomUUID(),reviewer,randomUUID()]);
   await c.query(`INSERT INTO vehicle_invoice_revisions(id,organisation_id,site_id,work_order_id,invoice_id,revision,state,payer_party_id,currency_code,total_minor,source_snapshot,
    configuration_revision_id,checker_id,checker_grant_id,issuer_id,issuer_grant_id,number_text,content_sha256,checker_command_id,issuer_command_id)
    VALUES($1,$2,$3,$4,$5,1,'issued',$6,'GHS',50000,'[]',$7,$8,$9,$10,$11,'PAY-INV',repeat('a',64),$12,$13)`,
    [invoice,org,site,work,randomUUID(),randomUUID(),randomUUID(),maker,randomUUID(),reviewer,randomUUID(),randomUUID(),randomUUID()]);
   await c.query(`INSERT INTO vehicle_payment_allocations(id,organisation_id,site_id,payment_id,invoice_revision_id,amount_minor,currency_code,allocated_by,allocation_grant_id,command_id)
    VALUES($1,$2,$3,$4,$5,50000,'GHS',$6,$7,$8)`,[randomUUID(),org,site,randomUUID(),invoice,reviewer,randomUUID(),randomUUID()]);
   await c.query(`INSERT INTO vehicle_g5_handover_decisions(id,organisation_id,site_id,work_order_id,technical_release_id,invoice_revision_id,
    paid_minor,currency_code,recipient_name,custody_reference,handover_notes,decided_by,decision_grant_id,command_id,created_at)
    VALUES($1,$2,$3,$4,$5,$6,50000,'GHS','Fixture','Fixture','Fixture',$7,$8,$9,'2025-01-15T12:00:00Z')`,
    [handover,org,site,work,release,invoice,reviewer,randomUUID(),randomUUID()]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  const proposal=await proposeVehiclePayrollPolicy(db,scope(maker),randomUUID(),'mobile-collective',{
   currency:'GHS',effectiveFrom:'2025-01-01',effectiveUntil:null,servicingContributionMinor:'10000',repairContributionMinor:'20000',
   mixedWorkRule:'excluded',technicianBaseMinor:'150000',technicianTopUpCapMinor:'350000',managerBaseMinor:null,managerTopUpCapMinor:null
  },'Fixture policy');
  const {policyId:policy}=await approveVehiclePayrollPolicy(db,scope(reviewer),randomUUID(),proposal.proposalId,'Reviewed');
  const storedPolicy=await admin.query('SELECT technician_max_total_minor::text AS technician_max_total_minor,manager_max_total_minor::text AS manager_max_total_minor,approved_by,basis_reference,proposal_id FROM vehicle_payroll_policy_revisions WHERE id=$1',[policy]);
  assert.deepEqual(storedPolicy.rows[0],{technician_max_total_minor:'500000',manager_max_total_minor:null,approved_by:reviewer,basis_reference:'Fixture policy',proposal_id:proposal.proposalId});
  const period=await prepareVehiclePayrollPeriod(db,scope(maker),randomUUID(),'mobile-collective',policy,'2025-01-01','2025-02-01','Fixture period');
  const roster=await proposeVehiclePayrollRoster(db,scope(maker),randomUUID(),{periodId:period.periodId,employeeId:employee,
   eligibilityClass:'technician',eligibleFrom:'2025-01-01',eligibleUntil:null,basisReference:'Fixture roster'});
  await assert.rejects(()=>approveVehiclePayrollRoster(db,scope(maker),randomUUID(),roster.proposalId,'Self review'));
  await approveVehiclePayrollRoster(db,scope(reviewer),randomUUID(),roster.proposalId,'Reviewed');
  const input={periodId:period.periodId,workOrderId:work,classification:'servicing',ownership:'rg',basis:'Fixture classification',expectedRevision:0};
  const contrib=await proposePayrollContribution(db,scope(maker),randomUUID(),input);
  await assert.rejects(()=>approvePayrollContribution(db,scope(maker),randomUUID(),contrib.id,{reason:'Self review'}));
  const contributionId=randomUUID();
  await approvePayrollContribution(db,scope(reviewer),contributionId,contrib.id,{reason:'Reviewed'});
  const calc={deductions:[{employeeId:employee,minor:'100',basis:'Fixture deduction'}],reason:'Reviewed deductions'};
  await assert.rejects(()=>preparePayrollCalculation(db,scope(maker),randomUUID(),period.periodId,{...calc,deductions:[{employeeId:employee,minor:'999999',basis:'Invalid'}]}));
  await preparePayrollCalculation(db,scope(maker),randomUUID(),period.periodId,calc);
  await assert.rejects(()=>approveVehiclePayrollPeriod(db,scope(maker),randomUUID(),period.periodId,{reason:'Self review'}));
  const approved=await approveVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),period.periodId,{reason:'Reviewed'});
  assert.equal(approved.statementCount,1);
  await lockVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),period.periodId,'Lock');
  await assert.rejects(()=>postVehiclePayrollPayables(db,scope(reviewer),randomUUID(),period.periodId,{reason:'Self post'}));
  const key=randomUUID(),posted=await postVehiclePayrollPayables(db,scope(poster),key,period.periodId,{reason:'Post'});
  assert.equal(posted.grossMinor,'160000');assert.equal(posted.netMinor,'159900');assert.equal(posted.currency,'GHS');
  const workspace=await readPayrollWorkspace(db,scope(reviewer));
  assert.equal(workspace.calculations?.length,1);
  assert.equal(workspace.contributions?.length,1);
  assert.ok((await payrollWorkspaceActions(db,scope(reviewer))).actions.includes('payroll.period.approve'));
  await assert.rejects(()=>readPayrollWorkspace(db,scope(employee)));
  assert.deepEqual(await postVehiclePayrollPayables(db,scope(poster),key,period.periodId,{reason:'Post'}),posted);
  const refundId=randomUUID(),seed=await admin.connect();
  try {
   await seed.query('BEGIN');await seed.query('SET LOCAL session_replication_role=replica');
   // Put the synthetic approval before the historical refund date. The original
   // calculation must remain valid as of its approval even after that refund.
   await seed.query("UPDATE remuneration_periods SET approved_at='2025-01-31T12:00:00Z' WHERE id=$1",[period.periodId]);
   const allocation=(await seed.query('SELECT id FROM vehicle_payment_allocations WHERE invoice_revision_id=$1',[invoice])).rows[0].id;
   await seed.query(`INSERT INTO vehicle_refund_postings(id,organisation_id,site_id,refund_id,payment_id,allocation_id,credit_note_id,
    amount_minor,currency_code,external_reference,evidence_id,original_route_verified,verified_by,grant_id,command_id,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,5000,'GHS','REF-TEST',$8,true,$9,$10,$11,'2025-02-05T12:00:00Z')`,
    [refundId,org,site,randomUUID(),randomUUID(),allocation,randomUUID(),randomUUID(),reviewer,randomUUID(),randomUUID()]);
   await seed.query('COMMIT');
  }catch(e){await seed.query('ROLLBACK');throw e;}finally{seed.release();}
  await assert.rejects(()=>postVehiclePayrollPayables(db,scope(poster),randomUUID(),period.periodId,{reason:'Duplicate original posting'}),
   {code:'PAYABLE_ALREADY_POSTED'});
  const next=await prepareVehiclePayrollPeriod(db,scope(maker),randomUUID(),'mobile-collective',policy,'2025-02-01','2025-03-01','Adjustment period');
  const adjInput={periodId:next.periodId,contributionId,refundId,amountMinor:'5000',basis:'Verified refund'};
  await assert.rejects(()=>proposePayrollAdjustment(db,scope(maker),randomUUID(),{...adjInput,amountMinor:'5001'}));
  const adj=await proposePayrollAdjustment(db,scope(maker),randomUUID(),adjInput);
  await assert.rejects(()=>approvePayrollAdjustment(db,scope(maker),randomUUID(),adj.id,{reason:'Self review'}));
  const adjustmentCommand=randomUUID();
  const approvedAdjustment=await approvePayrollAdjustment(db,scope(reviewer),adjustmentCommand,adj.id,{reason:'Reviewed refund'});
  assert.deepEqual(await approvePayrollAdjustment(db,scope(reviewer),adjustmentCommand,adj.id,{reason:'Reviewed refund'}),approvedAdjustment);
  await assert.rejects(()=>proposePayrollAdjustment(db,scope(maker),randomUUID(),adjInput));

  // Exercise the approved refund adjustment through a later period's calculation
  // and payable, using a separate synthetic settled handover.
  const nextRoster=await proposeVehiclePayrollRoster(db,scope(maker),randomUUID(),{periodId:next.periodId,
   employeeId:employee,eligibilityClass:'technician',eligibleFrom:'2025-02-01',eligibleUntil:null,basisReference:'Synthetic later roster'});
  await approveVehiclePayrollRoster(db,scope(reviewer),randomUUID(),nextRoster.proposalId,'Reviewed');
  const nextWork=randomUUID(),nextRelease=randomUUID(),nextInvoice=randomUUID(),nextHandover=randomUUID();
  const nextSeed=await admin.connect();
  try {
   await nextSeed.query('BEGIN');await nextSeed.query('SET LOCAL session_replication_role=replica');
   await nextSeed.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,service_kind)
    VALUES($1,$2,$3,$4,$5,$6,'PAY-ADJUSTMENT',100,'routine-maintenance')`,[nextWork,org,site,randomUUID(),randomUUID(),randomUUID()]);
   await nextSeed.query(`INSERT INTO vehicle_technical_release_decisions(id,organisation_id,site_id,work_order_id,completion_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason)
    VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,1,'Synthetic fixture')`,[nextRelease,org,site,nextWork,randomUUID(),randomUUID(),reviewer,randomUUID()]);
   await nextSeed.query(`INSERT INTO vehicle_invoice_revisions(id,organisation_id,site_id,work_order_id,invoice_id,revision,state,payer_party_id,currency_code,total_minor,source_snapshot,
    configuration_revision_id,checker_id,checker_grant_id,issuer_id,issuer_grant_id,number_text,content_sha256,checker_command_id,issuer_command_id)
    VALUES($1,$2,$3,$4,$5,1,'issued',$6,'GHS',50000,'[]',$7,$8,$9,$10,$11,'PAY-ADJUSTMENT-INV',repeat('c',64),$12,$13)`,
    [nextInvoice,org,site,nextWork,randomUUID(),randomUUID(),randomUUID(),maker,randomUUID(),reviewer,randomUUID(),randomUUID(),randomUUID()]);
   await nextSeed.query(`INSERT INTO vehicle_payment_allocations(id,organisation_id,site_id,payment_id,invoice_revision_id,amount_minor,currency_code,allocated_by,allocation_grant_id,command_id)
    VALUES($1,$2,$3,$4,$5,50000,'GHS',$6,$7,$8)`,[randomUUID(),org,site,randomUUID(),nextInvoice,reviewer,randomUUID(),randomUUID()]);
   await nextSeed.query(`INSERT INTO vehicle_g5_handover_decisions(id,organisation_id,site_id,work_order_id,technical_release_id,invoice_revision_id,
    paid_minor,currency_code,recipient_name,custody_reference,handover_notes,decided_by,decision_grant_id,command_id,created_at)
    VALUES($1,$2,$3,$4,$5,$6,50000,'GHS','Fixture','Fixture','Fixture',$7,$8,$9,'2025-02-15T12:00:00Z')`,
    [nextHandover,org,site,nextWork,nextRelease,nextInvoice,reviewer,randomUUID(),randomUUID()]);
   await nextSeed.query('COMMIT');
  }catch(e){await nextSeed.query('ROLLBACK');throw e;}finally{nextSeed.release();}
  const nextContribution=await proposePayrollContribution(db,scope(maker),randomUUID(),{periodId:next.periodId,workOrderId:nextWork,
   classification:'servicing',ownership:'rg',basis:'Synthetic later source',expectedRevision:0});
  await approvePayrollContribution(db,scope(reviewer),randomUUID(),nextContribution.id,{reason:'Reviewed'});
  const nextCalculation=randomUUID();
  await preparePayrollCalculation(db,scope(maker),nextCalculation,next.periodId,{deductions:[{employeeId:employee,minor:'0',basis:'Synthetic zero'}],reason:'Adjustment calculation'});
  const adjustedSnapshot=(await admin.query('SELECT snapshot FROM vehicle_payroll_calculations WHERE id=$1',[nextCalculation])).rows[0].snapshot;
  assert.deepEqual(adjustedSnapshot.adjustments.map((a:{amount:string})=>a.amount),['5000']);
  assert.equal(adjustedSnapshot.statements[0].topUpMinor,'5000');
  await approveVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),next.periodId,{reason:'Reviewed adjustment'});
  await lockVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),next.periodId,'Lock adjustment period');
  const postKey=randomUUID();
  const posts=await Promise.all([1,2].map(()=>postVehiclePayrollPayables(db,scope(poster),postKey,next.periodId,{reason:'Post adjusted period'})));
  assert.deepEqual(posts[0],posts[1]);
  assert.equal(posts[0]!.grossMinor,'155000');
  assert.equal(posts[0]!.netMinor,'155000');
  await assert.rejects(()=>postVehiclePayrollPayables(db,scope(poster),randomUUID(),next.periodId,{reason:'Duplicate posting'}));
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM vehicle_payroll_payables WHERE period_id=$1',[next.periodId])).rows[0].n,1);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM domain_events WHERE aggregate_id=$1 AND event_type='payroll.payables-posted'",[next.periodId])).rows[0].n,1);

  // Independent synthetic workshop periods with explicit non-default maximum totals.
  // Dates are ordered fixture policy revisions and completed periods, never live payroll configuration.
  const manager=people[4]!;
  await admin.query(`INSERT INTO vehicle_employee_profiles(id,organisation_id,site_id,staff_user_id,employment_class,employment_start,payroll_start,profile_revision)
    VALUES($1,$2,$3,$4,'permanent','2025-01-01','2025-01-01',1)`,[randomUUID(),org,site,manager]);
  const workshopPolicies=[
    {effectiveFrom:'2025-03-01',effectiveUntil:'2025-06-01',periodStart:'2025-03-01',periodEnd:'2025-04-01',handoverDate:'2025-03-15T12:00:00Z',
     technicianBaseMinor:'150000',technicianTopUpCapMinor:'400000',technicianMaxTotalMinor:'500000',
     managerBaseMinor:'1500000',managerTopUpCapMinor:'2000000',managerMaxTotalMinor:'3000000',
     technicianTopUp:'350000',managerTopUp:'1500000',retained:'1150000',gross:'3500000'},
    {effectiveFrom:'2025-06-01',effectiveUntil:null,periodStart:'2025-06-01',periodEnd:'2025-07-01',handoverDate:'2025-06-15T12:00:00Z',
     technicianBaseMinor:'200000',technicianTopUpCapMinor:'500000',technicianMaxTotalMinor:'600000',
     managerBaseMinor:'1600000',managerTopUpCapMinor:'1800000',managerMaxTotalMinor:'2800000',
     technicianTopUp:'400000',managerTopUp:'1200000',retained:'1400000',gross:'3400000'},
  ];
  let firstWorkshopPolicy:string|undefined;
  for(const [index,fixture] of workshopPolicies.entries()){
   const wp=await proposeVehiclePayrollPolicy(db,scope(maker),randomUUID(),'workshop',{
    currency:'GHS',effectiveFrom:fixture.effectiveFrom,effectiveUntil:fixture.effectiveUntil,
    servicingContributionMinor:'3000000',repairContributionMinor:'3000000',mixedWorkRule:'excluded',
    technicianBaseMinor:fixture.technicianBaseMinor,technicianTopUpCapMinor:fixture.technicianTopUpCapMinor,technicianMaxTotalMinor:fixture.technicianMaxTotalMinor,
    managerBaseMinor:fixture.managerBaseMinor,managerTopUpCapMinor:fixture.managerTopUpCapMinor,managerMaxTotalMinor:fixture.managerMaxTotalMinor
   },'Synthetic workshop maximum-total policy');
   await assert.rejects(()=>approveVehiclePayrollPolicy(db,scope(maker),randomUUID(),wp.proposalId,'Self review'));
   const {policyId:workshopPolicy}=await approveVehiclePayrollPolicy(db,scope(reviewer),randomUUID(),wp.proposalId,'Fixture independent approval');
   const storedMaxima=await admin.query(`SELECT technician_max_total_minor::text AS technician,manager_max_total_minor::text AS manager
     FROM vehicle_payroll_policy_revisions WHERE id=$1`,[workshopPolicy]);
   assert.deepEqual(storedMaxima.rows[0],{technician:fixture.technicianMaxTotalMinor,manager:fixture.managerMaxTotalMinor});
   if(firstWorkshopPolicy) await assert.rejects(()=>prepareVehiclePayrollPeriod(db,scope(maker),randomUUID(),'workshop',firstWorkshopPolicy!,fixture.periodStart,fixture.periodEnd,'Expired old revision'));
   else firstWorkshopPolicy=workshopPolicy;
   const draft=await prepareVehiclePayrollPeriod(db,scope(maker),randomUUID(),'workshop',workshopPolicy,fixture.periodStart,fixture.periodEnd,'Synthetic effective period');
   for(const [person,eligibilityClass] of [[employee,'technician'],[manager,'manager']] as const){
    const roster=await proposeVehiclePayrollRoster(db,scope(maker),randomUUID(),{periodId:draft.periodId,employeeId:person,eligibilityClass,eligibleFrom:fixture.periodStart,eligibleUntil:null,basisReference:'Synthetic eligible roster'});
    await approveVehiclePayrollRoster(db,scope(reviewer),randomUUID(),roster.proposalId,'Fixture independent approval');
   }
   // Same existing synthetic upstream seed pattern, with a distinct settled invoice and handover in each fixture period.
   const w=randomUUID(),releaseId=randomUUID(),invoiceId=randomUUID(),h=randomUUID(),upstream=await admin.connect();
   try{
    await upstream.query('BEGIN'); await upstream.query('SET LOCAL session_replication_role=replica');
    await upstream.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,service_kind)
     VALUES($1,$2,$3,$4,$5,$6,$7,100,'routine-maintenance')`,[w,org,site,randomUUID(),randomUUID(),randomUUID(),'PAY-MAX-'+index]);
    await upstream.query(`INSERT INTO vehicle_technical_release_decisions(id,organisation_id,site_id,work_order_id,completion_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason)
     VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,1,'Synthetic fixture')`,[releaseId,org,site,w,randomUUID(),randomUUID(),reviewer,randomUUID()]);
    await upstream.query(`INSERT INTO vehicle_invoice_revisions(id,organisation_id,site_id,work_order_id,invoice_id,revision,state,payer_party_id,currency_code,total_minor,source_snapshot,
     configuration_revision_id,checker_id,checker_grant_id,issuer_id,issuer_grant_id,number_text,content_sha256,checker_command_id,issuer_command_id)
     VALUES($1,$2,$3,$4,$5,1,'issued',$6,'GHS',4000000,'[]',$7,$8,$9,$10,$11,$12,repeat('b',64),$13,$14)`,
     [invoiceId,org,site,w,randomUUID(),randomUUID(),randomUUID(),maker,randomUUID(),reviewer,randomUUID(),'PAY-MAX-INV-'+index,randomUUID(),randomUUID()]);
    await upstream.query(`INSERT INTO vehicle_payment_allocations(id,organisation_id,site_id,payment_id,invoice_revision_id,amount_minor,currency_code,allocated_by,allocation_grant_id,command_id)
     VALUES($1,$2,$3,$4,$5,4000000,'GHS',$6,$7,$8)`,[randomUUID(),org,site,randomUUID(),invoiceId,reviewer,randomUUID(),randomUUID()]);
    await upstream.query(`INSERT INTO vehicle_g5_handover_decisions(id,organisation_id,site_id,work_order_id,technical_release_id,invoice_revision_id,
     paid_minor,currency_code,recipient_name,custody_reference,handover_notes,decided_by,decision_grant_id,command_id,created_at)
     VALUES($1,$2,$3,$4,$5,$6,4000000,'GHS','Fixture','Fixture','Fixture',$7,$8,$9,$10)`,[h,org,site,w,releaseId,invoiceId,reviewer,randomUUID(),randomUUID(),fixture.handoverDate]);
    await upstream.query('COMMIT');
   }catch(error){await upstream.query('ROLLBACK');throw error;}finally{upstream.release();}
   const proposed=await proposePayrollContribution(db,scope(maker),randomUUID(),{periodId:draft.periodId,workOrderId:w,classification:'servicing',ownership:'rg',basis:'Synthetic source',expectedRevision:0});
   await approvePayrollContribution(db,scope(reviewer),randomUUID(),proposed.id,{reason:'Fixture independent approval'});
   const calcId=randomUUID();
   await preparePayrollCalculation(db,scope(maker),calcId,draft.periodId,{deductions:[{employeeId:employee,minor:'0',basis:'Synthetic zero'},{employeeId:manager,minor:'0',basis:'Synthetic zero'}],reason:'Synthetic ceiling check'});
   const snapshot=(await admin.query('SELECT snapshot FROM vehicle_payroll_calculations WHERE id=$1',[calcId])).rows[0].snapshot;
   assert.equal(snapshot.policyId,workshopPolicy);
   assert.equal(snapshot.allocation.retainedMinor,fixture.retained);
   assert.deepEqual(snapshot.allocation.technicians.map((v:{topUpMinor:string;totalMinor:string})=>[v.topUpMinor,v.totalMinor]),[[fixture.technicianTopUp,fixture.technicianMaxTotalMinor]]);
   assert.deepEqual([snapshot.allocation.manager.topUpMinor,snapshot.allocation.manager.totalMinor],[fixture.managerTopUp,fixture.managerMaxTotalMinor]);
   const approvedWorkshop=await approveVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),draft.periodId,{reason:'Fixture independent calculation approval'});
   assert.equal(approvedWorkshop.statementCount,2);
   const statements=await admin.query('SELECT employee_id,base_minor::text AS base,top_up_minor::text AS top_up,net_minor::text AS net FROM remuneration_statement_revisions WHERE period_id=$1',[draft.periodId]);
   assert.deepEqual(statements.rows.find(row=>row.employee_id===employee),{employee_id:employee,base:fixture.technicianBaseMinor,top_up:fixture.technicianTopUp,net:fixture.technicianMaxTotalMinor});
   assert.deepEqual(statements.rows.find(row=>row.employee_id===manager),{employee_id:manager,base:fixture.managerBaseMinor,top_up:fixture.managerTopUp,net:fixture.managerMaxTotalMinor});
   await lockVehiclePayrollPeriod(db,scope(reviewer),randomUUID(),draft.periodId,'Synthetic lock');
   const payment=await postVehiclePayrollPayables(db,scope(poster),randomUUID(),draft.periodId,{reason:'Synthetic post'});
   assert.equal(payment.grossMinor,fixture.gross);
   assert.equal(payment.netMinor,fixture.gross);
  }
 }finally{
  await db.end();await admin.end();
  // The scoped fixture pools are already closed; do not forcibly terminate sessions or mask the primary test error.
  try { await owner.query('DROP DATABASE IF EXISTS '+name); } finally { await owner.end(); }
 }
});
