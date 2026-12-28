import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid,scoped } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';
import { randomUUID } from 'node:crypto';

const text=z.string().trim().min(1).max(500),date=z.iso.date(),stamp=z.iso.datetime({offset:true});
const kind=z.enum(['annual','sick','unpaid','other']);
const profile=z.object({employmentClass:z.enum(['permanent','casual','partner-affiliated','independent']),
 employmentStart:date,employmentEnd:date.nullable(),payrollStart:date.nullable(),displayJobTitle:text.nullable(),
 expectedRevision:z.number().int().nonnegative()}).strict();
const entitlement=z.object({leaveType:kind,startsOn:date,endsOn:date,halfDays:z.number().int().nonnegative().max(732),
 policyReference:text}).strict();
const leave=z.object({leaveType:kind,startsOn:date,endsOn:date,halfDays:z.number().int().positive().max(732)}).strict();
const correction=z.object({eventId:uuid,correctedAt:stamp}).strict();
const request=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('profile'),subjectId:uuid,content:profile,reason:text}).strict(),
 z.object({kind:z.literal('entitlement'),subjectId:uuid,content:entitlement,reason:text}).strict(),
 z.object({kind:z.literal('leave'),subjectId:uuid,content:leave,reason:text}).strict(),
 z.object({kind:z.literal('attendance-correction'),subjectId:uuid,content:correction,reason:text}).strict(),
]);
const decision=z.object({decision:z.enum(['approved','declined']),reason:text}).strict();
const attendance=z.object({kind:z.enum(['in','out']),location:z.object({
 consent:z.literal(true),latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),
 accuracyMetres:z.number().positive().max(100000),
}).strict().optional(),workContext:z.object({
 kind:z.enum(['office','workshop','client','pickup','roadside','other']),reference:z.string().trim().min(1).max(200).optional(),
}).strict().optional()}).strict();
const document=z.object({subjectId:uuid,category:z.enum(['employment','qualification','leave','other']),restrictedReference:text}).strict();
const result=z.object({id:uuid,state:z.string()}).strict();
const args=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
const personLock=(s:Scope,id:string)=>`vehicle-hr:${s.organisationId}:${s.siteId}:${id}`;

