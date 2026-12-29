// Synthetic, disposable browser-test fixture. Never use this to provision operational authority.
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';

type Actor={id:string};
export async function seedG2Browser(db:Pool,org:string,site:string,actors:{
 creator:Actor; teamLead:Actor; supervisor:Actor; technician:Actor; advisor:Actor; qualityInspector?:Actor
},inspectionRequired=false,highVoltage=false) {
 const id=()=>randomUUID();
 const order=id(),vehicle=id(),customer=id(),party=id(),visit=id(),complaint=id(),task=id(),
  proposal=id(),response=id(),doc=id(),revision=id(),policy=id(),instruction=id(),equipment=id(),
  lead=id(),plan=id(),handoff=id(),review=id(),headDoc=id(),headRevision=id(),headEvidence=id();
 const args=[org,site];
 const q=(sql:string,values:unknown[])=>db.query(sql,values);
 const creator=actors.creator.id,leadUser=actors.teamLead.id,supervisor=actors.supervisor.id,
  worker=actors.technician.id,advisor=actors.advisor.id;
 const placements=await q('SELECT id,staff_user_id FROM staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND state=\'active\'',args);
 const placement=(person:string)=>{const row=placements.rows.find(r=>r.staff_user_id===person);if(!row)throw Error('Missing synthetic placement');return row.id as string;};
 await q("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Synthetic G2 client','000','g2@example.invalid')",[customer,org]);
 await q("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'person','Synthetic G2 payer')",[party,org]);
 await q("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model,variant,powertrain) VALUES($1,$2,$3,'1HGCM82633A004352','SYN-G2','Test','Vehicle','Test variant','EV')",[vehicle,org,customer]);
 await q('INSERT INTO visits(id,organisation_id,site_id,vehicle_id) VALUES($1,$2,$3,$4)',[visit,org,site,vehicle]);
 await q("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'work-order')",[order,org,site]);
 await q(`INSERT INTO work_orders(id,organisation_id,site_id,visit_id,customer_id,vehicle_id,reference,odometer_km,
 version,client_party_id,client_code_snapshot,client_booking_sequence,powertrain_class,warranty_status_at_booking)
 VALUES($1,$2,$3,$4,$5,$6,'SYN-G2-BROWSER',0,3,$7,'TEST',1,'EV','unknown')`,[order,org,site,visit,customer,vehicle,party]);
 await q('INSERT INTO complaints(id,organisation_id,site_id,work_order_id,ordinal,wording) VALUES($1,$2,$3,$4,1,$5)',[complaint,org,site,order,'Synthetic concern']);
 await q('INSERT INTO tasks(id,organisation_id,site_id,work_order_id,complaint_id,ordinal,title) VALUES($1,$2,$3,$4,$5,1,$6)',[task,org,site,order,complaint,'Synthetic task']);
 await q(`INSERT INTO work_order_scope_revisions(id,organisation_id,site_id,work_order_id,revision,
 requested_kind,rationale,estimate_minor_units,estimate_currency,scope_digest,source_work_order_version,prepared_by,authority_decision)
 VALUES($1,$2,$3,$4,1,'repair','Synthetic scope',100,'GHS',$5,2,$6,'{}')`,[proposal,org,site,order,'a'.repeat(64),advisor]);
 await q('INSERT INTO work_order_scope_revision_tasks VALUES($1,$2,$3,$4,$5,1)',[org,site,order,proposal,task]);
 await q(`INSERT INTO work_order_scope_payer_responses(id,organisation_id,site_id,work_order_id,scope_revision_id,
 payer_party_id,scope_digest,decision,respondent_name,respondent_relationship,authority_basis,identity_check_summary,
 scope_read_back,response_summary,actor_id,actor_placement_id,authority_snapshot)
 VALUES($1,$2,$3,$4,$5,$6,$7,'approved','Synthetic payer','payer','Synthetic basis','Synthetic check',true,
 'Synthetic response',$8,$9,'{}')`,[response,org,site,order,proposal,party,'a'.repeat(64),advisor,placement(advisor)]);
 for(const cap of [[leadUser,'work-order.review-technical-scope'],[creator,'work-order.review-scope-price'],
  [supervisor,'work-order.dispatch-authorized-scope'],[worker,'work-order.execute-authorized-scope'],
  [supervisor,'work-order.complete-technical'],[leadUser,'work-order.release-technical'],
  ...(inspectionRequired&&actors.qualityInspector?[[actors.qualityInspector.id,'work-order.inspect-independent'],[actors.qualityInspector.id,'work-order.inspect-post-release']] as const:[]),[creator,'work-order.inspect-post-release'],[creator,'work-order.commercial-handover']] as const)
  await q(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic browser test only',now()-interval '1 minute')`,[id(),org,site,cap[0],cap[1],creator]);
 for(const [person,code] of [[leadUser,'TEST-ONLY'],[worker,'TEST-ONLY']] as const)
  await q(`INSERT INTO staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,
   qualification_revision,state,evidence_reference,assessed_by,assessed_at,valid_from,powertrain_classes,vehicle_models,task_classes,systems)
   VALUES($1,$2,$3,$4,$5,1,'accepted','Synthetic browser test only',$6,now(),now()-interval '1 minute',
   ARRAY['EV'],ARRAY['Vehicle'],ARRAY['repair'],ARRAY['TEST-SYSTEM'])`,[id(),org,site,person,code,creator]);
 await q(`INSERT INTO staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,
  qualification_revision,state,evidence_reference,assessed_by,assessed_at,valid_from,powertrain_classes,vehicle_models,task_classes,systems)
  VALUES($1,$2,$3,$4,'EV-SUPERVISOR',2,'accepted','Synthetic browser test only',$5,now(),now()-interval '1 minute',
  ARRAY['EV'],ARRAY['Vehicle'],ARRAY['repair'],ARRAY['TEST-SYSTEM'])`,[id(),org,site,supervisor,creator]);
 const snap=await q('SELECT id,grant_revision FROM staff_authority_grants WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 LIMIT 1',[org,site,creator]);
 const qual=await q('SELECT id,qualification_revision FROM staff_qualifications WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 LIMIT 1',[org,site,leadUser]);
 const decision=JSON.stringify({grant:snap.rows[0],qualification:qual.rows[0],decidedAt:new Date().toISOString()});
 await q(`INSERT INTO work_order_operations_reviews(id,organisation_id,site_id,work_order_id,reviewed_by,reviewed_work_order_version,authority_decision)
 VALUES($1,$2,$3,$4,$5,1,$6)`,[review,org,site,order,creator,decision]);
 await q(`INSERT INTO work_order_lead_assignments(id,organisation_id,site_id,work_order_id,lead_user_id,powertrain_class,assigned_by,reason,authority_decision,operations_review_id)
 VALUES($1,$2,$3,$4,$5,'EV',$6,'Synthetic',$7,$8)`,[lead,org,site,order,leadUser,creator,decision,review]);
 await q(`INSERT INTO work_order_work_plan_revisions(id,organisation_id,site_id,work_order_id,lead_assignment_id,revision_number,created_work_order_version,planned_by,rationale,authority_decision)
 VALUES($1,$2,$3,$4,$5,1,1,$6,'Synthetic',$7)`,[plan,org,site,order,lead,leadUser,decision]);
 await q('INSERT INTO work_order_work_plan_revision_tasks VALUES($1,$2,$3,$4,$5,1)',[org,site,order,plan,task]);
 await q(`INSERT INTO work_order_supervisor_handoffs(id,organisation_id,site_id,work_order_id,supervisor_user_id,assigned_by,powertrain_class,reason,authority_decision,lead_assignment_id,work_plan_revision_id,work_order_version)
 VALUES($1,$2,$3,$4,$5,$6,'EV','Synthetic',$7,$8,$9,1)`,[handoff,org,site,order,supervisor,leadUser,decision,lead,plan]);
 await q(`INSERT INTO work_order_task_assignment_revisions(id,organisation_id,site_id,work_order_id,task_id,work_plan_revision_id,
 assignment_revision,supervisor_user_id,supervisor_placement_id,assignee_user_id,assignee_placement_id,assigned_by,reason)
 VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10,$7,'Synthetic')`,[id(),org,site,order,task,plan,supervisor,placement(supervisor),worker,placement(worker)]);
 async function evidence(idValue:string,purpose:string,target:string) {
  const intent=id(),hash='b'.repeat(64);
  await q(`INSERT INTO evidence_upload_intents(id,organisation_id,site_id,created_by,command_id,purpose_kind,target_id,display_name,declared_media_type,expected_bytes,state,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,'Synthetic safety.pdf','application/pdf',128,'completed',now()+interval '1 day')`,[intent,org,site,creator,id(),purpose,target]);
  await q(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id,display_name,declared_media_type,quarantine_key,accepted_key,upload_intent_id)
   VALUES($1,$2,$3,'accepted',$4,'application/pdf',128,$5,$6,$7,'Synthetic safety.pdf','application/pdf',$8,$9,$10)`,
   [idValue,org,site,hash,creator,purpose,target,'quarantine/'+idValue,'accepted/'+idValue,intent]);
  await q(`INSERT INTO evidence_scan_attempts(id,organisation_id,site_id,evidence_id,attempt_no,verdict,scanned_sha256,engine,engine_version,detail_code,scanned_at)
   VALUES($1,$2,$3,$4,1,'clean',$5,'synthetic-test','1','clean',now())`,[id(),org,site,idValue,hash]);
 }
 await evidence(instruction,'procedure-reference',doc);
 await q('INSERT INTO controlled_documents(id,organisation_id,site_id,reference,created_by) VALUES($1,$2,$3,$4,$5)',[doc,org,site,'SYN-G2',creator]);
 await q(`INSERT INTO controlled_document_revisions(id,organisation_id,site_id,document_id,revision,title,document_owner,status,effective_from,evidence_id,created_by)
 VALUES($1,$2,$3,$4,'1','Synthetic test only','Synthetic owner','effective',now()-interval '1 day',$5,$6)`,[revision,org,site,doc,instruction,creator]);
 await evidence(headEvidence,'procedure-reference',headDoc);
 await q('INSERT INTO controlled_documents(id,organisation_id,site_id,reference,created_by) VALUES($1,$2,$3,$4,$5)',[headDoc,org,site,'SYN-HEAD',creator]);
 await q(`INSERT INTO controlled_document_revisions(id,organisation_id,site_id,document_id,revision,title,document_owner,status,effective_from,evidence_id,created_by)
 VALUES($1,$2,$3,$4,'1','Synthetic post-release list','Synthetic owner','effective',now()-interval '1 day',$5,$6)`,[headRevision,org,site,headDoc,headEvidence,creator]);
 const grant=await q("SELECT id FROM staff_authority_grants WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 LIMIT 1",[org,site,creator]);
 await q("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-technical-policy')",[policy,org,site]);
 await q(`INSERT INTO vehicle_technical_policy_packages(id,organisation_id,site_id,task_class,instruction_revision_id,inspection_required,inspection_schedule_revision_id,required_qualification_code,evidence_id,state,created_by,approved_by,approved_at,approver_grant_id,approver_grant_revision,reason,g2_requirements,head_inspection_revision_id)
 VALUES($1,$2,$3,'repair',$4,$9,CASE WHEN $9 THEN $4::uuid ELSE NULL END,'TEST-ONLY',$5,'approved',$6,$6,now(),$7,1,'Synthetic only',$8,$10)`,
 [policy,org,site,revision,instruction,creator,grant.rows[0].id,JSON.stringify({vehicles:[{make:'Test',model:'Vehicle',variant:'Test variant',powertrain:'EV'}],systems:['TEST-SYSTEM'],equipment:['Synthetic equipment'],highVoltage,hvQualificationCode:highVoltage?'TEST-HV':null}),inspectionRequired,headRevision]);
 await evidence(equipment,'work-order',order);
 await q('INSERT INTO work_order_evidence_links(organisation_id,site_id,work_order_id,evidence_id,attached_by) VALUES($1,$2,$3,$4,$5)',[org,site,order,equipment,creator]);
 return {order,policy,proposal,equipment,plan,task,instruction};
}
