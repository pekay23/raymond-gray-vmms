import { createHash,randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid,scoped } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';

const text=z.string().trim().min(1).max(500),money=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const profile=z.object({legalName:text,legalAddress:text,registrationReference:text,currency:z.string().regex(/^[A-Z]{3}$/),
 precision:z.number().int().min(0).max(4),taxPolicyReference:text,terms:text,senderReference:text.nullable()}).strict();
const contact=z.object({payerId:uuid,billingName:text,billingAddress:text,email:z.email().max(254),
 verificationEvidenceId:uuid,consentReference:text,validUntil:z.iso.date()}).strict();
const document=z.object({sourceKind:z.enum(['invoice','receipt']),sourceId:uuid,profileId:uuid,contactId:uuid,
 lines:z.array(z.object({sourceId:uuid,description:text}).strict()).max(100),
 netMinor:money,taxes:z.array(z.object({label:text,amountMinor:money}).strict()).max(10)}).strict();
const proposal=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('profile'),content:profile,reason:text}).strict(),
 z.object({kind:z.literal('contact'),content:contact,reason:text}).strict(),
 z.object({kind:z.literal('document'),content:document,reason:text}).strict(),
]);
const decision=z.object({approved:z.boolean(),reason:text}).strict();
const intent=z.object({artifactId:uuid,reason:text}).strict();
const result=z.object({id:uuid,state:z.string()});
const args=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
const lock=(c:PoolClient,s:Scope)=>lockAdvisoryRoots(c,[`vehicle-documents:${s.organisationId}:${s.siteId}`]);
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_vehicle_document_grant($1) AS g',[cap]);
 if(!r.rows[0]?.g)throw new ApiError(403,'DOCUMENT_GRANT_REQUIRED','Current financial document authority is required.');
 return uuid.parse(r.rows[0].g.id);
}
const auth=(cap:string,save:(id:string)=>void=()=>{})=>async(c:PoolClient,m:{canWrite:boolean})=>{
 if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');save(await grant(c,cap));
};
async function root(c:PoolClient,s:Scope,id:string) {
 await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-document-control')",
  [id,s.organisationId,s.siteId]);
}
function mutation(id:string,state:string,version:number) {
 return {aggregateId:id,aggregateType:'vehicle-document-control',version,previous:{},next:{state},reason:'Financial document control recorded'};
}
export async function proposeVehicleDocument(db:Database,s:Scope,key:string,raw:unknown) {
 const i=proposal.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.document-proposed',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lock(c,s),authorize:auth('finance.document.prepare'),
 apply:async c=>{
  await root(c,s,id);
  await c.query('INSERT INTO vehicle_document_requests(id,organisation_id,site_id,kind,payload,proposed_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [id,s.organisationId,s.siteId,i.kind,JSON.stringify(i),s.actorId,key]);
  return mutation(id,'proposed',1);
 },project:async()=>({id,state:'proposed'})});
}
async function approved(c:PoolClient,s:Scope,id:string,kind:string) {
 const r=await c.query(`SELECT r.payload FROM vehicle_document_requests r JOIN vehicle_document_decisions d
  ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
  WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3 AND r.kind=$4 AND d.approved`,[...args(s,id),kind]);
 if(!r.rowCount)throw new ApiError(409,'APPROVAL_REQUIRED','An approved document configuration or contact is required.');
 return r.rows[0].payload.content as unknown;
}
const require=createRequire(import.meta.url);
let font:Buffer|undefined;
async function render(snapshot:Record<string,unknown>) {
 const doc=new PDFDocument({size:'A4',margin:48,info:{Title:'Raymond Gray '+String(snapshot.kind)}});
 const chunks:Buffer[]=[];
 const done=new Promise<Buffer>((resolve,reject)=>{doc.on('data',(b:Buffer)=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 font??=readFileSync(require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf'));
 const format=(v:unknown)=>{
  const n=BigInt(String(v)),precision=Number(snapshot.precision),scale=10n**BigInt(precision);
  return String(snapshot.currency)+' '+(n/scale).toString()+(precision?'.'+(n%scale).toString().padStart(precision,'0'):'');
 };
 const heading=(v:string)=>doc.moveDown(.7).fontSize(13).fillColor('#a74440').text(v).fillColor('#20303a').fontSize(10).moveDown(.3);
 doc.font(font).fillColor('#20303a').fontSize(19).text('RAYMOND GRAY').fontSize(14)
  .text(snapshot.kind==='invoice'?'Invoice':'Payment receipt').fontSize(10).moveDown();
 doc.text('Number  '+String(snapshot.number)).text('Invoice  '+String(snapshot.invoiceNumber))
  .text('Issued  '+String(snapshot.issuedAt));
 heading('From');doc.text(String(snapshot.legalName)).text(String(snapshot.legalAddress))
  .text('Registration  '+String(snapshot.registrationReference));
 heading('Bill to');doc.text(String(snapshot.billingName)).text(String(snapshot.billingAddress));
 const lines=snapshot.lines as {description:string;amountMinor:string}[];
 const taxes=snapshot.taxes as {label:string;amountMinor:string}[];
 if(snapshot.kind==='invoice') {
  heading('Approved work');
  for(const l of lines)doc.text(l.description+'   '+format(l.amountMinor)).moveDown(.2);
  heading('Tax and totals');doc.text('Net  '+format(snapshot.netMinor));
  for(const t of taxes)doc.text(t.label+'  '+format(t.amountMinor));
 } else heading('Payment received');
 doc.fontSize(13).text('Total  '+format(snapshot.totalMinor));
 if(snapshot.kind==='invoice') {heading('Payment terms');doc.text(String(snapshot.terms));}
 doc.end();return done;
}
async function issueArtifact(c:PoolClient,s:Scope,id:string,input:z.infer<typeof document>) {
 const p=profile.parse(await approved(c,s,input.profileId,'profile'));
 const contactInfo=contact.parse(await approved(c,s,input.contactId,'contact'));
 if(contactInfo.validUntil<new Date().toISOString().slice(0,10))throw new ApiError(409,'CONTACT_EXPIRED','The verified billing contact has expired.');
 let payer:string,cc:string,total:string,number:string,invoiceNumber:string;
 let sourceLines:{id:string;source_kind:string;amount_minor:string}[]=[];
 if(input.sourceKind==='invoice') {
  const r=await c.query("SELECT * FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND state='issued'",args(s,input.sourceId));
  if(!r.rowCount)throw new ApiError(409,'ISSUED_INVOICE_REQUIRED','An issued invoice is required.');
  const x=r.rows[0];payer=x.payer_party_id;cc=x.currency_code;total=String(x.total_minor);number=x.number_text;invoiceNumber=number;
  sourceLines=x.source_snapshot;
  if(!Array.isArray(sourceLines)||sourceLines.length!==input.lines.length||new Set(input.lines.map(l=>l.sourceId)).size!==input.lines.length||
    input.lines.some(l=>!sourceLines.some(a=>a.id===l.sourceId)))
   throw new ApiError(409,'SOURCE_LINES_REQUIRED','Describe each approved invoice source exactly once.');
  if(BigInt(input.netMinor)+input.taxes.reduce((v,t)=>v+BigInt(t.amountMinor),0n)!==BigInt(total))
   throw new ApiError(409,'TAX_TOTAL_MISMATCH','Net and tax amounts must equal the issued total.');
 } else {
  const r=await c.query(`SELECT r.receipt_number,r.amount_minor,r.currency_code,i.payer_party_id,i.number_text
   FROM vehicle_receipts r JOIN vehicle_invoice_revisions i ON i.organisation_id=r.organisation_id AND i.site_id=r.site_id AND i.id=r.invoice_revision_id
   WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3`,args(s,input.sourceId));
  if(!r.rowCount)throw new ApiError(409,'RECEIPT_REQUIRED','A verified receipt is required.');
  const x=r.rows[0];payer=x.payer_party_id;cc=x.currency_code;total=String(x.amount_minor);number=x.receipt_number;invoiceNumber=x.number_text;
  if(input.lines.length||input.taxes.length||input.netMinor!==total)throw new ApiError(409,'RECEIPT_AMOUNT_MISMATCH','Receipt must match its verified allocation.');
 }
 if(p.currency!==cc||contactInfo.payerId!==payer)throw new ApiError(409,'DOCUMENT_PARTY_MISMATCH','Profile and verified payer contact must match the source.');
 const prior=await c.query('SELECT 1 FROM vehicle_financial_artifacts WHERE organisation_id=$1 AND site_id=$2 AND source_kind=$3 AND source_id=$4',
  [s.organisationId,s.siteId,input.sourceKind,input.sourceId]);
 if(prior.rowCount)throw new ApiError(409,'DOCUMENT_EXISTS','This source already has an issued document.');
 const snapshot={kind:input.sourceKind,number,invoiceNumber,issuedAt:new Date().toISOString(),legalName:p.legalName,
  legalAddress:p.legalAddress,registrationReference:p.registrationReference,billingName:contactInfo.billingName,
  billingAddress:contactInfo.billingAddress,currency:cc,precision:p.precision,totalMinor:total,netMinor:input.netMinor,
  taxPolicyReference:p.taxPolicyReference,taxes:input.taxes,terms:p.terms,
  lines:input.lines.map(l=>({description:l.description,amountMinor:String(sourceLines.find(a=>a.id===l.sourceId)?.amount_minor??0)}))};
 const pdf=await render(snapshot),hash=createHash('sha256').update(pdf).digest('hex');
 await c.query('INSERT INTO vehicle_financial_artifacts(id,organisation_id,site_id,source_kind,source_id,snapshot,pdf,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
  [id,s.organisationId,s.siteId,input.sourceKind,input.sourceId,JSON.stringify({...snapshot,contactId:input.contactId,profileId:input.profileId}),pdf,hash]);
}
export async function decideVehicleDocument(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=decision.parse(raw);let g:string,kind:string;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.document-decided',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:async c=>{await lock(c,s);const r=await c.query('SELECT kind FROM vehicle_document_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  if(!r.rowCount)throw new ApiError(404,'REQUEST_NOT_FOUND','Document request unavailable.');kind=r.rows[0].kind;},
 authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');
  g=await grant(c,kind==='contact'?'finance.contact.verify':'finance.document.approve');},
 apply:async c=>{
  const r=await c.query('SELECT * FROM vehicle_document_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  const row=r.rows[0];if(row.proposed_by===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','Independent approval required.');
  const prior=await c.query('SELECT 1 FROM vehicle_document_decisions WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',args(s,id));
  if(prior.rowCount)throw new ApiError(409,'ALREADY_DECIDED','Request already decided.');
  const req=proposal.parse(row.payload);
  if(i.approved&&req.kind==='contact') {
   const e=await c.query("SELECT 1 FROM evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",args(s,req.content.verificationEvidenceId));
   const p=await c.query('SELECT 1 FROM parties WHERE organisation_id=$1 AND id=$2',[s.organisationId,req.content.payerId]);
   if(!e.rowCount||!p.rowCount||req.content.validUntil<new Date().toISOString().slice(0,10))
    throw new ApiError(409,'CONTACT_VERIFICATION_REQUIRED','Current payer and accepted verification evidence are required.');
  }
  if(i.approved&&req.kind==='document')await issueArtifact(c,s,id,req.content);
  await c.query('INSERT INTO vehicle_document_decisions(organisation_id,site_id,request_id,approved,decided_by,grant_id,command_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [...args(s,id),i.approved,s.actorId,g!,key]);
  return mutation(id,i.approved?'approved':'declined',2);
 },project:async()=>({id,state:i.approved?'approved':'declined'})});
}
export async function requestVehicleDocumentDelivery(db:Database,s:Scope,key:string,raw:unknown) {
 const i=intent.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.document-delivery-requested',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lock(c,s),authorize:auth('finance.document-send'),
 apply:async c=>{
  const r=await c.query('SELECT snapshot FROM vehicle_financial_artifacts WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,i.artifactId));
  if(!r.rowCount)throw new ApiError(404,'DOCUMENT_NOT_FOUND','Document unavailable.');
  const snap=r.rows[0].snapshot as {contactId:string;profileId:string};
  const p=profile.parse(await approved(c,s,snap.profileId,'profile')),contactInfo=contact.parse(await approved(c,s,snap.contactId,'contact'));
  if(!p.senderReference||contactInfo.validUntil<new Date().toISOString().slice(0,10))
   throw new ApiError(409,'DELIVERY_NOT_CONFIGURED','A current verified contact and approved sender are required.');
  const prior=await c.query('SELECT 1 FROM vehicle_document_delivery_intents WHERE organisation_id=$1 AND site_id=$2 AND artifact_id=$3 AND contact_id=$4',
   [s.organisationId,s.siteId,i.artifactId,snap.contactId]);
  if(prior.rowCount)throw new ApiError(409,'DELIVERY_EXISTS','An intent already exists. Retry the same delivery.');
  await root(c,s,id);
  await c.query('INSERT INTO vehicle_document_delivery_intents(id,organisation_id,site_id,artifact_id,contact_id,sender_reference,requested_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [id,s.organisationId,s.siteId,i.artifactId,snap.contactId,p.senderReference,s.actorId,key]);
  return mutation(id,'queued',1);
 },project:async()=>({id,state:'queued'})});
}
export async function readVehicleDocuments(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'finance.document.read');
  const r=await c.query(`SELECT r.id,r.kind,r.payload,d.approved FROM vehicle_document_requests r LEFT JOIN vehicle_document_decisions d
   ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
   WHERE r.organisation_id=$1 AND r.site_id=$2 ORDER BY r.created_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  const a=await c.query('SELECT id,source_kind AS "sourceKind",sha256 FROM vehicle_financial_artifacts WHERE organisation_id=$1 AND site_id=$2 ORDER BY created_at DESC LIMIT 100',[s.organisationId,s.siteId]);
  const intents=await c.query(`SELECT i.id,i.artifact_id AS "artifactId",coalesce((SELECT a.outcome FROM vehicle_document_delivery_attempts a
   WHERE a.organisation_id=i.organisation_id AND a.site_id=i.site_id AND a.intent_id=i.id ORDER BY a.created_at DESC LIMIT 1),'queued') AS state
   FROM vehicle_document_delivery_intents i WHERE i.organisation_id=$1 AND i.site_id=$2 ORDER BY i.created_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'vehicle-financial-documents-read-prepared',r.rowCount??0,randomUUID());
  const permission=await c.query("SELECT public.lock_vehicle_document_grant('finance.contact.verify') AS g");
  const requests=r.rows.map(row=>row.kind==='contact'&&!permission.rows[0]?.g
   ?{...row,payload:{kind:'contact',reason:'Restricted billing contact'}}:row);
  const actions:string[]=[];
  for(const cap of ['finance.document.prepare','finance.document.approve','finance.contact.verify','finance.document-send']) {
   const g=await c.query('SELECT public.lock_vehicle_document_grant($1) AS g',[cap]);if(g.rows[0]?.g)actions.push(cap);
  }
  return {requests,artifacts:a.rows,intents:intents.rows,actions};
 });
}
export async function downloadVehicleDocument(db:Database,s:Scope,id:string) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'finance.document.read');
  const r=await c.query('SELECT pdf,sha256 FROM vehicle_financial_artifacts WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  if(!r.rowCount)throw new ApiError(404,'DOCUMENT_NOT_FOUND','Document unavailable.');
  await recordSensitiveRead(c,s,'vehicle-financial-documents-read-prepared',1,randomUUID());
  return r.rows[0] as {pdf:Buffer;sha256:string};
 });
}
/** The caller must supply an approved, idempotent transport. No production transport is enabled here. */
export type VehicleDocumentTransport={
 deliver:(message:{idempotencyKey:string;recipient:string;senderReference:string;pdf:Buffer;sha256:string},signal:AbortSignal)
  =>Promise<{outcome:'delivered'|'failed';reference:string}>;
};
export async function processVehicleDocumentDelivery(db:Database,s:Scope,id:string,transport:VehicleDocumentTransport) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const g=await grant(c,'finance.document-deliver');
  await lockAdvisoryRoots(c,[`vehicle-document-delivery:${s.organisationId}:${s.siteId}:${id}`]);
  const r=await c.query(`SELECT i.contact_id,i.sender_reference,i.artifact_id,a.pdf,a.sha256
   FROM vehicle_document_delivery_intents i JOIN vehicle_financial_artifacts a
    ON a.organisation_id=i.organisation_id AND a.site_id=i.site_id AND a.id=i.artifact_id
   WHERE i.organisation_id=$1 AND i.site_id=$2 AND i.id=$3`,args(s,id));
  if(!r.rowCount)throw new ApiError(404,'INTENT_NOT_FOUND','Delivery intent unavailable.');
  const prior=await c.query("SELECT 1 FROM vehicle_document_delivery_attempts WHERE organisation_id=$1 AND site_id=$2 AND intent_id=$3 AND outcome='delivered'",args(s,id));
  if(prior.rowCount)return {state:'delivered' as const};
  const row=r.rows[0],contactInfo=contact.parse(await approved(c,s,row.contact_id,'contact'));
  if(contactInfo.validUntil<new Date().toISOString().slice(0,10))throw new ApiError(409,'CONTACT_EXPIRED','The verified contact has expired.');
  let outcome:'delivered'|'failed'='failed',reference='transport-unavailable';
  try {
   const response=await transport.deliver({idempotencyKey:id,recipient:contactInfo.email,senderReference:row.sender_reference,
    pdf:row.pdf,sha256:row.sha256},AbortSignal.timeout(5000));
   if((response.outcome==='delivered'||response.outcome==='failed')&&/^[A-Za-z0-9._:-]{1,160}$/.test(response.reference)) {
    outcome=response.outcome;reference=response.reference;
   }
  } catch { /* Preserve a safe failure category without provider details. */ }
  await c.query(`INSERT INTO vehicle_document_delivery_attempts
   (id,organisation_id,site_id,intent_id,outcome,provider_reference,actor_id,grant_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
   [randomUUID(),s.organisationId,s.siteId,id,outcome,reference,s.actorId,g]);
  return {state:outcome};
 });
}
