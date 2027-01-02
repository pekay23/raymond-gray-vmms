import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {ApiError,notFound} from './errors.js';
import {runStaffCommand} from './commands.js';
import {insertServiceRequest,requestAccess,serviceRequestInputSchema} from './service-requests.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';

const text=(n:number)=>z.string().trim().min(1).max(n);
const contact=z.object({
  channel:z.enum(['phone','email','walk-in','whatsapp','web','referral','other']),
  contactIdentifier:text(320),message:text(4000),providerEventId:text(300).optional(),
  nextAction:text(1000).nullable().optional(),callbackDueAt:z.iso.datetime({offset:true}).nullable().optional(),
}).strict().refine(c=>!c.callbackDueAt||Boolean(c.nextAction),{message:'Add a next action for this callback.',path:['nextAction']});
const version=z.number().int().positive();
const expected=z.object({expectedVersion:version}).strict();
const reasoned=expected.extend({reason:text(500)});
const promote=expected.extend({
  requestKind:serviceRequestInputSchema.shape.requestKind.unwrap(),concern:text(4000),distinctReason:text(500).nullish(),
  reportedContactName:text(160).nullish(),reportedContactPhone:text(80).nullish(),
  reportedContactRelationship:serviceRequestInputSchema.shape.reportedContactRelationship.nullish(),
  reportedClient:text(500).nullish(),reportedVehicle:text(500).nullish(),preferredDropoffWindow:text(240).nullish(),
});
const schemas={
  contacts:contact.safeExtend({expectedVersion:version}),claim:expected,
  assign:reasoned.extend({assigneeId:uuid}),close:reasoned,reopen:reasoned,
  link:reasoned.extend({requestId:uuid}),promote,
};
export type EnquiryAction=keyof typeof schemas;
const response=z.object({id:uuid,version,requestId:uuid.nullable(),reference:z.string().nullable()});
const scopeKeys=(scope:Scope)=>[scope.organisationId,scope.siteId];
const status=z.enum(['open','linked','closed']);
const state=z.object({
  version,status,assigned_to:uuid,next_action:z.string().nullable(),callback_due_at:z.date().nullable(),
  request_id:uuid.nullable(),close_reason:z.string().nullable(),reference:z.string().nullable(),
  channel:z.string(),contact_identifier:z.string(),
});

async function requireAccess(c:PoolClient,s:Scope) {
  if(!await requestAccess(c,s)) throw new ApiError(403,'ROLE_REQUIRED','Customer care access is required.');
}

async function appendContact(c:PoolClient,s:Scope,id:string,v:number,input:z.infer<typeof contact>) {
  const saved=await c.query(`INSERT INTO enquiry_contacts
    (organisation_id,site_id,enquiry_id,version,channel,contact_identifier,message,provider_event_id,recorded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (organisation_id,site_id,channel,provider_event_id) DO NOTHING`,
  [...scopeKeys(s),id,v,input.channel,input.contactIdentifier,input.message,input.providerEventId,s.actorId]);
  if(!saved.rowCount) throw new ApiError(409,'DUPLICATE_EVENT','This provider event has already been recorded.');
}

export async function openEnquiry(pool:Database,scope:Scope,key:string,raw:unknown) {
  const input=contact.parse(raw);
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'customer-enquiry.opened',targetAggregateId:'new',payload:input,responseSchema:response,
    lockSerializationRoots:c=>requireAccess(c,scope),
    authorize:async(_c,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Writable site access is required.');},
    apply:async c=>{
      const id=randomUUID();
      const keys=[...scopeKeys(scope),id];
      await c.query("INSERT INTO aggregate_roots(organisation_id,site_id,id,aggregate_type) VALUES($1,$2,$3,'customer-enquiry')",keys);
      await c.query(`INSERT INTO customer_enquiries(organisation_id,site_id,id,version,assigned_to,next_action,callback_due_at)
        VALUES ($1,$2,$3,1,$4,$5,$6)`,[...keys,scope.actorId,input.nextAction,input.callbackDueAt]);
      await appendContact(c,scope,id,1,input);
      return {aggregateId:id,aggregateType:'customer-enquiry',version:1,previous:{},reason:'First contact recorded.',
        next:{id,version:1,status:'open',channel:input.channel,assignedTo:scope.actorId,requestId:null,reference:null,
          nextAction:input.nextAction??null,callbackDueAt:input.callbackDueAt??null}};
    },
    project:async(_c,m)=>response.parse(m.next),
  });
}

