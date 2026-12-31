import {createHash,randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Config} from './config.js';
import {type Database,type Scope,scoped} from './db.js';
import {ApiError} from './errors.js';
import {deliveryHeadersSchema,verifyBookingDelivery} from './platform-booking-envelope.js';
import {recordSensitiveRead} from './sensitive-read-audit.js';
import {runStaffCommand,lockAdvisoryRoots} from './commands.js';
import {
 vehicleServicesCatchmentV2CapturedSubmission as submission,vehicleServicesCatchmentV2Tracking as tracking,
 vehicleServicesCatchmentV2Approval as approval,
 vehicleServicesCatchmentV2Paths as paths,vehicleServicesCatchmentV2PrivatePaths as privatePaths,
 vehicleServicesCatchmentV2ZoneRequest as zoneRequest,vehicleServicesCatchmentV2ZoneResult as zoneResult,
 vehicleServicesCatchmentV2InvoiceRequest as invoiceRequest,vehicleServicesCatchmentV2InvoiceResult as invoiceResult,vehicleServicesCatchmentV2DetailedResult as detailedResult,
} from './vehicle-services-catchment-contract.js';

const keySchema=z.object({id:z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),secret:z.string().min(32),
 from:z.iso.datetime({offset:true}),until:z.iso.datetime({offset:true})}).strict()
 .refine(k=>Date.parse(k.until)>Date.parse(k.from));
