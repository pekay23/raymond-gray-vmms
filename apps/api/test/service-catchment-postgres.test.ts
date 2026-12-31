import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile,readdir } from 'node:fs/promises';
import { before,after,test } from 'node:test';
import pg from 'pg';
import Fastify from 'fastify';
import {digestBookingBody,bookingSignature} from '../src/platform-booking-envelope.js';
import {registerVehicleServicesCatchmentRoutes} from '../src/vehicle-services-catchment-routes.js';
import {reviewCatchmentV2Revision,readCatchmentV2Review} from '../src/service-catchment.js';
import type {Config} from '../src/config.js';
import { makePool,scoped } from '../src/db.js';
import { proposeVehicleBillingSource,approveVehicleBillingSource } from '../src/vehicle-billing-commands.js';
import { createLocationProvider } from '../src/catchment-location-provider.js';
import { saveCatchmentDraft,proposeCatchment,decideCatchment,quoteCatchment,approveCatchment,reviewCatchmentSafety,dispatchCatchment,
  proposeCatchmentActual,approveCatchmentActual,completeCatchment,readCatchment,grantCatchmentInsurer,
  bindCatchmentInsurer,submitCatchmentReferral,revokeCatchmentInsurer,recordCatchmentAccount,recordCatchmentMembership,revokeCatchmentMembership,approveCatchmentRoute } from '../src/service-catchment.js';

