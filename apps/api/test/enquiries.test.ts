import {readCommercialDraft,saveCommercialDraft} from '../src/finance-commercial-drafts.js';
import {corporateCommand} from '../src/corporate-access.js';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID as key} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {after,before,test} from 'node:test';
import pg from 'pg';
import {createApp} from '../src/routes.js';
import {readEnquiryReport} from '../src/enquiry-report.js';
import {makePool,scoped} from '../src/db.js';
import {openEnquiry,readEnquiries,updateEnquiry} from '../src/enquiries.js';
import {assertG2Dispatch,recordG2Decision} from '../src/g2-dispatch.js';
import {listServiceRequests,readServiceRequest,linkServiceRequestToWorkOrder,unlinkServiceRequest} from '../src/service-requests.js';
import {exerciseWhatsAppSandbox} from './whatsapp-fixture.js';

const ownerUrl=process.env.CATCHMENT_TEST_OWNER_URL,runtimeUrl=process.env.CATCHMENT_TEST_RUNTIME_URL;
if(!ownerUrl||!runtimeUrl) test('enquiries require the disposable loopback integration cluster',{skip:true},()=>{});
else {
  const ownerTarget=new URL(ownerUrl),runtimeTarget=new URL(runtimeUrl);
  for(const url of [ownerTarget,runtimeTarget]) {
    assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/synthetic');assert.equal(url.search,'');
  }
  assert.equal(runtimeTarget.username,'vmms_runtime');assert.equal(ownerTarget.port,runtimeTarget.port);
  const name='vmms_enquiries_'+randomBytes(6).toString('hex');
  const admin=new pg.Pool({connectionString:ownerUrl});
  ownerTarget.pathname='/'+name;runtimeTarget.pathname='/'+name;
  const owner=new pg.Pool({connectionString:ownerTarget.toString()});
  const runtime=makePool(runtimeTarget.toString());
  const org=key(),site=key(),other=key(),actor=key(),colleague=key(),outsider=key(),reader=key();
  const scope={organisationId:org,siteId:site,actorId:actor};
  const first={channel:'phone',contactIdentifier:'Synthetic caller',message:'When do you open?'};
  const promote={expectedVersion:1,concern:'Synthetic inspection',requestKind:'psai'};
  before(async()=>{
    await admin.query('CREATE DATABASE '+name);
    const dir=new URL('../migrations/',import.meta.url);
    for(const f of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort()) {
      try {await owner.query(await readFile(new URL(f,dir),'utf8'));}
      catch(error) {throw new Error(f,{cause:error});}
    }
    await owner.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic')",[org]);
    await owner.query("INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,'S','Synthetic'),($3,$2,'O','Other')",[site,org,other]);
    for(const id of [actor,colleague,outsider,reader]) {
      await owner.query("INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,'synthetic')",[id,'test-'+id]);
      await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,$3)',[id,site,id!==reader]);
      if(id!==outsider) await owner.query(`INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by)
        VALUES ($1,$2,$3,$4,'service-advisor',$4,$4)`,[key(),org,site,id]);
    }
    await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,other]);
    await owner.query(`INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by)
      VALUES ($1,$2,$3,$4,'service-advisor',$4,$4)`,[key(),org,other,actor]);
  });
  after(async()=>{
    await runtime.end();await owner.end();
    try {await admin.query('DROP DATABASE IF EXISTS '+name);} finally {await admin.end();}
  });

  test('general enquiries, typed promotion, concurrent replay and cross-channel linking',async()=>{
    await assert.rejects(openEnquiry(runtime,scope,key(),{...first,callbackDueAt:'2027-01-01T12:00:00Z'}),{name:'ZodError'});
    const command=key();
    const created=await openEnquiry(runtime,scope,command,first);
    assert.deepEqual(await openEnquiry(runtime,scope,command,first),created);
    await assert.rejects(openEnquiry(runtime,scope,command,{...first,message:'Different'}),{code:'IDEMPOTENCY_CONFLICT'});
    assert.equal(created.requestId,null);
    assert.equal((await listServiceRequests(runtime,scope,key())).totalCount,0);
    const {id}=created;
    await assert.rejects(updateEnquiry(runtime,scope,key(),id,'promote',{expectedVersion:1,concern:'No service selected'}),{name:'ZodError'});
    const attempts=[key(),key()];
    const results=await Promise.allSettled(attempts.map(k=>updateEnquiry(runtime,scope,k,id,'promote',promote)));
    const winner=results.findIndex(r=>r.status==='fulfilled');
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='STALE_VERSION').length,1);
    const linked=await updateEnquiry(runtime,scope,attempts[winner]!,id,'promote',promote);
    assert.ok(linked.requestId&&linked.reference);
    assert.match(linked.reference,/^RG-[A-F0-9-]{36}$/);
    const request=await readServiceRequest(runtime,scope,linked.requestId,key());
    assert.equal(request.reference,linked.reference);assert.equal(request.workOrderId,null);
    const queue=await listServiceRequests(runtime,scope,key());
    assert.equal(queue.totalCount,1);assert.equal(queue.items[0]?.reference,linked.reference);
    const email=await openEnquiry(runtime,scope,key(),{...first,channel:'email',contactIdentifier:'test@example.invalid'});
    const switched=await updateEnquiry(runtime,scope,key(),email.id,'link',{expectedVersion:1,requestId:linked.requestId,reason:'Verified same case'});
    assert.equal(switched.reference,linked.reference);
    await assert.rejects(updateEnquiry(runtime,scope,key(),email.id,'promote',{...promote,expectedVersion:2}),{code:'ENQUIRY_STATE'});
    assert.equal((await owner.query('SELECT count(*) FROM work_orders')).rows[0].count,'0');
    const events=await owner.query(`SELECT d.aggregate_type FROM domain_events d JOIN outbox o ON o.event_id=d.id
      WHERE d.aggregate_id IN ($1,$2)`,[id,linked.requestId]);
    assert.equal(events.rowCount,3);
    await assert.rejects(owner.query("UPDATE service_requests SET public_reference='RG-'||upper(gen_random_uuid()::text) WHERE id=$1",[linked.requestId]),/immutable/);
  });

  test('follow-up reassignment, immutable history, closure, replay and isolation',async()=>{
    const {id}=await openEnquiry(runtime,scope,key(),{...first,nextAction:'Confirm location',callbackDueAt:'2027-01-01T14:00:00Z'});
    const update=(action:Parameters<typeof updateEnquiry>[4],input:unknown)=>updateEnquiry(runtime,scope,key(),id,action,input);
    await assert.rejects(update('assign',{expectedVersion:1,assigneeId:outsider,reason:'No role'}),{code:'ASSIGNEE_UNAVAILABLE'});
    await update('assign',{expectedVersion:1,assigneeId:colleague,reason:'Cover'});
    await update('claim',{expectedVersion:2});
    await update('contacts',{...first,expectedVersion:3,channel:'email',message:'Follow up'});
    const view=await readEnquiries(runtime,scope,key(),{pageSize:1},id);
    assert.equal(view.total,2);assert.ok('events' in view&&view.events[0]?.channel==='email');
    assert.ok('nextAction' in view&&view.nextAction==='Confirm location');
    await assert.rejects(update('close',{expectedVersion:4,reason:''}),{name:'ZodError'});
    await update('close',{expectedVersion:4,reason:'Unconverted'});
    await assert.rejects(update('contacts',{...first,expectedVersion:5}),{code:'ENQUIRY_STATE'});
    assert.equal((await readEnquiries(runtime,scope,key(),{status:'closed'})).total,1);
    await update('reopen',{expectedVersion:5,reason:'Customer called back'});
    const foreign={...scope,siteId:other};
    await assert.rejects(readEnquiries(runtime,foreign,key(),{},id),{code:'NOT_FOUND'});
    await assert.rejects(updateEnquiry(runtime,foreign,key(),id,'claim',{expectedVersion:6}),{code:'NOT_FOUND'});
    await assert.rejects(readEnquiries(runtime,{...scope,actorId:outsider},key(),{}),{code:'ROLE_REQUIRED'});
    await assert.rejects(openEnquiry(runtime,{...scope,actorId:reader},key(),first),{code:'READ_ONLY'});
    for(const denied of [foreign,{...scope,actorId:outsider}]) {
      await scoped(runtime,denied,async c=>assert.equal((await c.query('SELECT * FROM enquiry_contacts')).rowCount,0));
    }
    await assert.rejects(scoped(runtime,scope,c=>c.query("UPDATE enquiry_contacts SET message='changed'")),{code:'42501'});
    const readOnly={...scope,actorId:reader};
    await scoped(runtime,readOnly,async c=>{
      assert.equal((await c.query('SELECT * FROM customer_enquiries WHERE id=$1',[id])).rowCount,1);
      assert.equal((await c.query('UPDATE customer_enquiries SET version=90 WHERE id=$1',[id])).rowCount,0);
    });
    await assert.rejects(scoped(runtime,readOnly,c=>c.query(`INSERT INTO enquiry_contacts
      (organisation_id,site_id,enquiry_id,version,channel,contact_identifier,message,recorded_by)
      VALUES($1,$2,$3,90,'phone','test','example',$4)`,[org,site,id,reader])),{code:'42501'});
    const duplicate={...first,providerEventId:'synthetic'};
    await openEnquiry(runtime,scope,key(),duplicate);
    const prior=(await readEnquiries(runtime,scope,key(),{})).total;
    await assert.rejects(openEnquiry(runtime,scope,key(),duplicate),{code:'DUPLICATE_EVENT'});
    assert.equal((await readEnquiries(runtime,scope,key(),{})).total,prior);
  });

  test('two channels with a matching phone and service require a separate-intent decision',async()=>{
    const phone=await openEnquiry(runtime,scope,key(),{...first,contactIdentifier:'+233 55 000 9999'});
    const chat=await openEnquiry(runtime,scope,key(),{...first,channel:'whatsapp',contactIdentifier:'233550009999'});
    const attempts=await Promise.allSettled([phone,chat].map(r=>updateEnquiry(runtime,scope,key(),r.id,'promote',promote)));
    assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
    const duplicate=attempts.findIndex(r=>r.status==='rejected'&&r.reason.code==='DISTINCT_REASON_REQUIRED');
    assert.ok(duplicate>=0);
    const second=await updateEnquiry(runtime,scope,key(),[phone,chat][duplicate]!.id,'promote',
      {...promote,distinctReason:'Verified separate vehicle and service intent'});
    assert.ok(second.requestId);
    assert.equal((await owner.query('SELECT reason FROM domain_events WHERE aggregate_id=$1 AND aggregate_version=2',[second.id])).rows[0].reason,
      'Verified separate vehicle and service intent');
  });

  test('G2 blocks work without a request and an existing catchment case protects the link',async()=>{
    const party=key(),customer=key(),vehicle=key(),visit=key(),order=key();
    await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic payer')",[party,org]);
    await owner.query("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Test','000','test@example.invalid')",[customer,org]);
    await owner.query("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,'WVWZZZ1JZXW000001','TEST','Test','Test')",[vehicle,org,customer]);
    await owner.query('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[visit,org,site,vehicle]);
    await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order')",[order,org,site]);
    await owner.query(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,
      client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking)
      VALUES($1,$2,$3,$4,$5,$6,'TEST-ORDER',0,$7,'TEST',1,'EV','unknown')`,[order,org,site,visit,customer,vehicle,party]);
    await owner.query(`INSERT INTO staff_authority_grants
      (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
      VALUES($1,$2,$3,$4,'work-order.dispatch-authorized-scope',1,$4,'Synthetic',clock_timestamp()-interval '1 day')`,[key(),org,site,actor]);
    await assert.rejects(recordG2Decision(runtime,scope,key(),order,'dispatch',{expectedVersion:1,scopeRevisionId:key(),
      scopeDigest:'a'.repeat(64),equipmentEvidenceId:null,equipmentAndSafetyConfirmed:false,reason:'Synthetic'}),{code:'SERVICE_REQUEST_REQUIRED'});
    const execute=()=>scoped(runtime,scope,c=>assertG2Dispatch(c,scope,order));
    await assert.rejects(execute(),{code:'SERVICE_REQUEST_REQUIRED'});
    const firstContact=await openEnquiry(runtime,scope,key(),first);
    const {requestId}=await updateEnquiry(runtime,scope,key(),firstContact.id,'promote',promote);
    assert.ok(requestId);
    await linkServiceRequestToWorkOrder(runtime,scope,key(),requestId,{expectedVersion:1,workOrderId:order,reason:'Synthetic'});
    await assert.rejects(execute(),{code:'G2_DISPATCH_REQUIRED'});
    await owner.query(`INSERT INTO service_catchment_cases(id,organisation_id,site_id,request_id,work_order_id,payer_party_id,version,state,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,1,'review',$7)`,[key(),org,site,requestId,order,party,actor]);
    await assert.rejects(unlinkServiceRequest(runtime,scope,key(),requestId,{expectedVersion:2,reason:'Test correction'}),{code:'REQUEST_LINK_PROTECTED'});
    assert.equal((await readServiceRequest(runtime,scope,requestId,key())).workOrderId,order);
  });

  test('Head report groups by first channel and current owner without cross-site, contact or closed backlog leakage',async()=>{
    await assert.rejects(readEnquiryReport(runtime,scope,key(),{}),{code:'HEAD_REQUIRED'});
    const placement=key();
    await owner.query(`INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by)
      VALUES ($1,$2,$3,$4,'head-service-centre',$4,$4)`,[placement,org,site,actor]);
    const referral={...first,channel:'referral',nextAction:'Synthetic follow-up',callbackDueAt:'2020-01-02T14:20:00Z'};
    const a=await openEnquiry(runtime,scope,key(),referral);
    await updateEnquiry(runtime,scope,key(),a.id,'contacts',{...first,expectedVersion:1});
    await updateEnquiry(runtime,scope,key(),a.id,'assign',{expectedVersion:2,assigneeId:colleague,reason:'Staff change'});
    const b=await openEnquiry(runtime,scope,key(),referral);
    await updateEnquiry(runtime,scope,key(),b.id,'close',{expectedVersion:1,reason:'Cancelled'});
    await openEnquiry(runtime,{...scope,siteId:other},key(),referral);
    await openEnquiry(runtime,scope,key(),{...first,channel:'referral'});
    const auditId=key();
    const page=await readEnquiryReport(runtime,scope,auditId,{channel:'referral',pageSize:1});
    assert.equal(page.total,3);assert.equal(page.items.length,1);
    const row=page.items[0]!;
    assert.equal(row.enquiries,1);assert.equal(row.overdue,1);assert.equal(row.assignedTo,colleague);
    assert.equal(Date.parse(row.oldestOverdueAt!),Date.parse(referral.callbackDueAt));
    const closed=await readEnquiryReport(runtime,scope,key(),{channel:'referral',status:'closed'});
    assert.equal(closed.items[0]?.overdue,0);assert.equal(closed.items[0]?.oldestOverdueAt,null);
    const unscheduled=await readEnquiryReport(runtime,scope,key(),{channel:'referral',status:'open',assignedTo:actor});
    assert.equal(unscheduled.items[0]?.unscheduled,1);
    assert.equal((await readEnquiryReport(runtime,scope,key(),{until:'2000-01-01T00:00:00Z'})).total,0);
    await assert.rejects(readEnquiryReport(runtime,scope,key(),{from:'2022-01-01T00:00:00Z',until:'2000-01-01T00:00:00Z'}),{name:'ZodError'});
    assert.equal((await owner.query('SELECT result_count FROM sensitive_read_events WHERE request_id=$1',[auditId])).rows[0].result_count,1);
    assert.ok(!JSON.stringify(page).includes(first.message));
    await owner.query("UPDATE staff_role_placements SET state='ended' WHERE id=$1",[placement]);
    await assert.rejects(readEnquiryReport(runtime,scope,key(),{}),{code:'HEAD_REQUIRED'});
  });

  test('HTTP checks cover signed sessions, CSRF, private responses and staff injection of provider keys',async()=>{
    const origin='http://127.0.0.1:5173';
    const app=await createApp({DATABASE_URL:runtimeTarget.toString(),SESSION_SECRET:randomBytes(32).toString('hex'),
      WEB_ORIGIN:origin,OIDC_ISSUER:'http://localhost:8080/realms/synthetic',OIDC_CLIENT_ID:'test',
      OIDC_REQUIRE_MFA_ASSURANCE:false,OIDC_CALLBACK_URL:origin+'/api/v1/auth/oidc/callback',
      OIDC_LOGOUT_CALLBACK_URL:origin+'/api/v1/auth/oidc/logout/callback',TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'test',STAFF_MESSAGES_ENABLED:false},
      makePool(runtimeTarget.toString()),undefined,{store:null,scanner:null,maxUploadBytes:100,allowedMediaTypes:new Set(),close:async()=>{}});
    try {
      const url='/api/v1/sites/'+site+'/enquiries';
      assert.equal((await app.inject({url})).statusCode,401);
      const token=randomBytes(32).toString('hex'),csrf=app.signCookie(key());
      await owner.query("INSERT INTO staff_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
        [createHash('sha256').update(token).digest('hex'),actor]);
      const cookie='vmms_session='+encodeURIComponent(app.signCookie(token))+'; vmms_csrf='+encodeURIComponent(csrf);
      const headers={cookie,origin,'x-csrftoken':csrf,'idempotency-key':key()};
      assert.equal((await app.inject({method:'POST',url,headers:{cookie,origin},payload:first})).statusCode,403);
      const forged=await app.inject({method:'POST',url,headers,payload:{...first,providerEventId:'forged'}});
      assert.equal(forged.statusCode,400,forged.body);
      const created=await app.inject({method:'POST',url,headers,payload:first});
      assert.equal(created.statusCode,200,created.body);
      const read=await app.inject({url:url+'/'+created.json().id,headers});
      assert.equal(read.statusCode,200,read.body);assert.equal(read.headers['cache-control'],'no-store');
      assert.equal((await app.inject({url:url+'/report',headers})).statusCode,403);
    } finally {await app.close();}
  });

  test('signed WhatsApp transcript survives simultaneous duplicate deliveries and a restart',async()=>{
    await exerciseWhatsAppSandbox(runtime,scope);
  });
  test('corporate delegation is independently granted, scoped, limited and revocable',async()=>{
    const party=key(), principal=key(), accountEvidence=key();
    await owner.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic fleet')",[party,org]);
    await owner.query("INSERT INTO vehicle_owner_accounts(id,organisation_id,issuer,subject) VALUES($1,$2,'https://synthetic.invalid',$3)",[principal,org,principal]);
    const evidence=async(id:string,target:string)=>{
      await owner.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id,display_name,declared_media_type,quarantine_key,accepted_key)
        VALUES($1,$2,$3,'accepted',$4,'application/pdf',128,$5,'attachment',$6,'Synthetic evidence','application/pdf',$7,$8)`,
        [id,org,site,'a'.repeat(64),actor,target,'quarantine/'+org+'/'+site+'/'+id,'accepted/'+org+'/'+site+'/'+id]);
      await owner.query(`INSERT INTO evidence_scan_attempts(id,organisation_id,site_id,evidence_id,attempt_no,verdict,scanned_sha256,engine,engine_version,detail_code,scanned_at)
        VALUES($1,$2,$3,$4,1,'clean',$5,'synthetic','1','clean',now())`,[key(),org,site,id,'a'.repeat(64)]);
    };
    await evidence(accountEvidence,party);
    for(const who of [actor,colleague]) for(const cap of ['corporate.verify','corporate.spend.delegate','corporate.review','corporate.revoke']){
      await owner.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
        VALUES($1,$2,$3,$4,$5,1,$4,'Synthetic',clock_timestamp()-interval '1 day')`,[key(),org,site,who,cap]);
    }
    const until=new Date(Date.now()+3600000).toISOString();
    const verified=await corporateCommand(runtime,scope,key(),{operation:'verify',partyId:party,evidenceId:accountEvidence,validUntil:until,reason:'Synthetic verification'});
    const delegatedEvidence=key();await evidence(delegatedEvidence,verified.accountId);
    const vehicle=key(),customer=key();
    await owner.query("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Synthetic','000','test@example.invalid')",[customer,org]);
    await owner.query("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,'WVWZZZ1JZXW000002','TEST2','Test','Test')",[vehicle,org,customer]);
    const delegate={operation:'delegate',accountId:verified.accountId,expectedVersion:1,principalId:principal,evidenceId:delegatedEvidence,validUntil:until,
      assignment:{role:'approver',vehicleId:vehicle,limitMinor:'10000',currency:'GHS'},reason:'Synthetic delegation'};
    await assert.rejects(corporateCommand(runtime,scope,key(),delegate),{code:'INDEPENDENT_DELEGATE_REQUIRED'});
    const granted=await corporateCommand(runtime,{...scope,actorId:colleague},key(),delegate);
    assert.ok(granted.delegationId);
    const review={operation:'review',accountId:verified.accountId,expectedVersion:2,principalId:principal,
      check:{action:'spend',vehicleId:vehicle,payerPartyId:party,currency:'GHS',totalObligationMinor:'10000'},reason:'Synthetic review'};
    const allowed=await corporateCommand(runtime,scope,key(),review);
    assert.equal(allowed.assessment,'eligible-for-review');
    const denied=await corporateCommand(runtime,scope,key(),{...review,expectedVersion:3,check:{...review.check,totalObligationMinor:'10001'}});
    assert.equal(denied.assessment,'outside-delegation');
    await corporateCommand(runtime,scope,key(),{operation:'revoke',accountId:verified.accountId,expectedVersion:4,delegationId:granted.delegationId,reason:'Synthetic revocation'});
    const revoked=await corporateCommand(runtime,scope,key(),{...review,expectedVersion:5});
    assert.equal(revoked.assessment,'outside-delegation');
  });

  test('Finance commercial drafts remain editable, scoped, versioned and inactive',async()=>{
    const content={momoPayId:'SYNTHETIC',momoMerchantNumber:null,momoMerchantName:'Synthetic merchant',
      bankName:'Synthetic bank',bankAccountName:'Synthetic account',bankAccountNumber:'1234567890',
      currency:'GHS',taxBps:null,discountBps:null,tariffs:[{service:'Synthetic service',baseMinor:'12000',perKmMinor:null,attendanceMinor:null}]};
    await assert.rejects(readCommercialDraft(runtime,scope),{code:'FINANCE_GRANT_REQUIRED'});
    await owner.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
      VALUES($1,$2,$3,$4,'finance.policy.approve',1,$4,'Synthetic',clock_timestamp()-interval '1 day')`,[key(),org,site,actor]);
    assert.equal(await readCommercialDraft(runtime,scope),null);
    const command=key(),body={expectedRevision:0,reason:'Synthetic proposal',content};
    const saved=await saveCommercialDraft(runtime,scope,command,body);
    assert.deepEqual(await saveCommercialDraft(runtime,scope,command,body),saved);
    await assert.rejects(saveCommercialDraft(runtime,scope,key(),body),{code:'STALE_VERSION'});
    await assert.rejects(readCommercialDraft(runtime,{...scope,actorId:colleague}),{code:'FINANCE_GRANT_REQUIRED'});
    const changed=await saveCommercialDraft(runtime,scope,key(),{...body,expectedRevision:1,content:{...content,bankAccountNumber:'9876543210',taxBps:125,discountBps:50}});
    assert.equal(changed.revision,2);
    assert.equal((await readCommercialDraft(runtime,scope)).content.bankAccountNumber,'9876543210');
    const audit=await owner.query('SELECT new_state FROM domain_events WHERE aggregate_id=$1',[changed.id]);
    assert.equal(JSON.stringify(audit.rows).includes('9876543210'),false);
    assert.equal((await owner.query('SELECT count(*) FROM finance_commercial_drafts WHERE site_id=$1',[site])).rows[0].count,'2');
  });

}