/** Navigation hints for the caller's current site. Commands still check grants. */
export async function readWorkspaceAccess(db:Database,s:Scope,transferConfigured=false) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const result=await c.query(`SELECT public.current_site_head_reader() AS head,
   ARRAY(SELECT cap FROM unnest($1::text[]) cap WHERE public.vehicle_hr_can(cap)) AS hr,
   public.lock_vehicle_operation_grant('finance.report.read') IS NOT NULL AS report,
   public.lock_vehicle_operation_grant('finance.invoice.read') IS NOT NULL AS invoice`,
   [['hr.record.prepare','hr.record.approve','hr.record.read','hr.attendance.review','hr.leave.review','hr.document.manage','hr.document.read']]);
  const row=result.rows[0];
  // Navigation is a hint only. Each destination independently checks its current grant.
  const navigation:Record<string,boolean>={};
  const checks:Record<string,[string,string[]]>={
   billing:['lock_vehicle_operation_grant',['finance.policy.approve','finance.source.propose','finance.source.approve','finance.invoice.read','finance.report.read','invoice.check','invoice.issue','payment.verify','payment.allocate','receipt.issue']],
   refunds:['lock_vehicle_refund_grant',['refund.read','refund.policy.propose','refund.policy.approve','refund.propose','refund.approve','refund.verify','finance.period.close']],
   ledger:['lock_vehicle_ledger_grant',['finance.management.read']],
   documents:['lock_vehicle_document_grant',['finance.document.read']],
   rates:['lock_vehicle_rate_grant',['finance.rate-card.read']],
   legacy:['lock_legacy_vehicle_grant',['legacy.vehicle.read']],
   payroll:['lock_vehicle_payroll_grant',['payroll.period.read']],
  };
  for(const [name,[fn,caps]] of Object.entries(checks)){
   // Function names come exclusively from the fixed allowlist above.
   const r=await c.query(`SELECT EXISTS(SELECT 1 FROM unnest($1::text[]) cap WHERE public.${fn}(cap) IS NOT NULL) AS allowed`,[caps]);
   navigation[name]=r.rows[0]?.allowed===true;
  }
  const csv=await c.query('SELECT public.lock_membership($1,$2) AS writable, public.lock_greenfield_import_grant() AS allowed',[s.actorId,s.siteId]);
  const extra=await c.query(`SELECT
   public.lock_parts_catalogue_grant('parts.catalogue-proposal.read') IS NOT NULL AS catalogue,
   (SELECT writable IS TRUE FROM (SELECT public.lock_membership($1,$2) AS writable) m)
    AND (public.lock_g2_grant('technical.policy.draft',$1) IS NOT NULL
      OR public.lock_g2_grant('technical.policy.approve',$1) IS NOT NULL
      OR public.lock_g2_grant('technical.policy.withdraw',$1) IS NOT NULL) AS technical,
   EXISTS(SELECT 1 FROM public.staff_authority_grants g WHERE g.organisation_id=$3 AND g.site_id=$2
     AND g.staff_user_id=$1 AND g.capability='vehicle-learning.review' AND g.revoked_at IS NULL
     AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
     AND NOT EXISTS(SELECT 1 FROM public.staff_authority_grants n WHERE n.organisation_id=g.organisation_id
      AND n.site_id=g.site_id AND n.staff_user_id=g.staff_user_id AND n.capability=g.capability
      AND n.grant_revision>g.grant_revision)) AS learning_review`,[s.actorId,s.siteId,s.organisationId]);
  const audit=await c.query(`SELECT EXISTS(SELECT 1 FROM public.staff_role_placements p
   JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
   JOIN LATERAL (SELECT revoked_at,valid_from,valid_until FROM public.staff_authority_grants g
    WHERE g.organisation_id=p.organisation_id AND g.site_id=p.site_id AND g.staff_user_id=p.staff_user_id
     AND g.capability='audit.site.read' ORDER BY grant_revision DESC LIMIT 1) g ON true
   WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
    AND p.role_code='auditor' AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())) AS auditor,
   public.lock_vehicle_operation_grant('platform.transfer.review') IS NOT NULL AS transfer`,
   [s.organisationId,s.siteId,s.actorId]);
  navigation.activity=row.head===true||audit.rows[0]?.auditor===true;
  navigation.transfers=transferConfigured&&audit.rows[0]?.transfer===true;
  navigation.catalogue=extra.rows[0]?.catalogue===true;
  navigation.technical=extra.rows[0]?.technical===true;
  navigation.learningReview=extra.rows[0]?.learning_review===true;
  navigation.payer=row.report===true&&row.invoice===true;
  navigation.csv=csv.rows[0]?.writable===true&&csv.rows[0]?.allowed===true;
  return {manageHr:row.head===true||row.hr.length>0,financeOverview:row.head===true||(row.report===true&&row.invoice===true),navigation};
 });
}
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_vehicle_hr_grant($1) AS g',[cap]);
 if(!r.rows[0]?.g) throw new ApiError(403,'HR_GRANT_REQUIRED','Current HR authority is required.');
 return uuid.parse(r.rows[0].g.id);
}
async function member(c:PoolClient,s:Scope,id:string) {
 const r=await c.query('SELECT 1 FROM memberships WHERE site_id=$1 AND user_id=$2 AND active',[s.siteId,id]);
 if(!r.rowCount) throw new ApiError(409,'EMPLOYEE_UNAVAILABLE','Active site membership is required.');
}
async function employed(c:PoolClient,s:Scope,id:string,day=new Date().toISOString().slice(0,10)) {
 const r=await c.query(`SELECT * FROM vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3
 ORDER BY profile_revision DESC LIMIT 1`,args(s,id));
 const p=r.rows[0];
 const iso=(v:Date|null)=>v?.toISOString().slice(0,10);
 if(!p||iso(p.employment_start)!>day||(p.employment_end&&iso(p.employment_end)!<day))
  throw new ApiError(409,'EMPLOYMENT_REQUIRED','A current employment profile is required.');
 return p;
}
async function root(c:PoolClient,s:Scope,id:string) {
 await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-hr-control')",
  [id,s.organisationId,s.siteId]);
}
const change=(id:string,state:string,reason:string,version=1)=>({aggregateId:id,aggregateType:'vehicle-hr-control',
 version,previous:{},next:{state},reason});