const assignees=`FROM memberships m JOIN staff_users u ON u.id=m.user_id
  WHERE m.site_id=$2 AND m.active AND m.can_write AND u.active
    AND EXISTS(SELECT 1 FROM staff_role_placements p JOIN staff_role_profiles rp ON rp.code=p.role_code AND rp.active
      WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=u.id AND p.state='active'
        AND p.role_code IN ('system-administrator','head-service-centre','service-advisor','dispatcher','warranty-customer-support'))`;

async function checkAssignee(c:PoolClient,s:Scope,id:string) {
  const unavailable=new ApiError(409,'ASSIGNEE_UNAVAILABLE','Choose an active customer care staff member with writable site access.');
  try {
    const target=await c.query('SELECT public.lock_request_assignee($1) AS writable',[id]);
    if(!target.rows[0]?.writable||!(await c.query(`SELECT u.id ${assignees} AND u.id=$3`,[...scopeKeys(s),id])).rowCount) throw unavailable;
  } catch(error) {
    if(error instanceof Error && 'code' in error && error.code==='55P03') throw new ApiError(409,'ASSIGNEE_BUSY','The selected person is being updated. Try again.');
    throw error;
  }
}

async function createLinkedRequest(c:PoolClient,s:Scope,id:string,current:z.infer<typeof state>,input:z.infer<typeof promote>) {
  const {expectedVersion:_,distinctReason,...fields}=input;
  const body=serviceRequestInputSchema.parse({...fields,reportedContactRelationship:fields.reportedContactRelationship??'unknown',
    reportedContact:current.contact_identifier,sourceChannel:current.channel});
  // requestAccess holds the same site workforce lock as direct creation.
  // An exact contact match is only a reason to pause and check, never proof
  // of identity, ownership or entitlement to another request.
  const phones=[current.contact_identifier,body.reportedContactPhone]
    .filter((value):value is string=>Boolean(value&&/^[+0-9(). -]+$/.test(value)))
    .map(value=>value.replace(/[^0-9]/g,'')).filter(value=>value.length>=7);
  const email=z.email().safeParse(current.contact_identifier);
  if(!distinctReason&&(phones.length||email.success)) {
    const found=await c.query(`SELECT 1 FROM service_requests r
      WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.status='open' AND r.request_kind=$3
        AND (lower(trim(r.reported_contact))=lower($4)
          OR EXISTS(SELECT 1 FROM unnest(ARRAY[r.reported_contact,r.reported_contact_phone]) AS p(value)
            WHERE value ~ '^[+0-9(). -]+$' AND regexp_replace(value,'[^0-9]','','g')=ANY($5::text[])))
      LIMIT 1`,[...scopeKeys(s),body.requestKind,email.data??null,phones]);
    if(found.rowCount) throw new ApiError(409,'DISTINCT_REASON_REQUIRED',
      'An open request has the same service and contact. Check it before linking or explain why a separate request is needed.');
  }
  const request=await insertServiceRequest(c,s,body);
  // A single command receipt covers both mutations. Give the new request
  // its own version-one event and outbox entry within this same transaction.
  const eventId=randomUUID();
  await c.query(`INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,
    event_type,reason,previous_state,new_state) VALUES($1,$2,$3,$4,'service-request',1,$5,'service-request.created',
    'Service request recorded from an enquiry.','{}',$6)`,[eventId,...scopeKeys(s),request.id,s.actorId,
    JSON.stringify({id:request.id,version:1,enquiryId:id,...body})]);
  await c.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(),...scopeKeys(s),eventId,JSON.stringify({eventId,aggregateId:request.id,aggregateType:'service-request',version:1,eventType:'service-request.created'})]);
  return request;
}