const ownerUrl=process.env.CATCHMENT_TEST_OWNER_URL,runtimeUrl=process.env.CATCHMENT_TEST_RUNTIME_URL;
if(!ownerUrl||!runtimeUrl) test('catchment PostgreSQL tests require isolated local fixture URLs',{skip:true},()=>{});
else {
 const ownerTarget=new URL(ownerUrl),runtimeTarget=new URL(runtimeUrl);
 assert.equal(ownerTarget.hostname,'127.0.0.1');assert.equal(runtimeTarget.hostname,'127.0.0.1');
 assert.equal(ownerTarget.pathname,'/synthetic');assert.equal(runtimeTarget.pathname,'/synthetic');
 assert.equal(ownerTarget.port,runtimeTarget.port);assert.equal(runtimeTarget.username,'vmms_runtime');
 const name='vmms_catchment_'+randomBytes(6).toString('hex');
 const admin=new pg.Pool({connectionString:ownerUrl});
 ownerTarget.pathname='/'+name;runtimeTarget.pathname='/'+name;
 const owner=new pg.Pool({connectionString:ownerTarget.toString()}),runtime=makePool(runtimeTarget.toString());
 const org=randomUUID(),site=randomUUID(),otherSite=randomUUID(),maker=randomUUID(),approver=randomUUID(),operator=randomUUID(),
  outsider=randomUUID(),party=randomUUID(),customer=randomUUID(),vehicle=randomUUID(),visit=randomUUID(),order=randomUUID(),
  request=randomUUID(),ev=randomUUID(),qualification=randomUUID();
 const scope=(actorId=maker,siteId=site)=>({organisationId:org,siteId,actorId});
 const key=randomUUID;
 const now=new Date(),start=new Date(now.getTime()-86400000).toISOString();
 const zone={reference:{lat:0,lng:0},method:'radial',boundary:'review',radiusMetres:40000,polygon:null,
  boundaryToleranceMetres:20,effectiveFrom:start,effectiveUntil:null,operatingTerms:'Synthetic',operatingHours:{timeZone:'Africa/Accra',weekly:Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440})),exceptions:[]}};
 const tariff={currency:'GHS',service:'recovery',vehicleClass:'test',equipmentClass:'test',payerAccountId:null,
  effectiveFrom:start,effectiveUntil:null,validMinutes:60,baseMinor:'10000',perKmMinor:'1000',legs:['loaded'],
  inboundPremium:{kind:'fixed',value:'500'},timePremiums:[],timeZone:'Africa/Accra',premiumBasis:'base-and-mileage',
  stacking:'all',extras:{},taxBps:null,rounding:'half-up-minor'};
 const location=(lat:number)=>({address:'Synthetic location',point:{lat,lng:0},source:'manual',
  capturedAt:now.toISOString(),confidence:'verified',evidence:'Synthetic verification'});
 const provider=createLocationProvider({});
 let manualRouteId='';
 before(async()=>{
  await admin.query('CREATE DATABASE '+name);
  const dir=new URL('../migrations/',import.meta.url);
  for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())
   try{await owner.query(await readFile(new URL(file,dir),'utf8'));}catch(e){throw new Error('Migration '+file,{cause:e});}
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4),($5,$2,$6,$7)',[site,org,'T','Synthetic',otherSite,'U','Other']);
  for(const id of [maker,approver,operator,outsider]){
   await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[id,'test-'+id,'synthetic']);
   await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,site]);
  }
  const grants:[string,string][]=[
   [maker,'finance.source.propose'],[approver,'finance.source.approve'],[maker,'ev.assessment.read'],[approver,'ev.assessment.read'],[maker,'catchment.route.approve'],[maker,'catchment.membership.manage'],[maker,'catchment.policy.prepare'],[maker,'catchment.quote.prepare'],[maker,'catchment.read'],[maker,'catchment.complete'],
   [maker,'catchment.dispatch'],[maker,'catchment.insurer.manage'],[approver,'catchment.policy.approve'],
   [approver,'catchment.payer.record'],[approver,'catchment.safety.review'],
   [outsider,'catchment.insurer.submit'],[outsider,'catchment.insurer.read']
  ];
  for(const [actor,cap] of grants)await owner.query(`INSERT INTO staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic',clock_timestamp()-interval '1 day')`,[key(),org,site,actor,cap]);
  await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic payer')",[party,org]);
  await owner.query("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Test','000','test@example.invalid')",[customer,org]);
  await owner.query("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,'WVWZZZ1JZXW000001','TEST','Test','Test')",[vehicle,org,customer]);
  await owner.query('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[visit,org,site,vehicle]);
  await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order'),($4,$2,$3,'service-request')",[order,org,site,request]);
  await owner.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,
   client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking)
   VALUES($1,$2,$3,$4,$5,$6,'TEST-ORDER',0,$7,'TEST',1,'EV','unknown')`,[order,org,site,visit,customer,vehicle,party]);
  await owner.query(`INSERT INTO service_requests(id,organisation_id,site_id,version,status,source_channel,concern,created_by,work_order_id)
   VALUES($1,$2,$3,1,'converted','test','Synthetic', $4,$5)`,[request,org,site,maker,order]);
  await owner.query("INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6)",[ev,org,site,'a'.repeat(64),maker,order]);
  await owner.query(`INSERT INTO staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,qualification_revision,
   state,evidence_reference,assessed_by,assessed_at,valid_from,powertrain_classes)
   VALUES($1,$2,$3,$4,'RECOVERY',1,'accepted','Synthetic',$5,now(),now()-interval '1 day',ARRAY['EV'])`,[qualification,org,site,operator,approver]);
 });
 after(async()=>{await runtime.end();await owner.end();try{await admin.query('DROP DATABASE IF EXISTS '+name);}finally{await admin.end();}});
 test('approved policies, scoped quote, independent approval, safety hold and reconciled completion',async()=>{
  const draft=await saveCatchmentDraft(runtime,scope(),key(),{kind:'zone',editorState:{values:{lat:''}},replaces:null,reason:'Incomplete synthetic draft'});
  await assert.rejects(()=>decideCatchment(runtime,scope(approver),key(),draft.id,{approved:true,evidenceId:ev,reason:'Cannot approve draft'}),/complete proposal/);
  const noHours={...zone,operatingHours:undefined};
  const incomplete=await proposeCatchment(runtime,scope(),key(),{kind:'zone',payload:noHours,reason:'Missing schedule'});
  await assert.rejects(()=>decideCatchment(runtime,scope(approver),key(),incomplete.id,{approved:true,evidenceId:ev,reason:'Missing schedule'}),/operating hours/);
  const z=await proposeCatchment(runtime,scope(),key(),{kind:'zone',payload:zone,reason:'Synthetic'});
  const t=await proposeCatchment(runtime,scope(),key(),{kind:'tariff',payload:tariff,reason:'Synthetic'});
  await assert.rejects(()=>decideCatchment(runtime,scope(),key(),z.id,{approved:true,evidenceId:ev,reason:'Self'}));
  for(const p of [z,t])await decideCatchment(runtime,scope(approver),key(),p.id,{approved:true,evidenceId:ev,reason:'Synthetic approval'});
  const account=await recordCatchmentAccount(runtime,scope(),key(),{partyId:party,vehicleId:vehicle,registeredAddress:'Synthetic',accraBased:true,evidenceId:ev,reason:'Synthetic verification'});
  const route=await approveCatchmentRoute(runtime,scope(),key(),{from:{lat:1,lng:0},to:{lat:0,lng:0},metres:2000,evidenceId:ev,reason:'Synthetic road estimate'});
  manualRouteId=route.id;
  const incident=key(),recovery=key();
  await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-incident')",[incident,org,site]);
  await owner.query('INSERT INTO vehicle_incidents(id,organisation_id,site_id,source_request_id) VALUES($1,$2,$3,$4)',[incident,org,site,request]);
  await owner.query("INSERT INTO vehicle_recovery_requests(id,organisation_id,site_id,incident_id,requested_by,reason) VALUES($1,$2,$3,$4,$5,'Synthetic')",[recovery,org,site,incident,maker]);
  const body={requestId:request,recoveryRequestId:recovery,zoneId:z.id,tariffId:t.id,kind:'recovery',pickup:location(1),destination:location(0),
   pickupRoadEstimateId:null,destinationRoadEstimateId:null,customerAccountId:account.id,membershipId:null,destinationAgreed:true,payerKind:'customer',payerPartyId:party,
   vehicleClass:'test',equipmentClass:'test',legs:[{kind:'loaded',from:{lat:1,lng:0},to:{lat:0,lng:0},metres:'2000',source:'approved-manual',evidence:manualRouteId}],
   holiday:false,extras:[],evidenceId:ev,reason:'Synthetic quote',expectedVersion:null};
  const command=key();
  const [first,replay]=await Promise.all([quoteCatchment(runtime,scope(),command,body,provider),quoteCatchment(runtime,scope(),command,body,provider)]);
  assert.deepEqual(first,replay);
  const view=await readCatchment(runtime,scope(),request,'00000000-0000-4000-8000-000000000001',false);
  const quoteId=view.quotes[0]!.id;
  await assert.rejects(()=>readCatchment(runtime,scope(outsider),request,key(),false));
  assert.equal(await scoped(runtime,scope(maker,otherSite),async c=>(await c.query('SELECT id FROM service_catchment_cases')).rowCount),0);
  const approved=await approveCatchment(runtime,scope(approver),key(),first.id,{expectedVersion:1,quoteId,evidenceId:ev,reason:'Payer evidence'});
  const hold=key();
  await owner.query("INSERT INTO holds(id,organisation_id,site_id,work_order_id,category,severity,reason,source,owner_id) VALUES($1,$2,$3,$4,'safety','stop','Synthetic hold','test',$5)",[hold,org,site,order,approver]);
  const review={expectedVersion:approved.version,quoteId,operatorId:operator,qualificationId:qualification,equipmentReference:'Synthetic equipment',evidenceId:ev,reason:'Technical suitability'};
  await assert.rejects(()=>reviewCatchmentSafety(runtime,scope(approver),key(),first.id,review),/stop hold/);
  // A dispatch attempt without an authorised review is blocked while the hold is open.
  await assert.rejects(()=>dispatchCatchment(runtime,scope(),key(),first.id,{expectedVersion:approved.version,reviewId:key(),availabilityEvidenceId:ev,reason:'Attempt'}),/technical suitability/);
  // Synthetic pre-existing technical resolution fixture, separate from the dispatch command.
  await owner.query(`INSERT INTO work_order_hold_resolutions(id,organisation_id,site_id,work_order_id,hold_id,
   resolved_by,resolved_at,resolution,authority_decision) VALUES($1,$2,$3,$4,$5,$6,now(),'Synthetic resolution',$7)`,
   [key(),org,site,order,hold,approver,JSON.stringify({grant:{id:'synthetic'},qualification:{id:'synthetic'},assignment:{id:'synthetic'},decidedAt:now.toISOString()})]);
  await assert.rejects(()=>reviewCatchmentSafety(runtime,scope(approver),key(),first.id,review),/issued EV or hybrid assessment/);
  const evCase=key();
  await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'ev-assessment')",[evCase,org,site]);
  await owner.query('INSERT INTO ev_assessment_cases(id,organisation_id,site_id,work_order_id,version) VALUES($1,$2,$3,$4,3)',[evCase,org,site,order]);
  const grantId=(await owner.query("SELECT id FROM staff_authority_grants WHERE staff_user_id=$1 AND capability='catchment.safety.review'",[approver])).rows[0].id;
  for(const [revision,holdOpen] of [[1,true],[2,false]] as const){
   const command=key();
   await owner.query("INSERT INTO command_receipts(organisation_id,site_id,actor_id,command_id,fingerprint,response) VALUES($1,$2,$3,$4,'synthetic','{}')",[org,site,approver,command]);
   await owner.query(`INSERT INTO ev_assessment_revisions(id,organisation_id,site_id,case_id,revision,state,content,content_sha256,reason,actor_id,reviewer_grant_id,reviewer_grant_revision,command_id)
    VALUES($1,$2,$3,$4,$5,'issued',$6,$7,'Synthetic assessment',$8,$9,1,$10)`,
    [key(),org,site,evCase,revision,JSON.stringify({safetyHoldOpen:holdOpen}),'b'.repeat(64),approver,grantId,command]);
   if(holdOpen)await assert.rejects(()=>reviewCatchmentSafety(runtime,scope(approver),key(),first.id,review),/issued EV or hybrid assessment/);
  }
  const reviewed=await reviewCatchmentSafety(runtime,scope(approver),key(),first.id,review);
  const reviewedView=await readCatchment(runtime,scope(),request,key(),false);
  const reviewId=reviewedView.reviews[0]!.id as string;
  const dispatched=await dispatchCatchment(runtime,scope(),key(),first.id,{expectedVersion:reviewed.version,reviewId,availabilityEvidenceId:ev,reason:'Available'});
  const revised=await quoteCatchment(runtime,scope(),key(),{...body,expectedVersion:dispatched.version,reason:'Supplementary route review'},provider);
  const updatedView=await readCatchment(runtime,scope(),request,key(),false);
  const revisedQuote=updatedView.quotes[0]!.id as string;
  assert.notEqual(revisedQuote,quoteId);
  await assert.rejects(()=>dispatchCatchment(runtime,scope(),key(),first.id,{expectedVersion:revised.version,reviewId,availabilityEvidenceId:ev,reason:'Old review'}));
  const reapproved=await approveCatchment(runtime,scope(approver),key(),first.id,{expectedVersion:revised.version,quoteId:revisedQuote,evidenceId:ev,reason:'Supplementary consent'});
  const rereviewed=await reviewCatchmentSafety(runtime,scope(approver),key(),first.id,{...review,expectedVersion:reapproved.version,quoteId:revisedQuote});
  const reread=await readCatchment(runtime,scope(),request,key(),false);
  const redispatched=await dispatchCatchment(runtime,scope(),key(),first.id,{expectedVersion:rereviewed.version,
    reviewId:reread.reviews[0]!.id,availabilityEvidenceId:ev,reason:'Resume approved route'});
  const actual=await proposeCatchmentActual(runtime,scope(),key(),first.id,{expectedVersion:redispatched.version,quoteId:revisedQuote,
    legs:[{kind:'loaded',from:{lat:1,lng:0},to:{lat:0,lng:0},metres:'2500',source:'approved-manual',evidence:'Synthetic actual'}],
    evidenceId:ev,reason:'Mileage reconciled'});
  const confirmed=await approveCatchmentActual(runtime,scope(approver),key(),first.id,{expectedVersion:actual.version,actualId:actual.id,evidenceId:ev,reason:'Supplementary approval'});
  const completed=await completeCatchment(runtime,scope(),key(),first.id,{expectedVersion:confirmed.version,actualId:actual.id,evidenceId:ev,reason:'Billing handoff'});
  assert.ok(completed.version>confirmed.version);
  const payerEvidence=key();
  await owner.query("INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id) VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6)",[payerEvidence,org,site,'c'.repeat(64),approver,order]);
  // The actual approval uses ev in this fixture, so use a separate source evidence record.
  const billing={proposalId:key(),workOrderId:order,kind:'approved-external',sourceRecordId:actual.id,currency:'GHS',amountMinor:'13000',
    evidenceId:payerEvidence,payerApprovalEvidenceId:ev,reason:'Synthetic billing handoff'};
  await assert.rejects(()=>proposeVehicleBillingSource(runtime,scope(),key(),{...billing,amountMinor:'1'}),/completed approved recovery actuals/);
  await proposeVehicleBillingSource(runtime,scope(),key(),billing);
  await approveVehicleBillingSource(runtime,scope(approver),key(),{proposalId:billing.proposalId,approvedSourceId:key(),approvalReference:'Synthetic finance approval'});

 });
 test('home package entitlement is separate from geography and cannot be consumed twice',async()=>{
  const zoneId=(await owner.query("SELECT p.id FROM service_catchment_proposals p JOIN service_catchment_decisions d ON d.proposal_id=p.id WHERE p.kind='zone' AND d.approved")).rows[0].id as string;
  const accountId=(await owner.query('SELECT id FROM catchment_customer_accounts LIMIT 1')).rows[0].id as string;
  const membership=await recordCatchmentMembership(runtime,scope(),key(),{accountId,packageReference:'Synthetic package',
   services:['home'],benefitMinor:'3000',allowedUses:1,effectiveFrom:start,effectiveUntil:new Date(Date.now()+86400000).toISOString(),
   evidenceId:ev,reason:'Synthetic package terms'});
  const policy=await proposeCatchment(runtime,scope(),key(),{kind:'tariff',payload:{...tariff,service:'home',legs:['base-pickup']},reason:'Synthetic home tariff'});
  await decideCatchment(runtime,scope(approver),key(),policy.id,{approved:true,evidenceId:ev,reason:'Synthetic approval'});
  async function newRequest(){
   const id=key();
   await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",[id,org,site]);
   await owner.query("INSERT INTO service_requests(id,organisation_id,site_id,version,status,source_channel,concern,created_by,work_order_id) VALUES($1,$2,$3,1,'converted','test','Synthetic',$4,$5)",[id,org,site,maker,order]);
   return id;
  }
  const ids=[await newRequest(),await newRequest()];
  const payload=(requestId:string)=>({requestId,recoveryRequestId:null,zoneId,tariffId:policy.id,kind:'home',pickup:location(0),destination:null,
   pickupRoadEstimateId:null,destinationRoadEstimateId:null,customerAccountId:accountId,membershipId:membership.id,
   destinationAgreed:false,payerKind:'customer',payerPartyId:party,vehicleClass:'test',equipmentClass:'test',
   legs:[{kind:'base-pickup',from:{lat:1,lng:0},to:{lat:0,lng:0},metres:'1000',source:'approved-manual',evidence:manualRouteId}],
   holiday:false,extras:[],evidenceId:ev,reason:'Synthetic',expectedVersion:null});
  const cases=await Promise.all(ids.map(id=>quoteCatchment(runtime,scope(),key(),payload(id),provider)));
  const views=await Promise.all(ids.map(id=>readCatchment(runtime,scope(),id,key(),false)));
  const quotes=views.map(v=>v.quotes[0]!.id);
  const membershipQuote=views[0]!.quotes[0]!;
  assert.ok('snapshot' in membershipQuote);
  const benefit=membershipQuote.snapshot.benefit;
  assert.equal(benefit.status,'applied');
  assert.ok(benefit.coveredServices.includes('home'));
  assert.ok(benefit.excludedServices.includes('recovery'));
  await approveCatchment(runtime,scope(approver),key(),cases[0]!.id,{expectedVersion:1,quoteId:quotes[0],evidenceId:ev,reason:'Approved'});
  await assert.rejects(()=>approveCatchment(runtime,scope(approver),key(),cases[1]!.id,{expectedVersion:1,quoteId:quotes[1],evidenceId:ev,reason:'Attempt'}),/entitlement changed/);
  const revised=await quoteCatchment(runtime,scope(),key(),{...payload(ids[1]!),expectedVersion:1},provider);
  const view=await readCatchment(runtime,scope(),ids[1]!,key(),false);
  assert.equal(view.quotes.length,2);
  const [newQuote,oldQuote]=view.quotes;
  assert.ok(newQuote&&'snapshot' in newQuote&&oldQuote&&'snapshot' in oldQuote);
  assert.notEqual(newQuote.snapshot.price.totalMinor,oldQuote.snapshot.price.totalMinor);
  assert.equal(revised.version,2);
  const successor=await proposeCatchment(runtime,scope(),key(),{kind:'tariff',supersedesId:policy.id,
   payload:{...tariff,service:'home',legs:['base-pickup'],effectiveFrom:new Date().toISOString(),baseMinor:'20000'},reason:'Synthetic replacement'});
  await decideCatchment(runtime,scope(approver),key(),successor.id,{approved:true,evidenceId:ev,reason:'Synthetic replacement approval'});
  const replacementRequest=await newRequest();
  await assert.rejects(()=>quoteCatchment(runtime,scope(),key(),payload(replacementRequest),provider),/current approved policy/);
  await quoteCatchment(runtime,scope(),key(),{...payload(replacementRequest),tariffId:successor.id,membershipId:null},provider);
  const historical=await readCatchment(runtime,scope(),ids[1]!,key(),false);
  assert.deepEqual(historical.quotes,view.quotes);
  await revokeCatchmentMembership(runtime,scope(),key(),membership.id,{reason:'Synthetic revocation'},false);
  await assert.rejects(()=>quoteCatchment(runtime,scope(),key(),{...payload(ids[1]!),tariffId:successor.id,expectedVersion:2},provider),/current verified membership/);
 });
 test('insurer referral requires explicit account and vehicle access; revocation blocks replay',async()=>{
  const access=await grantCatchmentInsurer(runtime,scope(),key(),{actorId:outsider,partyId:party,vehicleId:vehicle,evidenceId:ev,reason:'Synthetic access'});
  const command=key(),body={accessId:access.id,concern:'Synthetic referral',kind:'recovery'};
  const referral=await submitCatchmentReferral(runtime,scope(outsider),command,body);
  assert.equal((await readCatchment(runtime,scope(outsider),referral.id,key(),true)).request.id,referral.id);
  await assert.rejects(()=>readCatchment(runtime,scope(outsider),request,key(),true));
  await revokeCatchmentInsurer(runtime,scope(),key(),access.id,{reason:'Synthetic revocation'});
  await assert.rejects(()=>submitCatchmentReferral(runtime,scope(outsider),command,body));
  await assert.rejects(()=>readCatchment(runtime,scope(outsider),referral.id,key(),true));
 });

 test('signed v2 requests, replay, scoped tracking, review and revision invalidation',async()=>{
  const account=(await owner.query('SELECT id FROM catchment_customer_accounts WHERE vehicle_id=$1',[vehicle])).rows[0].id;
  const link=key(),secret='synthetic-v2-secret-'.repeat(3),external=key();
  await owner.query('INSERT INTO catchment_v2_identity_links(id,organisation_id,site_id,customer_subject,vehicle_reference,account_id,evidence_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [link,org,site,'subject-a','vehicle-a',account,ev]);
  for(const cap of ['catchment.integration.submit','catchment.integration.read','catchment.integration.consent','finance.invoice.read'])
   await owner.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
    VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic',now()-interval '1 day')`,[key(),org,site,maker,cap]);
  const config={CATCHMENT_V2_ENABLED:'true',CATCHMENT_V2_CONTRACT_CONFIRMED:'true',CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED:'true',
   CATCHMENT_V2_ORGANISATION_ID:org,CATCHMENT_V2_SITE_ID:site,CATCHMENT_V2_ACTOR_ID:maker,
   CATCHMENT_V2_KEYS:JSON.stringify([{id:'test-key',secret,from:start,until:new Date(Date.now()+86400000).toISOString()}])} as Config;
  const app=Fastify();app.setErrorHandler((err,_req,reply)=>reply.code((err as {status?:number}).status??400).send({error:err instanceof Error?err.message:'error'}));
  registerVehicleServicesCatchmentRoutes(app,runtime,config);
  const paths={submission:'/api/v1/integrations/vehicle-services/v2/requests',tracking:'/api/v1/integrations/vehicle-services/v2/tracking',
   approval:'/api/v1/integrations/vehicle-services/v2/approvals'};
  async function send(path:string,body:unknown,deliveryId=key(),signedPath=path,timestamp=new Date().toISOString()){
   const bytes=Buffer.from(JSON.stringify(body));const h={keyId:'test-key',timestamp,deliveryId,bodyDigest:digestBookingBody(bytes)};
   return app.inject({method:'POST',url:path,headers:{'content-type':'application/json','x-vehicle-services-key-id':h.keyId,
    'x-vehicle-services-timestamp':h.timestamp,'x-vehicle-services-delivery-id':h.deliveryId,
    'x-vehicle-services-body-sha256':h.bodyDigest,'x-vehicle-services-signature':bookingSignature(Buffer.from(secret),'POST',signedPath,h)},payload:bytes});
  }
  const body={contractVersion:2,externalRequestId:external,revision:1,customerSubject:'subject-a',vehicleReference:'vehicle-a',
   service:'home',pickup:{address:'Synthetic',point:{lat:0,lng:0},correctedByCustomer:true,
    capture:{source:'manual',capturedAt:now.toISOString(),accuracyMetres:null}},destination:null,condition:'Synthetic',destinationAgreement:false};
  const zone=await send('/api/v1/integrations/vehicle-services/v2/zone',{contractVersion:2});
  assert.equal(zone.statusCode,200,zone.body);assert.equal(zone.json().radiusMetres,40000);
  assert.equal(zone.headers['cache-control'],'no-store');
  const delivery=key(),first=await send(paths.submission,body,delivery);
  assert.equal(first.statusCode,200,first.body);const receipt=first.json();assert.equal(receipt.state,'manual-review');
  assert.deepEqual((await send(paths.submission,body,delivery)).json(),receipt);
  assert.equal((await send(paths.submission,{...body,condition:'changed'},delivery)).statusCode,409);
  assert.equal((await send(paths.submission,body,key(),paths.tracking)).statusCode,401);
  assert.equal((await send(paths.submission,body,key(),paths.submission,start)).statusCode,401);
  assert.equal((await send(paths.tracking,{contractVersion:2,externalRequestId:external,customerSubject:'other'})).statusCode,404);
  assert.equal((await send(paths.tracking,{contractVersion:2,externalRequestId:external,customerSubject:'subject-a'})).statusCode,200);
  const privateInvoice=await send('/api/v1/integrations/vehicle-services/v2/invoice',
   {contractVersion:2,externalRequestId:external,customerSubject:'subject-a',invoiceId:key()});
  assert.equal(privateInvoice.statusCode,404);
  await owner.query("UPDATE service_requests SET work_order_id=$1,status='converted' WHERE id=$2",[order,receipt.requestId]);
  const zoneId=(await owner.query("SELECT p.id FROM service_catchment_proposals p JOIN service_catchment_decisions d ON d.proposal_id=p.id WHERE p.kind='zone' AND d.approved LIMIT 1")).rows[0].id;
  const tariffId=(await owner.query("SELECT id FROM service_catchment_proposals WHERE kind='tariff' AND payload->>'service'='home' ORDER BY revision DESC LIMIT 1")).rows[0].id;
  const quote={requestId:receipt.requestId,recoveryRequestId:null,zoneId,tariffId,kind:'home',pickup:location(0),destination:null,
   pickupRoadEstimateId:null,destinationRoadEstimateId:null,customerAccountId:account,membershipId:null,destinationAgreed:false,
   payerKind:'customer',payerPartyId:party,vehicleClass:'test',equipmentClass:'test',legs:[{kind:'base-pickup',from:{lat:1,lng:0},to:{lat:0,lng:0},
   metres:'1000',source:'approved-manual',evidence:manualRouteId}],holiday:false,extras:[],evidenceId:ev,reason:'Synthetic',expectedVersion:null};
  await assert.rejects(()=>quoteCatchment(runtime,scope(),key(),quote,provider),/Review the latest/);
  await reviewCatchmentV2Revision(runtime,scope(),key(),receipt.requestId,{revision:1,evidenceId:ev,reason:'Verified synthetic request'});
  const caseRecord=await quoteCatchment(runtime,scope(),key(),quote,provider);
  const tracked=await send(paths.tracking,{contractVersion:2,externalRequestId:external,customerSubject:'subject-a'});
  assert.equal(tracked.statusCode,200,tracked.body);const q=tracked.json().quote;
  assert.equal(q.details.tariffVersionId,tariffId);assert.equal(q.details.legs[0].metres,'2000');
  assert.equal(q.details.payer,'customer');
  assert.equal(q.details.entitlement.status,'not-selected');
  assert.equal(q.details.entitlement.excludedServices,null);
  assert.equal(q.details.disclosure.reason,'safety-review-required');
  const decision={contractVersion:2,externalRequestId:external,customerSubject:'subject-a',quoteId:q.id,
    disclosureDigest:q.details.disclosure.digest,decision:'accept',consentReference:'synthetic-accept'};
  assert.equal((await send(paths.approval,decision)).statusCode,409);
  await reviewCatchmentSafety(runtime,scope(approver),key(),caseRecord.id,{expectedVersion:1,quoteId:q.id,
    operatorId:operator,qualificationId:qualification,equipmentReference:'Synthetic equipment',evidenceId:ev,reason:'Synthetic review'});
  const ready=(await send(paths.tracking,{contractVersion:2,externalRequestId:external,customerSubject:'subject-a'})).json().quote;
  assert.equal(ready.details.disclosure.customerMayAccept,true);
  const accepted={...decision,disclosureDigest:ready.details.disclosure.digest};
  let replayGateway:(()=>Promise<Response>)|undefined;
  if(process.env.VMMS_VEHICLE_SERVICES_CANDIDATE&&process.env.VMMS_VS_EXTENDED==='true'){
   const gateway=await import(process.env.VMMS_VEHICLE_SERVICES_CANDIDATE+'/src/lib/catchment/v2-gateway.ts');
   const fetcher=async(url:URL|string|Request,init?:RequestInit)=>{
    const r=await app.inject({method:'POST',url:new URL(String(url)).pathname,
     headers:Object.fromEntries(new Headers(init?.headers).entries()),payload:String(init?.body)});
    return new Response(r.body,{status:r.statusCode,headers:{'content-type':'application/json'}});
   };
   const deps={env:{VMMS_CATCHMENT_V2_ENABLED:'true',VMMS_CATCHMENT_V2_CONTRACT_CONFIRMED:'true',
    VMMS_ORIGIN:'https://vmms.example.test',VEHICLE_SERVICES_ORIGIN:'https://services.example.test',
    VMMS_V2_KEY_ID:'test-key',VMMS_V2_HMAC_SECRET:secret},ready:true,quoteAcceptanceReady:true,fetcher,
    identity:{async resolve(){return {subject:'subject-a',vehicleReferences:['vehicle-a']};},
     async recordConsent(_l:unknown,d:{deliveryId:string}){return 'synthetic-gateway-'+d.deliveryId;}}};
   const payload={externalRequestId:external,deliveryId:key(),quoteId:q.id,
    disclosureDigest:ready.details.disclosure.digest,decision:'accept',consent:true};
   replayGateway=()=>gateway.handleV2(new Request('https://services.example.test/api/catchment-v2/approval',{
    method:'POST',headers:{origin:deps.env.VEHICLE_SERVICES_ORIGIN,'content-type':'application/json'},body:JSON.stringify(payload)
   }),'approval',deps);
   assert.equal((await replayGateway()).status,200);
  }

  const acceptId=key(),acceptedResponse=await send(paths.approval,accepted,acceptId);
  assert.equal(acceptedResponse.statusCode,200,acceptedResponse.body);
  assert.equal((await send(paths.approval,{...accepted,customerSubject:'other'})).statusCode,404);
  assert.equal((await send(paths.approval,accepted)).statusCode,409);
  assert.equal((await send(paths.approval,{...accepted,disclosureDigest:'f'.repeat(64)})).statusCode,409);
  // An explicit insurer access must be bound to this request and vehicle.
  const insurerParty=key(),insurerExternal=key();
  await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic insurer')",[insurerParty,org]);
  await owner.query("INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,'catchment.insurer.approve',1,$4,'Synthetic',now()-interval '1 day')",[key(),org,site,outsider]);
  const insurerReceipt=await send(paths.submission,{...body,externalRequestId:insurerExternal});
  assert.equal(insurerReceipt.statusCode,200,insurerReceipt.body);
  const insurerRequest=insurerReceipt.json().requestId;
  await owner.query("UPDATE service_requests SET work_order_id=$1,status='converted' WHERE id=$2",[order,insurerRequest]);
  await reviewCatchmentV2Revision(runtime,scope(),key(),insurerRequest,{revision:1,evidenceId:ev,reason:'Synthetic review'});
  const insurerAccess=await grantCatchmentInsurer(runtime,scope(),key(),{actorId:outsider,partyId:insurerParty,vehicleId:vehicle,evidenceId:ev,reason:'Synthetic access'});
  const insurerQuote={...quote,requestId:insurerRequest,payerKind:'insurer',payerPartyId:insurerParty};
  await assert.rejects(()=>quoteCatchment(runtime,scope(),key(),insurerQuote,provider),/payer and vehicle/);
  await bindCatchmentInsurer(runtime,scope(),key(),insurerRequest,{accessId:insurerAccess.id,reason:'Synthetic payer referral'});
  await assert.rejects(()=>quoteCatchment(runtime,scope(),key(),{...insurerQuote,payerKind:'customer'},provider),/verified customer request/);
  const insurerCase=await quoteCatchment(runtime,scope(),key(),insurerQuote,provider);
  const insurerTrack=(await send(paths.tracking,{contractVersion:2,externalRequestId:insurerExternal,customerSubject:'subject-a'})).json().quote;
  assert.equal(insurerTrack.details.payer,'insurer');
  assert.equal(insurerTrack.details.disclosure.reason,'insurer-approval-required');
  assert.equal((await send(paths.approval,{...accepted,externalRequestId:insurerExternal,quoteId:insurerTrack.id,
    disclosureDigest:insurerTrack.details.disclosure.digest,consentReference:'insurer-accept'})).statusCode,409);
  await assert.rejects(()=>approveCatchment(runtime,scope(approver),key(),insurerCase.id,{expectedVersion:1,
    quoteId:insurerTrack.id,evidenceId:ev,reason:'Wrong payer'}),/matching payer/);
  await revokeCatchmentInsurer(runtime,scope(),key(),insurerAccess.id,{reason:'Synthetic revocation'});
  await assert.rejects(()=>approveCatchment(runtime,scope(outsider),key(),insurerCase.id,{expectedVersion:1,
    quoteId:insurerTrack.id,evidenceId:ev,reason:'Revoked'},true));
  await assert.rejects(()=>readCatchment(runtime,scope(outsider),insurerRequest,key(),true));

  if(process.env.VMMS_VEHICLE_SERVICES_CANDIDATE){
   // Exercise the actual isolated Vehicle Services gateway against Fastify.
   const gateway=await import(process.env.VMMS_VEHICLE_SERVICES_CANDIDATE+'/src/lib/catchment/v2-gateway.ts');
   const fetcher=async(url:URL|string|Request,init?:RequestInit)=>{
    const response=await app.inject({method:'POST',url:new URL(String(url)).pathname,
     headers:Object.fromEntries(new Headers(init?.headers).entries()),payload:String(init?.body)});
    return new Response(response.body,{status:response.statusCode,headers:{'content-type':'application/json'}});
   };
   const env={VMMS_CATCHMENT_V2_ENABLED:'true',VMMS_CATCHMENT_V2_CONTRACT_CONFIRMED:'true',
    VMMS_ORIGIN:'https://vmms.example.test',VEHICLE_SERVICES_ORIGIN:'https://services.example.test',
    VMMS_V2_KEY_ID:'test-key',VMMS_V2_HMAC_SECRET:secret};
   const deps={env,ready:true,fetcher,identity:{async resolve(){return {subject:'subject-a',vehicleReferences:['vehicle-a']};},
    async recordConsent(_link:unknown,d:{deliveryId:string}){return 'synthetic-gateway-'+d.deliveryId;}}};
   const browser=(value:unknown)=>new Request('https://services.example.test/api/catchment-v2/tracking',{
    method:'POST',headers:{origin:env.VEHICLE_SERVICES_ORIGIN,'content-type':'application/json'},body:JSON.stringify(value)});
   const mismatched=await gateway.handleV2(browser({externalRequestId:external,deliveryId:key()}),'tracking',deps);
   if(process.env.VMMS_VS_EXTENDED==='true'){
    assert.equal(mismatched.status,200);
    const newSubmission=await gateway.handleV2(browser({externalRequestId:key(),deliveryId:key(),revision:1,
     vehicleReference:'vehicle-a',service:'home',pickup:body.pickup,destination:null,condition:'Synthetic',
     destinationAgreement:false}),'submission',deps);
    assert.equal(newSubmission.status,200);
    const callback=await gateway.handleV2(browser({externalRequestId:external,deliveryId:key(),quoteId:null,disclosureDigest:null,
     decision:'callback',consent:true}),'approval',deps);
    assert.equal(callback.status,200);
    const accept=await gateway.handleV2(browser({externalRequestId:external,deliveryId:key(),quoteId:q.id,disclosureDigest:q.details.disclosure.digest,
     decision:'accept',consent:true}),'approval',deps);
    assert.equal(accept.status,409);
   }else assert.equal(mismatched.status,502,'Existing strict VS projection must reject the unconfirmed extension');
  }
  const consent={contractVersion:2,externalRequestId:external,customerSubject:'subject-a',quoteId:null,disclosureDigest:null,decision:'callback',consentReference:'synthetic-consent'};
  const consentId=key();assert.equal((await send(paths.approval,consent,consentId)).statusCode,200);
  assert.equal((await send(paths.approval,consent,consentId)).statusCode,200);
  const staffView=await readCatchmentV2Review(runtime,scope(),receipt.requestId,key());
  assert.equal(staffView.consents[0].reference,'synthetic-consent');
  assert.equal((await send(paths.approval,consent)).statusCode,409);
  assert.equal((await send(paths.submission,{...body,revision:2})).statusCode,200);
  const after=await send(paths.tracking,{contractVersion:2,externalRequestId:external,customerSubject:'subject-a'});
  assert.equal(after.json().state,'manual-review');assert.equal(after.json().quote,null);
  assert.deepEqual((await send(paths.approval,accepted,acceptId)).json(),acceptedResponse.json());
  if(replayGateway)assert.equal((await replayGateway()).status,200);
  assert.equal((await send(paths.approval,accepted)).statusCode,409);
  await assert.rejects(()=>approveCatchment(runtime,scope(approver),key(),caseRecord.id,
   {expectedVersion:1,quoteId:q.id,evidenceId:ev,reason:'Stale'}),/Refresh the quotation/);
  await owner.query('UPDATE catchment_v2_identity_links SET revoked_at=now() WHERE id=$1',[link]);
  assert.equal((await send(paths.submission,body,delivery)).statusCode,404);
  await app.close();
 });

}