function writable(m:{canWrite:boolean}) {if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');}
export async function requestVehicleHr(db:Database,s:Scope,key:string,raw:unknown) {
 const i=request.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.hr-requested',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lockAdvisoryRoots(c,[personLock(s,i.subjectId)]),
 authorize:async(c,m)=>{
  writable(m);
  if(i.kind==='profile'||i.kind==='entitlement') await grant(c,'hr.record.prepare');
  else if(i.subjectId!==s.actorId) await grant(c,i.kind==='leave'?'hr.leave.review':'hr.attendance.review');
 },
 apply:async c=>{
  await member(c,s,i.subjectId);
  if(i.kind==='profile') {
   const p=i.content;
   if((p.employmentEnd&&p.employmentEnd<p.employmentStart)||(p.payrollStart&&p.payrollStart<p.employmentStart))
    throw new ApiError(409,'INVALID_EMPLOYMENT_DATES','Employment dates are inconsistent.');
  } else {
   await employed(c,s,i.subjectId);
   if(i.kind==='leave'||i.kind==='entitlement') {
    const p=i.content;
    if(p.endsOn<p.startsOn||(i.kind==='leave'&&p.halfDays>2*(Math.round((Date.parse(p.endsOn)-Date.parse(p.startsOn))/86400000)+1)))
     throw new ApiError(409,'INVALID_LEAVE_RANGE','Invalid leave dates or quantity.');
   }
   if(i.kind==='attendance-correction') {
    const e=await c.query('SELECT 1 FROM vehicle_attendance_events WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND subject_id=$4',
     [s.organisationId,s.siteId,i.content.eventId,i.subjectId]);
    if(!e.rowCount) throw new ApiError(404,'ATTENDANCE_NOT_FOUND','Attendance event unavailable.');
   }
  }
  await root(c,s,id);
  await c.query('INSERT INTO vehicle_hr_requests(id,organisation_id,site_id,subject_id,kind,payload,requested_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [id,s.organisationId,s.siteId,i.subjectId,i.kind,JSON.stringify({content:i.content,reason:i.reason}),s.actorId,key]);
  return change(id,'requested','HR request recorded');
 },project:async()=>({id,state:'requested'})});
}
async function effectiveEvents(c:PoolClient,s:Scope,subject:string) {
 return (await c.query(`SELECT e.id,e.kind,coalesce(x.corrected_at,e.occurred_at) AS occurred_at
 FROM vehicle_attendance_events e LEFT JOIN LATERAL (
 SELECT (r.payload->'content'->>'correctedAt')::timestamptz AS corrected_at
 FROM vehicle_hr_requests r JOIN vehicle_hr_decisions d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
 WHERE r.organisation_id=e.organisation_id AND r.site_id=e.site_id AND r.subject_id=e.subject_id
 AND r.kind='attendance-correction' AND d.decision='approved' AND r.payload->'content'->>'eventId'=e.id::text
 ORDER BY d.created_at DESC LIMIT 1) x ON true
 WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.subject_id=$3 ORDER BY e.occurred_at,e.id`,args(s,subject))).rows as
  {id:string;kind:'in'|'out';occurred_at:Date}[];
}
export async function recordVehicleAttendance(db:Database,s:Scope,key:string,raw:unknown) {
 const i=attendance.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.attendance-recorded',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lockAdvisoryRoots(c,[personLock(s,s.actorId)]),authorize:async(_c,m)=>writable(m),
 apply:async c=>{
  await employed(c,s,s.actorId);
  const events=await effectiveEvents(c,s,s.actorId),last=events.at(-1);
  if((i.kind==='in'&&last?.kind==='in')||(i.kind==='out'&&last?.kind!=='in'))
   throw new ApiError(409,'ATTENDANCE_SEQUENCE','Attendance event does not follow the current state.');
  if(last&&last.occurred_at.getTime()>Date.now()) throw new ApiError(409,'ATTENDANCE_TIME','Correct the future attendance event first.');
  if(i.kind==='in'&&!i.location) throw new ApiError(400,'ATTENDANCE_LOCATION_REQUIRED','Share your device location to clock in.');
  if(i.kind==='in'&&!i.workContext) throw new ApiError(400,'WORK_CONTEXT_REQUIRED','Select where you are working to clock in.');
  await root(c,s,id);
  await c.query('INSERT INTO vehicle_attendance_events(id,organisation_id,site_id,subject_id,kind,recorded_by,command_id) VALUES($1,$2,$3,$4,$5,$4,$6)',
   [id,s.organisationId,s.siteId,s.actorId,i.kind,key]);
  if(i.location) await c.query(`INSERT INTO public.vehicle_attendance_locations
   (organisation_id,site_id,attendance_id,subject_id,latitude,longitude,accuracy_metres,consent_version,work_context,work_reference)
   VALUES($1,$2,$3,$4,$5,$6,$7,'attendance-location-v1',$8,$9)`,
   [s.organisationId,s.siteId,id,s.actorId,i.location.latitude,i.location.longitude,i.location.accuracyMetres,i.workContext?.kind??null,i.workContext?.reference??null]);
  return {...change(id,i.kind,'Employee attendance'),next:{state:i.kind,locationProvided:!!i.location,workContext:i.workContext?.kind??null}};
 },project:async()=>({id,state:i.kind})});
}
export async function reviewAttendanceLocation(db:Database,s:Scope,key:string,attendanceId:string,raw:unknown) {
 const target=uuid.parse(attendanceId),body=z.object({decision:z.enum(['verified','unverified']),reason:text}).strict().parse(raw);
 let grantId:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.attendance-location-reviewed',targetAggregateId:target,
  payload:body,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[`attendance-review:${s.organisationId}:${s.siteId}:${target}`]),
  authorize:async(c,m)=>{writable(m);grantId=await grant(c,'hr.attendance.review');},
  apply:async c=>{
   const found=await c.query('SELECT subject_id FROM public.vehicle_attendance_locations WHERE organisation_id=$1 AND site_id=$2 AND attendance_id=$3',args(s,target));
   if(!found.rowCount)throw new ApiError(404,'LOCATION_NOT_FOUND','Attendance location is unavailable.');
   if(found.rows[0].subject_id===s.actorId)throw new ApiError(403,'INDEPENDENT_REVIEW_REQUIRED','A different staff member must review your location.');
   const prior=await c.query('SELECT 1 FROM public.vehicle_attendance_location_reviews WHERE organisation_id=$1 AND site_id=$2 AND attendance_id=$3',args(s,target));
   if(prior.rowCount)throw new ApiError(409,'ALREADY_REVIEWED','This attendance location has already been reviewed.');
   await root(c,s,key);
   await c.query(`INSERT INTO public.vehicle_attendance_location_reviews
    (id,organisation_id,site_id,attendance_id,reviewer_id,grant_id,decision,reason,command_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$1)`,[key,s.organisationId,s.siteId,target,s.actorId,grantId,body.decision,body.reason]);
   return {...change(key,body.decision,body.reason),next:{attendanceId:target,decision:body.decision}};
  },project:async()=>({id:key,state:body.decision})});
}
export async function decideVehicleHr(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=decision.parse(raw);let row:{subject_id:string;kind:string;requested_by:string;payload:{content:unknown;reason:string}};let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.hr-decided',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:async c=>{
  const r=await c.query('SELECT * FROM vehicle_hr_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  if(!r.rowCount) throw new ApiError(404,'HR_REQUEST_NOT_FOUND','HR request unavailable.');
  row=r.rows[0];await lockAdvisoryRoots(c,[personLock(s,row.subject_id)]);
 },authorize:async(c,m)=>{
  writable(m);g=await grant(c,row.kind==='leave'?'hr.leave.review':row.kind==='attendance-correction'?'hr.attendance.review':'hr.record.approve');
  if(row.requested_by===s.actorId||row.subject_id===s.actorId) throw new ApiError(403,'INDEPENDENT_REVIEW_REQUIRED','Independent review is required.');
 },
 apply:async c=>{
  const prior=await c.query('SELECT 1 FROM vehicle_hr_decisions WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',args(s,id));
  if(prior.rowCount) throw new ApiError(409,'ALREADY_DECIDED','This request has already been decided.');
  if(i.decision==='approved') {
   if(row.kind==='profile') {
    const p=profile.parse(row.payload.content);
    const old=await c.query('SELECT coalesce(max(profile_revision),0)::int AS revision FROM vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3',args(s,row.subject_id));
    if(old.rows[0].revision!==p.expectedRevision) throw new ApiError(409,'STALE_PROFILE','Refresh the employment profile.');
    await c.query(`INSERT INTO vehicle_employee_profiles(id,organisation_id,site_id,staff_user_id,employment_class,employment_start,
     employment_end,payroll_start,display_job_title,profile_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
     [id,s.organisationId,s.siteId,row.subject_id,p.employmentClass,p.employmentStart,p.employmentEnd,p.payrollStart,p.displayJobTitle,p.expectedRevision+1]);
   } else if(row.kind==='entitlement') {
    const p=entitlement.parse(row.payload.content);await employed(c,s,row.subject_id,p.startsOn);
    const overlap=await c.query(`SELECT 1 FROM vehicle_hr_requests r JOIN vehicle_hr_decisions d ON d.organisation_id=r.organisation_id
     AND d.site_id=r.site_id AND d.request_id=r.id WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.subject_id=$3
     AND r.kind='entitlement' AND d.decision='approved' AND r.payload->'content'->>'leaveType'=$4
     AND (r.payload->'content'->>'startsOn')::date<=$6::date AND (r.payload->'content'->>'endsOn')::date>=$5::date`,
     [...args(s,row.subject_id),p.leaveType,p.startsOn,p.endsOn]);
    if(overlap.rowCount) throw new ApiError(409,'ENTITLEMENT_OVERLAP','An approved entitlement already covers this period.');
   } else if(row.kind==='leave') {
    const p=leave.parse(row.payload.content);await employed(c,s,row.subject_id,p.startsOn);
    const balances=await c.query(`SELECT r.kind,r.payload->'content' AS content FROM vehicle_hr_requests r
     JOIN vehicle_hr_decisions d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
     WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.subject_id=$3 AND d.decision='approved' AND r.kind IN ('entitlement','leave')`,args(s,row.subject_id));
    const entries=balances.rows as {kind:string;content:z.infer<typeof entitlement>|z.infer<typeof leave>}[];
    const allowance=entries.find(e=>e.kind==='entitlement'&&e.content.leaveType===p.leaveType&&e.content.startsOn<=p.startsOn&&e.content.endsOn>=p.endsOn);
    const used=entries.filter(e=>e.kind==='leave'&&e.content.leaveType===p.leaveType&&allowance&&e.content.startsOn>=allowance.content.startsOn&&e.content.endsOn<=allowance.content.endsOn)
     .reduce((sum,e)=>sum+e.content.halfDays,0);
    if(!allowance||used+p.halfDays>allowance.content.halfDays) throw new ApiError(409,'LEAVE_BALANCE_REQUIRED','Approved leave balance is insufficient.');
    if(entries.some(e=>e.kind==='leave'&&e.content.startsOn<=p.endsOn&&e.content.endsOn>=p.startsOn))
     throw new ApiError(409,'LEAVE_OVERLAP','Approved leave already covers these dates.');
   } else if(row.kind==='attendance-correction') {
    const p=correction.parse(row.payload.content),events=await effectiveEvents(c,s,row.subject_id);
    const index=events.findIndex(e=>e.id===p.eventId),time=Date.parse(p.correctedAt);
    if(index<0||time>Date.now()||(index>0&&time<=events[index-1]!.occurred_at.getTime())||
      (index<events.length-1&&time>=events[index+1]!.occurred_at.getTime()))
     throw new ApiError(409,'INVALID_ATTENDANCE_CORRECTION','Correction must preserve event order and cannot be in the future.');
   }
  }
  await c.query('INSERT INTO vehicle_hr_decisions(organisation_id,site_id,request_id,decision,decided_by,grant_id,command_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [...args(s,id),i.decision,s.actorId,g!,key,i.reason]);
  return change(id,i.decision,'HR decision recorded',2);
 },project:async()=>({id,state:i.decision})});
}
export async function recordVehicleHrDocument(db:Database,s:Scope,key:string,raw:unknown) {
 const i=document.parse(raw),id=key;let g:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.hr-document-recorded',targetAggregateId:id,
 payload:i,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[personLock(s,i.subjectId)]),
 authorize:async(c,m)=>{writable(m);g=await grant(c,'hr.document.manage');},
 apply:async c=>{
  await member(c,s,i.subjectId);await root(c,s,id);
  await c.query('INSERT INTO vehicle_hr_documents(id,organisation_id,site_id,subject_id,category,restricted_reference,recorded_by,grant_id,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
   [id,s.organisationId,s.siteId,i.subjectId,i.category,i.restrictedReference,s.actorId,g!,key]);
  return change(id,'recorded','Restricted document reference recorded');
 },project:async()=>({id,state:'recorded'})});
}
export async function readVehicleHr(db:Database,s:Scope,subject=s.actorId,month?:string) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const capabilities=['hr.record.prepare','hr.record.approve','hr.record.read','hr.attendance.review','hr.leave.review','hr.document.manage','hr.document.read'];
  const access=await c.query('SELECT cap FROM unnest($1::text[]) cap WHERE public.vehicle_hr_can(cap)',[capabilities]);
  uuid.parse(subject);
  const capabilitiesGranted=access.rows.map(r=>r.cap as string);
  const head=await c.query('SELECT public.current_site_head_reader() AS allowed');
  const canReviewSiteAttendance=head.rows[0]?.allowed===true||capabilitiesGranted.includes('hr.record.read')||capabilitiesGranted.includes('hr.attendance.review');
  if(subject!==s.actorId&&!canReviewSiteAttendance)
   throw new ApiError(403,'HR_GRANT_REQUIRED','Current HR record-read or attendance-review authority is required.');
  const requests=await c.query(`SELECT r.id,r.subject_id AS "subjectId",subject.display_name AS "subjectName",
   requester.display_name AS "requestedByName",decider.display_name AS "decidedByName",r.kind,r.payload,d.decision
   FROM vehicle_hr_requests r LEFT JOIN vehicle_hr_decisions d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
   LEFT JOIN staff_users subject ON subject.id=r.subject_id
   LEFT JOIN staff_users requester ON requester.id=r.requested_by
   LEFT JOIN staff_users decider ON decider.id=d.decided_by
   WHERE r.organisation_id=$1 AND r.site_id=$2 ORDER BY r.created_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  const originalTimesOnly=subject!==s.actorId&&head.rows[0]?.allowed===true&&
   !capabilitiesGranted.includes('hr.record.read')&&!capabilitiesGranted.includes('hr.attendance.review');
  const attendance=originalTimesOnly?(await c.query(`SELECT id,kind,occurred_at FROM public.vehicle_attendance_events
   WHERE organisation_id=$1 AND site_id=$2 AND subject_id=$3 ORDER BY occurred_at,id`,args(s,subject))).rows
   :await effectiveEvents(c,s,subject);
  const locationReviews=capabilitiesGranted.includes('hr.attendance.review') ? (await c.query(`
   SELECT l.attendance_id AS "attendanceId",e.occurred_at AS "occurredAt",l.latitude,l.longitude,
    l.accuracy_metres AS "accuracyMetres",l.work_context AS "workContext",l.work_reference AS "workReference",
    r.decision,r.reason,u.display_name AS "reviewerName"
   FROM public.vehicle_attendance_locations l JOIN public.vehicle_attendance_events e
    ON e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.attendance_id
   LEFT JOIN public.vehicle_attendance_location_reviews r
    ON r.organisation_id=l.organisation_id AND r.site_id=l.site_id AND r.attendance_id=l.attendance_id
   LEFT JOIN public.staff_users u ON u.id=r.reviewer_id
   WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.subject_id=$3 AND e.kind='in'
   AND ($4::text IS NULL OR to_char(e.occurred_at AT TIME ZONE
    (SELECT time_zone FROM public.sites WHERE organisation_id=$1 AND id=$2),'YYYY-MM')=$4)
   ORDER BY e.occurred_at DESC LIMIT 100`,[...args(s,subject),month??null])).rows : [];

  const profiles=await c.query(`SELECT DISTINCT ON(p.staff_user_id) p.staff_user_id AS "subjectId",u.display_name AS "displayName",
   employment_class AS "employmentClass",employment_start::text AS "employmentStart",employment_end::text AS "employmentEnd",
   payroll_start::text AS "payrollStart",display_job_title AS "displayJobTitle",profile_revision AS revision
   FROM vehicle_employee_profiles p JOIN staff_users u ON u.id=p.staff_user_id
   WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.staff_user_id,profile_revision DESC LIMIT 100`,
   [s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'vehicle-hr-read-prepared',Math.max(requests.rowCount??0,locationReviews.length,profiles.rowCount??0),randomUUID());
  return {requests:requests.rows,attendanceSubjectId:subject,attendance,locationReviews,profiles:profiles.rows,
   canReviewSiteAttendance,originalTimesOnly,actions:access.rows.map(r=>r.cap as string)};
 });
}
export async function readVehicleHrDocuments(db:Database,s:Scope,subject:string) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'hr.document.read');
  const r=await c.query('SELECT id,category,restricted_reference AS "restrictedReference" FROM vehicle_hr_documents WHERE organisation_id=$1 AND site_id=$2 AND subject_id=$3 ORDER BY created_at DESC LIMIT 100',args(s,uuid.parse(subject)));
  await recordSensitiveRead(c,s,'vehicle-hr-document-read-prepared',r.rowCount??0,randomUUID());
  return {items:r.rows};
 });
}