export async function updateEnquiry(pool:Database,scope:Scope,key:string,id:string,action:EnquiryAction,raw:unknown) {
  const parse=()=>{
    switch(action) {
      case 'contacts': return {action,...schemas.contacts.parse(raw)};
      case 'assign': return {action,...schemas.assign.parse(raw)};
      case 'claim': return {action,...schemas.claim.parse(raw)};
      case 'link': return {action,...schemas.link.parse(raw)};
      case 'promote': return {action,...schemas.promote.parse(raw)};
      case 'close': case 'reopen': return {action,...schemas[action].parse(raw)};
    }
  };
  const input=parse();
  const keys=[...scopeKeys(scope),uuid.parse(id)];
  let current:z.infer<typeof state>;
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'customer-enquiry.'+action,targetAggregateId:id,payload:input,responseSchema:response,
    lockSerializationRoots:async c=>{
      await requireAccess(c,scope);
      const result=await c.query(`SELECT e.*,first_touch.channel,first_touch.contact_identifier,r.public_reference AS reference
        FROM customer_enquiries e JOIN enquiry_contacts first_touch ON first_touch.organisation_id=e.organisation_id
          AND first_touch.site_id=e.site_id AND first_touch.enquiry_id=e.id AND first_touch.version=1
        LEFT JOIN service_requests r ON r.organisation_id=e.organisation_id AND r.site_id=e.site_id AND r.id=e.request_id
        WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.id=$3 FOR UPDATE OF e`,keys);
      if(!result.rowCount) notFound();
      current=state.parse(result.rows[0]);
    },
    authorize:async(_c,m)=>{if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Writable site access is required.');},
    apply:async c=>{
      if(input.expectedVersion!==current.version) throw new ApiError(409,'STALE_VERSION','This enquiry changed. Refresh and try again.',current.version);
      if((action==='reopen')!==(current.status==='closed')||
        (current.status==='linked'&&['close','promote','link'].includes(action))) {
        throw new ApiError(409,'ENQUIRY_STATE','Check the current enquiry status before continuing.');
      }
      const previous={status:current.status,assignedTo:current.assigned_to,nextAction:current.next_action,
        callbackDueAt:current.callback_due_at,requestId:current.request_id,reference:current.reference,closeReason:current.close_reason};
      const next={...previous,id,version:current.version+1};
      if(input.action==='contacts') {
        await appendContact(c,scope,id,next.version,input);
        if(input.nextAction!==undefined||input.callbackDueAt!==undefined) {
          next.nextAction=input.nextAction??null;
          next.callbackDueAt=input.callbackDueAt?new Date(input.callbackDueAt):null;
        }
      } else if(input.action==='claim'||input.action==='assign') {
        next.assignedTo=input.action==='assign'?input.assigneeId:scope.actorId;
        if(next.assignedTo===current.assigned_to) throw new ApiError(409,'ASSIGNMENT_UNCHANGED','This person is already responsible.');
        await checkAssignee(c,scope,next.assignedTo);
      } else if(input.action==='promote') {
        const {action:_,...draft}=input;
        const request=await createLinkedRequest(c,scope,id,current,draft);
        next.status='linked';next.requestId=request.id;next.reference=request.reference;
      } else if(input.action==='link') {
        const found=await c.query(`SELECT public_reference FROM service_requests
          WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND status<>'closed' FOR UPDATE`,[...scopeKeys(scope),input.requestId]);
        if(!found.rowCount) notFound();
        next.status='linked';next.requestId=input.requestId;next.reference=found.rows[0].public_reference;
      } else if('reason' in input) {
        next.status=action==='close'?'closed':'open';next.closeReason=action==='close'?input.reason:null;
      }
      await c.query(`UPDATE customer_enquiries SET version=$4,status=$5,assigned_to=$6,next_action=$7,callback_due_at=$8,request_id=$9,close_reason=$10
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[...keys,next.version,next.status,next.assignedTo,next.nextAction,next.callbackDueAt,next.requestId,next.closeReason]);
      return {aggregateId:id,aggregateType:'customer-enquiry',version:next.version,previous,next,
        reason:'reason' in input?input.reason:(input.action==='promote'&&input.distinctReason)||'Enquiry '+action+' recorded.'};
    },
    project:async(_c,m)=>response.parse(m.next),
  });
}

const paging=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),pageSize:z.coerce.number().int().min(1).max(50).default(25)}).strict();
const select=`SELECT e.id,e.version,e.status,first_touch.channel,first_touch.contact_identifier AS "contactIdentifier",
    first_touch.message,u.display_name AS "assignedToName",e.assigned_to AS "assignedTo",last_touch.recorded_at AS "lastContactAt",
    e.next_action AS "nextAction",e.callback_due_at AS "callbackDueAt",e.request_id AS "requestId",r.public_reference AS reference,e.close_reason AS "closeReason"
  FROM customer_enquiries e JOIN staff_users u ON u.id=e.assigned_to
  JOIN enquiry_contacts first_touch ON first_touch.organisation_id=e.organisation_id AND first_touch.site_id=e.site_id
    AND first_touch.enquiry_id=e.id AND first_touch.version=1
  JOIN LATERAL (SELECT recorded_at FROM enquiry_contacts WHERE organisation_id=e.organisation_id AND site_id=e.site_id
    AND enquiry_id=e.id ORDER BY version DESC LIMIT 1) last_touch ON true
  LEFT JOIN service_requests r ON r.organisation_id=e.organisation_id AND r.site_id=e.site_id AND r.id=e.request_id
  WHERE e.organisation_id=$1 AND e.site_id=$2`;

export async function readEnquiries(pool:Database,scope:Scope,requestId:string,raw:unknown,view='queue') {
  return scoped(pool,scope,async c=>{
    await requireActiveReadMembership(c,scope);
    await requireAccess(c,scope);
    const {page,pageSize,status:filter}=(view==='queue'?paging.extend({status:status.default('open')}):paging.extend({status:z.never().optional()})).parse(raw);
    const keys=scopeKeys(scope);
    const audit=(count:number)=>recordSensitiveRead(c,scope,'customer-enquiry-read-prepared',count,requestId);
    const bounds=[pageSize,(page-1)*pageSize];
    if(view==='assignees') {
      const result=await c.query(`SELECT u.id,u.display_name AS "displayName" ${assignees} ORDER BY u.display_name,u.id LIMIT $3 OFFSET $4`,[...keys,...bounds]);
      await audit(result.rows.length);
      const count=await c.query(`SELECT count(*)::int AS total ${assignees}`,keys);
      return {items:result.rows,page,pageSize,total:count.rows[0].total};
    }
    if(view==='queue') {
      const count=await c.query('SELECT count(*)::int AS total FROM customer_enquiries WHERE organisation_id=$1 AND site_id=$2 AND status=$3',[...keys,filter]);
      const result=await c.query(`${select} AND e.status=$3 ORDER BY e.callback_due_at NULLS LAST,last_touch.recorded_at DESC,e.id LIMIT $4 OFFSET $5`,
        [...keys,filter,...bounds]);
      await audit(result.rows.length);
      return {items:result.rows,page,pageSize,total:count.rows[0].total};
    }
    const args=[...keys,uuid.parse(view)];
    const result=await c.query(`${select} AND e.id=$3`,args);
    if(!result.rowCount) notFound();
    const count=await c.query('SELECT count(*)::int AS total FROM enquiry_contacts WHERE organisation_id=$1 AND site_id=$2 AND enquiry_id=$3',args);
    const contacts=await c.query(`SELECT channel,contact_identifier AS "contactIdentifier",message,recorded_at AS "recordedAt",u.display_name AS "actorName"
      FROM enquiry_contacts e JOIN staff_users u ON u.id=e.recorded_by
      WHERE e.organisation_id=$1 AND e.site_id=$2 AND e.enquiry_id=$3 ORDER BY version DESC LIMIT $4 OFFSET $5`,[...args,...bounds]);
    await audit(1+contacts.rows.length);
    return {...result.rows[0],events:contacts.rows,page,pageSize,total:count.rows[0].total};
  });
}