const keysSchema=z.array(keySchema).min(1).max(3).refine(a=>new Set(a.map(k=>k.id)).size===a.length);
function configured(config:Config,now=Date.now()){
 if(config.CATCHMENT_V2_ENABLED!=='true'||config.CATCHMENT_V2_CONTRACT_CONFIRMED!=='true'||config.CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED!=='true'||
    !config.CATCHMENT_V2_ORGANISATION_ID||!config.CATCHMENT_V2_SITE_ID||!config.CATCHMENT_V2_ACTOR_ID) return null;
 let raw:unknown;try{raw=JSON.parse(config.CATCHMENT_V2_KEYS??'');}catch{return null;}
 const parsed=keysSchema.safeParse(raw);
 if(!parsed.success||new Set(parsed.data.map(k=>k.secret)).size!==parsed.data.length||parsed.data.some(k=>k.id===config.VEHICLE_SERVICES_INTAKE_KEY_ID||
  k.id===config.PLATFORM_BOOKING_KEY_ID||k.secret===config.VEHICLE_SERVICES_INTAKE_HMAC_SECRET||
  k.secret===config.PLATFORM_BOOKING_HMAC_SECRET))return null;
 const keys=parsed.data.filter(k=>Date.parse(k.from)<=now&&now<Date.parse(k.until));
 if(!keys.length||config.CATCHMENT_V2_ACTOR_ID===config.VEHICLE_SERVICES_INTAKE_ACTOR_ID||
   config.CATCHMENT_V2_ACTOR_ID===config.PLATFORM_BOOKING_ACTOR_ID)return null;
 const scope:Scope={organisationId:config.CATCHMENT_V2_ORGANISATION_ID,siteId:config.CATCHMENT_V2_SITE_ID,actorId:config.CATCHMENT_V2_ACTOR_ID};
 return {keys,scope};
}
function authenticate(req:FastifyRequest,config:Config,path:string){
 const service=configured(config);
 if(!service)throw new ApiError(404,'FEATURE_UNAVAILABLE','Direct catchment requests are unavailable.');
 const invalid=()=>new ApiError(401,'INVALID_TRANSFER','Transfer could not be authenticated.');
 if(req.method!=='POST'||req.url!==path||!Buffer.isBuffer(req.body))throw invalid();
 const h=deliveryHeadersSchema.safeParse({keyId:req.headers['x-vehicle-services-key-id'],
 timestamp:req.headers['x-vehicle-services-timestamp'],deliveryId:req.headers['x-vehicle-services-delivery-id'],
 bodyDigest:req.headers['x-vehicle-services-body-sha256'],signature:req.headers['x-vehicle-services-signature']});
 const key=h.success?service.keys.find(k=>k.id===h.data.keyId):undefined;
 if(!h.success||!key||!verifyBookingDelivery(req.body,h.data,Buffer.from(key.secret),Date.now(),'POST',path))throw invalid();
 let body:unknown;try{body=JSON.parse(req.body.toString('utf8'));}catch{throw new ApiError(400,'INVALID_BOOKING','Invalid transfer.');}
 return {scope:service.scope,headers:h.data,body};
}
const requestLinkSchema=z.object({id:z.string(),external_id:z.string(),request_id:z.string(),party_id:z.string(),identity_link_id:z.string().optional()});
type RequestLink=z.infer<typeof requestLinkSchema>;
const scopeArgs=(s:Scope)=>[s.organisationId,s.siteId];
async function grant(c:import('pg').PoolClient,s:Scope,cap:string){
 const m=await c.query('SELECT public.lock_membership($1,$2) AS writable',[s.actorId,s.siteId]);
 if(m.rows[0]?.writable!==true)throw new ApiError(403,'INTEGRATION_ACTOR_INACTIVE','Access unavailable.');
 const r=await c.query('SELECT public.lock_catchment_grant($1) AS grant',[cap]);
 if(!r.rows[0]?.grant)throw new ApiError(403,'INTEGRATION_GRANT_REQUIRED','Access unavailable.');
}
async function linked(c:import('pg').PoolClient,s:Scope,subject:string,vehicle?:string){
 const r=await c.query(`SELECT l.id,l.vehicle_reference,l.account_id,a.party_id,a.vehicle_id FROM catchment_v2_identity_links l
 JOIN catchment_customer_accounts a ON a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.id=l.account_id
 WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.customer_subject=$3 AND ($4::text IS NULL OR l.vehicle_reference=$4)
 AND l.revoked_at IS NULL AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id AND e.scan_state='accepted')
 AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=a.organisation_id AND e.site_id=a.site_id AND e.id=a.evidence_id AND e.scan_state='accepted')
 AND NOT EXISTS(SELECT 1 FROM catchment_account_revocations v
 WHERE v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.account_id=a.id)`,[...scopeArgs(s),subject,vehicle??null]);
 if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Request unavailable.');
 return r.rows;
}
async function owned(c:import('pg').PoolClient,s:Scope,external:string,subject:string){
 const r=await c.query(`SELECT r.*,l.customer_subject,l.vehicle_reference,a.party_id,a.vehicle_id
 FROM catchment_v2_requests r JOIN catchment_v2_identity_links l ON l.organisation_id=r.organisation_id AND l.site_id=r.site_id AND l.id=r.identity_link_id
 JOIN catchment_customer_accounts a ON a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.id=l.account_id
 WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.external_id=$3 AND l.customer_subject=$4
 AND l.revoked_at IS NULL AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id AND e.scan_state='accepted')
 AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=a.organisation_id AND e.site_id=a.site_id AND e.id=a.evidence_id AND e.scan_state='accepted')
 AND NOT EXISTS(SELECT 1 FROM catchment_account_revocations v
 WHERE v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.account_id=a.id)`,[...scopeArgs(s),external,subject]);
 if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Request unavailable.');
 return requestLinkSchema.parse(r.rows[0]);
}
async function projection(c:import('pg').PoolClient,s:Scope,link:RequestLink){
 const q=await c.query(`SELECT q.id,q.revision,q.snapshot,c.state FROM service_catchment_cases c
 JOIN service_catchment_quotes q ON q.organisation_id=c.organisation_id AND q.site_id=c.site_id AND q.case_id=c.id
 WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.request_id=$3 ORDER BY q.revision DESC LIMIT 1`,[...scopeArgs(s),link.request_id]);
 const row=q.rows[0];
 const latest=await c.query(`SELECT revision FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2
 AND request_link_id=$3 AND action='submission' ORDER BY revision DESC LIMIT 1`,[...scopeArgs(s),link.id]);
 const binding=row?await c.query('SELECT 1 FROM catchment_v2_quote_bindings WHERE organisation_id=$1 AND site_id=$2 AND request_link_id=$3 AND quote_id=$4 AND revision=$5',
  [...scopeArgs(s),link.id,row.id,latest.rows[0]?.revision]):null;
 if(!row||!binding?.rowCount)return detailedResult.parse({contractVersion:2,externalRequestId:link.external_id,requestId:link.request_id,state:'manual-review',eligibility:'manual-review',quote:null});
 const state=row.state==='quoted'?'awaiting-approval':row.state==='approved'?'approved':
  row.state==='dispatched'?'dispatched':row.state==='completed'?'completed':'manual-review';
 const snap=row.snapshot,classification=snap.decision.classification;
 const reviewed=await c.query(`SELECT 1 FROM service_catchment_safety_reviews v JOIN service_catchment_cases c
 ON c.organisation_id=v.organisation_id AND c.site_id=v.site_id AND c.id=v.case_id
 JOIN work_orders w ON w.organisation_id=c.organisation_id AND w.site_id=c.site_id AND w.id=c.work_order_id
 JOIN evidence_records e ON e.organisation_id=v.organisation_id AND e.site_id=v.site_id AND e.id=v.evidence_id AND e.scan_state='accepted'
 JOIN staff_qualifications q ON q.organisation_id=v.organisation_id AND q.site_id=v.site_id AND q.id=v.qualification_id
 JOIN memberships m ON m.site_id=q.site_id AND m.user_id=q.staff_user_id AND m.active
 JOIN staff_users u ON u.id=q.staff_user_id AND u.active
 WHERE v.organisation_id=$1 AND v.site_id=$2 AND v.quote_id=$3 AND c.request_id=$4 AND v.work_order_version=w.version
 AND q.state='accepted' AND q.valid_from<=clock_timestamp() AND (q.valid_until IS NULL OR q.valid_until>clock_timestamp())
 AND q.powertrain_classes @> ARRAY[w.powertrain_class]::text[] AND q.restrictions='[]'::jsonb
 AND NOT EXISTS(SELECT 1 FROM staff_qualifications n WHERE n.organisation_id=q.organisation_id AND n.site_id=q.site_id
  AND n.staff_user_id=q.staff_user_id AND n.qualification_code=q.qualification_code AND n.qualification_revision>q.qualification_revision)
 AND NOT EXISTS(SELECT 1 FROM holds h JOIN work_orders hw ON hw.organisation_id=h.organisation_id AND hw.site_id=h.site_id AND hw.id=h.work_order_id
  LEFT JOIN work_order_hold_resolutions hr ON hr.organisation_id=h.organisation_id AND hr.site_id=h.site_id AND hr.work_order_id=h.work_order_id AND hr.hold_id=h.id
  WHERE h.organisation_id=w.organisation_id AND h.site_id=w.site_id AND hw.vehicle_id=w.vehicle_id AND h.severity='stop' AND hr.id IS NULL)
 AND w.powertrain_class IS NOT NULL
 AND (w.powertrain_class NOT IN ('EV','HYB') OR EXISTS(
  SELECT 1 FROM ev_assessment_cases a JOIN work_orders ew ON ew.organisation_id=a.organisation_id AND ew.site_id=a.site_id AND ew.id=a.work_order_id
  JOIN ev_assessment_revisions er ON er.organisation_id=a.organisation_id AND er.site_id=a.site_id AND er.case_id=a.id AND er.state='issued'
  WHERE a.organisation_id=w.organisation_id AND a.site_id=w.site_id AND ew.vehicle_id=w.vehicle_id
  AND er.content->>'safetyHoldOpen'='false' AND er.revision=(SELECT max(n.revision) FROM ev_assessment_revisions n
   WHERE n.organisation_id=a.organisation_id AND n.site_id=a.site_id AND n.case_id=a.id AND n.state='issued')))
 LIMIT 1`,[...scopeArgs(s),row.id,link.request_id]);
 const payer=snap.input.payerKind;
 const benefit=snap.benefit;
 if(!['customer','insurer'].includes(payer)||!benefit.status)return detailedResult.parse({contractVersion:2,externalRequestId:link.external_id,requestId:link.request_id,state:'manual-review',eligibility:'manual-review',quote:null});
 const entitlement={applied:BigInt(benefit.minor)>0n,creditMinor:benefit.minor,status:benefit.status,
  coveredServices:benefit.coveredServices,excludedServices:benefit.excludedServices};
 const legs=snap.input.legs.map((l:{kind:string;metres:string})=>({kind:l.kind,metres:l.metres}));
 const safety=reviewed.rowCount?'reviewed':'review-required';
 const reason=Date.parse(snap.price.validUntil)<=Date.now()?'expired':state!=='awaiting-approval'?'state-review-required':
  payer==='insurer'?'insurer-approval-required':!reviewed.rowCount?'safety-review-required':'ready';
 // Hash an explicitly ordered disclosure, independent of JSONB object key ordering.
 const digest=createHash('sha256').update(JSON.stringify([1,row.id,row.revision,snap.input.tariffId,payer,
  entitlement.status,entitlement.creditMinor,entitlement.coveredServices,entitlement.excludedServices,
  legs.map((l:{kind:string;metres:string})=>[l.kind,l.metres]),safety,snap.price.lines.map((l:{code:string;amountMinor:string})=>[l.code,l.amountMinor]),
  snap.price.totalMinor,snap.price.validUntil])).digest('hex');
 return detailedResult.parse({contractVersion:2,externalRequestId:link.external_id,requestId:link.request_id,state,
  eligibility:classification==='local'||classification==='inbound-exception'?classification:'manual-review',
  quote:{id:row.id,revision:row.revision,currency:'GHS',lines:snap.price.lines,
   totalMinor:snap.price.totalMinor,validUntil:snap.price.validUntil,details:{
    tariffVersionId:snap.input.tariffId,payer,entitlement,legs,safety,
    disclosure:{version:1,digest,customerMayAccept:reason==='ready',reason},supplementary:row.revision>1,
   }}});

}
async function mutate(db:Database,s:Scope,action:'submission'|'approval',delivery:string,digest:string,raw:unknown){
 const input=action==='submission'?submission.parse(raw):approval.parse(raw);
 z.uuid().parse(input.externalRequestId);
 const eventId=randomUUID();
 return runStaffCommand(db,{scope:s,commandId:delivery,operation:'catchment.v2.'+action,targetAggregateId:input.externalRequestId,
  payload:{digest,input},responseSchema:detailedResult,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[`catchment-v2:${s.organisationId}:${s.siteId}:${input.externalRequestId}`,
   ...(action==='approval' ? [`catchment-consent:${s.organisationId}:${s.siteId}:${approval.parse(input).consentReference}`] : [])]),
  authorize:async c=>{await grant(c,s,action==='submission'?'catchment.integration.submit':'catchment.integration.consent');
    if(action==='submission')await linked(c,s,input.customerSubject,(input as z.infer<typeof submission>).vehicleReference);
    else await owned(c,s,input.externalRequestId,input.customerSubject);},
  apply:async c=>{
   const existing=await c.query('SELECT body_sha256 FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2 AND delivery_id=$3',[...scopeArgs(s),delivery]);
   if(existing.rowCount)throw new ApiError(409,'DELIVERY_CONFLICT','Delivery already recorded.');
   let link:RequestLink;
   if(action==='submission'){
    const b=submission.parse(input);
    const accounts=await linked(c,s,b.customerSubject,b.vehicleReference);
    if(accounts.length!==1)throw new ApiError(409,'IDENTITY_AMBIGUOUS','Account requires review.');
    const old=await c.query('SELECT id FROM catchment_v2_requests WHERE organisation_id=$1 AND site_id=$2 AND external_id=$3',[...scopeArgs(s),b.externalRequestId]);
    if(old.rowCount){
     link=await owned(c,s,b.externalRequestId,b.customerSubject);
     await lockAdvisoryRoots(c,[`catchment-request:${s.organisationId}:${s.siteId}:${link.request_id}`]);
     if(link.identity_link_id!==accounts[0].id)throw new ApiError(409,'IDENTITY_CONFLICT','Vehicle link changed.');
     const prior=await c.query("SELECT body_sha256 FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2 AND request_link_id=$3 AND action='submission' AND revision=$4",[...scopeArgs(s),link.id,b.revision]);
     if(prior.rowCount){
      if(prior.rows[0].body_sha256!==digest)throw new ApiError(409,'REVISION_CONFLICT','Revision content differs.');
      throw new ApiError(409,'REVISION_ALREADY_RECEIVED','Retry with the original delivery ID.');
     }
     const latest=await c.query("SELECT max(revision)::int AS n FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2 AND request_link_id=$3 AND action='submission'",[...scopeArgs(s),link.id]);
     if(b.revision!==latest.rows[0].n+1)throw new ApiError(409,'REVISION_CONFLICT','Use the next revision.');
    }else{
     if(b.revision!==1)throw new ApiError(409,'REVISION_CONFLICT','Start with revision one.');
     const requestId=randomUUID(),id=randomUUID();
     await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",[requestId,...scopeArgs(s)]);
     await c.query(`INSERT INTO service_requests(id,organisation_id,site_id,version,request_kind,source_channel,concern,reported_vehicle,created_by)
      VALUES($1,$2,$3,1,$7,'vehicle-services:catchment-v2',$4,$5,$6)`,
      [requestId,...scopeArgs(s),b.condition,b.vehicleReference,s.actorId,['home','workplace','mobile-service'].includes(b.service)?'routine-maintenance':'repair-maintenance']);
     await c.query('INSERT INTO catchment_v2_requests(id,organisation_id,site_id,external_id,identity_link_id,request_id,initial_revision) VALUES($1,$2,$3,$4,$5,$6,1)',[id,...scopeArgs(s),b.externalRequestId,accounts[0].id,requestId]);
     link={id,external_id:b.externalRequestId,request_id:requestId,party_id:accounts[0].party_id,identity_link_id:accounts[0].id};
    }
   }else{
    const b=approval.parse(input);link=await owned(c,s,b.externalRequestId,b.customerSubject);
    await lockAdvisoryRoots(c,[`catchment:${s.organisationId}:${s.siteId}`,`catchment-request:${s.organisationId}:${s.siteId}:${link.request_id}`]);
    if(b.quoteId){
     const current=await projection(c,s,link);
     if(current.quote?.id!==b.quoteId||current.quote.details.disclosure.digest!==b.disclosureDigest)
      throw new ApiError(409,'QUOTE_CONFLICT','Refresh the current disclosure.');
     if(b.decision==='accept'&&!current.quote.details.disclosure.customerMayAccept)
      throw new ApiError(409,'QUOTE_REVIEW','This quote requires staff or insurer review.');
    }
    const consent=await c.query(`SELECT 1 FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2
     AND action='approval' AND payload->>'consentReference'=$3`,[...scopeArgs(s),b.consentReference]);
    if(consent.rowCount)throw new ApiError(409,'CONSENT_CONFLICT','Consent reference has already been recorded.');
    // The signed consent is retained as intent. Staff independently verifies payer evidence before dispatch.
   }
   const response=action==='submission'&&submission.parse(input).revision>1
    ? detailedResult.parse({contractVersion:2,externalRequestId:link.external_id,requestId:link.request_id,state:'manual-review',eligibility:'manual-review',quote:null})
    : await projection(c,s,link);
   await c.query(`INSERT INTO catchment_v2_deliveries(organisation_id,site_id,delivery_id,request_link_id,action,revision,body_sha256,payload,response)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...scopeArgs(s),delivery,link.id,action,
     action==='submission'?submission.parse(input).revision:1,digest,JSON.stringify(input),JSON.stringify(response)]);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-v2-delivery')",[eventId,...scopeArgs(s)]);
   return {aggregateId:eventId,aggregateType:'catchment-v2-delivery',version:1,previous:{},next:{requestId:link.request_id,action,delivery},reason:'Signed Vehicle Services transfer.'};
  },project:async c=>{const r=await c.query('SELECT response FROM catchment_v2_deliveries WHERE organisation_id=$1 AND site_id=$2 AND delivery_id=$3',[...scopeArgs(s),delivery]);return detailedResult.parse(r.rows[0].response);}
 });
}

export function registerVehicleServicesCatchmentRoutes(app:FastifyInstance,db:Database,config:Config){
 // Encapsulated parser retains the exact signed bytes without changing v1 parsers.
 app.register(async child=>{
  child.removeContentTypeParser('application/json');
  child.addContentTypeParser('application/json',{parseAs:'buffer'},(_req,body,done)=>done(null,body));
  child.post(privatePaths.zone,{bodyLimit:1024,logLevel:'silent'},async(req,reply)=>{
   const {scope,body}=authenticate(req,config,privatePaths.zone);zoneRequest.parse(body);
   const data=await scoped(db,scope,async c=>{
    await grant(c,scope,'catchment.integration.read');
    const q=await c.query(`SELECT p.id,p.revision,p.payload FROM service_catchment_proposals p
     JOIN service_catchment_decisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
     WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.kind='zone' AND d.approved
     AND (p.payload->>'effectiveFrom')::timestamptz<=clock_timestamp()
     AND (p.payload->>'effectiveUntil' IS NULL OR (p.payload->>'effectiveUntil')::timestamptz>clock_timestamp())
     AND NOT EXISTS(SELECT 1 FROM service_catchment_proposals n JOIN service_catchment_decisions nd
      ON nd.organisation_id=n.organisation_id AND nd.site_id=n.site_id AND nd.proposal_id=n.id
      WHERE n.organisation_id=p.organisation_id AND n.site_id=p.site_id AND n.supersedes_id=p.id
      AND nd.approved AND (n.payload->>'effectiveFrom')::timestamptz<=clock_timestamp())`,scopeArgs(scope));
    if(q.rowCount!==1)throw new ApiError(409,'ZONE_REVIEW','An effective approved boundary is required.');
    const row=q.rows[0],p=row.payload;
    return zoneResult.parse({contractVersion:2,zoneId:row.id,revision:row.revision,reference:p.reference,
     radiusMetres:p.radiusMetres,method:p.method,boundary:p.boundary,boundaryToleranceMetres:p.boundaryToleranceMetres,
     polygon:p.polygon,effectiveFrom:p.effectiveFrom,effectiveUntil:p.effectiveUntil});
   });return reply.header('Cache-Control','no-store').send(data);
  });
  child.post(privatePaths.invoice,{bodyLimit:4096,logLevel:'silent'},async(req,reply)=>{
   const {scope,body}=authenticate(req,config,privatePaths.invoice),b=invoiceRequest.parse(body);
   const data=await scoped(db,scope,async c=>{
    await grant(c,scope,'catchment.integration.read');
    const finance=await c.query("SELECT public.lock_vehicle_operation_grant('finance.invoice.read') AS grant");
    if(!finance.rows[0]?.grant)throw new ApiError(403,'INVOICE_ACCESS_REQUIRED','Invoice access unavailable.');
    z.uuid().parse(b.externalRequestId);
    const link=await owned(c,scope,b.externalRequestId,b.customerSubject);
    const r=await c.query(`SELECT i.*,c.id AS case_id FROM vehicle_invoice_revisions i JOIN service_catchment_cases c
     ON c.organisation_id=i.organisation_id AND c.site_id=i.site_id AND c.work_order_id=i.work_order_id
     WHERE i.organisation_id=$1 AND i.site_id=$2 AND i.invoice_id=$3 AND c.request_id=$4
     AND i.payer_party_id=$5 AND i.currency_code='GHS' ORDER BY i.revision DESC LIMIT 1`,
     [...scopeArgs(scope),b.invoiceId,link.request_id,link.party_id]);
    if(!r.rowCount||r.rows[0].state!=='issued')throw new ApiError(404,'NOT_FOUND','Invoice unavailable.');
    const invoice=r.rows[0],sources=invoice.source_snapshot as {source_record_id:string}[];
    const ids=sources.map(x=>x.source_record_id);
    const matched=await c.query('SELECT id FROM catchment_actuals WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND id=ANY($4::uuid[])',
      [...scopeArgs(scope),invoice.case_id,ids]);
    if(!ids.length||matched.rowCount!==new Set(ids).size)throw new ApiError(404,'NOT_FOUND','Invoice unavailable.');
    await recordSensitiveRead(c,scope,'catchment-read-prepared',1,randomUUID());
    return invoiceResult.parse({contractVersion:2,invoiceId:invoice.invoice_id,number:invoice.number_text,currency:'GHS',
      totalMinor:String(invoice.total_minor),contentSha256:invoice.content_sha256});
   });return reply.header('Cache-Control','no-store').send(data);
  });
  for(const action of ['submission','tracking','approval'] as const){
   child.post(paths[action],{bodyLimit:16384,logLevel:'silent'},async(req,reply)=>{
    const {scope,headers,body}=authenticate(req,config,paths[action]);
    let response;
    if(action==='tracking'){
     const b=tracking.parse(body);z.uuid().parse(b.externalRequestId);
     response=await scoped(db,scope,async c=>{await grant(c,scope,'catchment.integration.read');
       const view=await projection(c,scope,await owned(c,scope,b.externalRequestId,b.customerSubject));
       await recordSensitiveRead(c,scope,'catchment-read-prepared',1,randomUUID());return view;});
    }else response=await mutate(db,scope,action,headers.deliveryId,headers.bodyDigest,body);
    return reply.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').send(response);
   });
  }
 });
}
