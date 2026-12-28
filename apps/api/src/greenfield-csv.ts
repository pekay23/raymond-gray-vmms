import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { createServiceRequest,serviceRequestInputSchema } from './service-requests.js';
import { requestVehicleHr } from './vehicle-hr.js';
import { proposeVehicleRate } from './vehicle-service-rates.js';
import { proposeVehiclePayrollPolicy,vehiclePayrollPolicyContent } from './vehicle-payroll-policy.js';

export const csvKinds=['parties','vehicles','service-requests','vehicle-hr-profiles','service-rates','payroll-policies'] as const;
export const csvKind=z.enum(csvKinds);
export type CsvKind=z.infer<typeof csvKind>;
const headers:Record<CsvKind,string[]>={
 parties:['external_id','kind','name','phone','email','client_code'],
 vehicles:['external_id','vin','registration','make','model','variant','powertrain'],
 'service-requests':['external_id','request_kind','concern','contact_name','contact_phone','vehicle','client'],
 'vehicle-hr-profiles':['external_id','staff_id','employment_class','employment_start','employment_end','payroll_start','job_title','reason'],
 'service-rates':['external_id','service','currency','effective_from','effective_until','attendance_minor','included_minutes','hourly_minor','diagnostic_minor','approval_reference'],
 'payroll-policies':['external_id','scheme','currency','effective_from','effective_until','servicing_minor','repair_minor','mixed_rule','technician_base_minor','technician_cap_minor','manager_base_minor','manager_cap_minor','basis_reference','technician_max_total_minor','manager_max_total_minor'],
};
const short=z.string().trim().min(1).max(160), nullable=z.string().trim().max(160).nullable();
const money=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const date=z.iso.date(), timestamp=z.iso.datetime({offset:true});
const fields:Record<CsvKind,z.ZodType>={
 parties:z.object({kind:z.enum(['person','organisation']),name:short,phone:nullable,email:z.email().nullable(),client_code:z.string().regex(/^[A-Z0-9]{2,20}$/).nullable()}),
 vehicles:z.object({vin:z.string().regex(/^[A-HJ-NPR-Z0-9]{17}$/),registration:nullable,make:short,model:short,variant:nullable,powertrain:z.enum(['ICE','EV','HYB']).nullable()}),
 'service-requests':z.object({request_kind:z.enum(['repair-maintenance','routine-maintenance','psai','service-centre-pdi','ev-assessment']),concern:z.string().min(1).max(4000),contact_name:nullable,contact_phone:nullable,vehicle:nullable,client:nullable}),
 'vehicle-hr-profiles':z.object({staff_id:uuid,employment_class:z.enum(['permanent','casual','partner-affiliated','independent']),employment_start:date,employment_end:date.nullable(),payroll_start:date.nullable(),job_title:nullable,reason:short}),
 'service-rates':z.object({service:z.enum(['routine-service','repair-callout','roadside-callout']),currency:z.string().regex(/^[A-Z]{3}$/),effective_from:timestamp,effective_until:timestamp.nullable(),attendance_minor:money,included_minutes:z.string().regex(/^(0|[1-9][0-9]*)$/).transform(Number).pipe(z.number().int().min(0).max(1440)),hourly_minor:money,diagnostic_minor:money,approval_reference:short}),
 'payroll-policies':z.object({scheme:z.enum(['mobile-collective','workshop']),currency:z.string().regex(/^[A-Z]{3}$/),effective_from:date,effective_until:date.nullable(),servicing_minor:money,repair_minor:money,mixed_rule:z.enum(['excluded','servicing','repair']),technician_base_minor:money,technician_cap_minor:money,manager_base_minor:money.nullable(),manager_cap_minor:money.nullable(),basis_reference:short,technician_max_total_minor:money.nullable().optional(),manager_max_total_minor:money.nullable().optional()}),
};
function csvPayrollPolicyContent(v:Record<string,unknown>){
 return vehiclePayrollPolicyContent.parse({
  currency:v.currency,effectiveFrom:v.effective_from,effectiveUntil:v.effective_until,
  servicingContributionMinor:v.servicing_minor,repairContributionMinor:v.repair_minor,mixedWorkRule:v.mixed_rule,
  technicianBaseMinor:v.technician_base_minor,technicianTopUpCapMinor:v.technician_cap_minor,
  ...(v.technician_max_total_minor==null?{}:{technicianMaxTotalMinor:v.technician_max_total_minor}),
  managerBaseMinor:v.manager_base_minor,managerTopUpCapMinor:v.manager_cap_minor,
  ...(v.manager_max_total_minor==null?{}:{managerMaxTotalMinor:v.manager_max_total_minor}),
 });
}
export function csvHeader(kind:CsvKind){return headers[kind].join(',');}
/** RFC 4180 quoting, including embedded newlines and doubled quotes. */
export function parseCsv(raw:string):string[][] {
 const text=raw.replace(/^\uFEFF/,'');
 if(Buffer.byteLength(text,'utf8')>512_000)throw new ApiError(413,'CSV_TOO_LARGE','CSV must be at most 512 KB.');
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false;
 const push=()=>{row.push(cell);cell='';closed=false;};
 const finish=()=>{push();rows.push(row);row=[];if(rows.length>501)throw new ApiError(413,'CSV_TOO_MANY_ROWS','CSV may contain at most 500 data rows.');};
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=ch;continue;}
  if(ch===','){push();continue;}
  if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;finish();continue;}
  if(closed)throw new ApiError(400,'CSV_QUOTING','Unexpected text after a quoted field.');
  if(ch==='"'){if(cell)throw new ApiError(400,'CSV_QUOTING','Unexpected quote in a field.');quoted=true;}else cell+=ch;
 }
 if(quoted)throw new ApiError(400,'CSV_QUOTING','Unclosed quoted field.');
 if(cell||row.length||closed)finish();
 return rows;
}
export function previewCsv(kind:CsvKind,raw:string) {
 const rows=parseCsv(raw),expected=headers[kind],head=rows.shift()?.map(v=>v.trim());
 const matches=(fields:string[])=>Boolean(head&&head.length===fields.length&&new Set(head).size===head.length&&fields.every(h=>head.includes(h)));
 const oldPayrollHeader=kind==='payroll-policies'&&matches(expected.filter(h=>h!=='technician_max_total_minor'&&h!=='manager_max_total_minor'));
 if(!head||(!matches(expected)&&!oldPayrollHeader))
  throw new ApiError(400,'CSV_HEADER','Headers must match the selected template exactly.');
 const seen=new Set<string>();
 return rows.map((cells,index)=>{
  const line=index+2;let externalId='';
  try {
   if(cells.length!==head.length)throw new Error('Column count does not match the header.');
   const rawRow=Object.fromEntries(head.map((h,i)=>[h,cells[i]!.trim()]));
   externalId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/).parse(rawRow.external_id);
   if(seen.has(externalId))throw new Error('Duplicate external_id in this file.');
   seen.add(externalId);
   for(const [key,value] of Object.entries(rawRow)){
    if(key==='external_id')continue;
    if(/^[=\-@\t\r]/.test(value)||(/^\+/.test(value)&&!(key.includes('phone')&&/^\+\d[\d ()-]{2,48}$/.test(value))))
     throw new Error('Formula-like value in '+key+'.');
   }
   const values=Object.fromEntries(Object.entries(rawRow).filter(([k])=>k!=='external_id').map(([k,v])=>[k,v||null]));
   const parsed=fields[kind].safeParse(values);
   if(!parsed.success)return {line,externalId,valid:false,errors:parsed.error.issues.map(i=>String(i.path[0]??'row')+' is invalid.'),values:null};
   if(kind==='payroll-policies'){
    const p=parsed.data as Record<string,unknown>;
    // Older headers and blank optional maxima use the original implicit base + cap policy and keep their existing retry digest.
    for(const key of ['technician_max_total_minor','manager_max_total_minor'])if(p[key]==null)delete p[key];
    try { csvPayrollPolicyContent(p); }
    catch(error){ if(error instanceof z.ZodError)throw new Error(error.issues[0]?.message??'Invalid payroll policy.',{cause:error}); throw error; }
   }
   if(kind==='service-rates'&&values.effective_until&&Date.parse(String(values.effective_until))<=Date.parse(String(values.effective_from)))throw new Error('Invalid rate period.');
   return {line,externalId,valid:true,errors:[],values:parsed.data};
  }catch(e){return {line,externalId,valid:false,errors:[e instanceof Error&&!(e instanceof z.ZodError)?e.message:'Invalid external_id.'],values:null};}
 });
}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function commandUuid(s:Scope,kind:CsvKind,externalId:string){
 const b=createHash('sha256').update([s.organisationId,s.siteId,kind,externalId].join(':')).digest().subarray(0,16);
 b[6]=(b[6]!&15)|80;b[8]=(b[8]!&63)|128;
 const h=b.toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
async function authority(c:import('pg').PoolClient) {
 const r=await c.query('SELECT public.lock_greenfield_import_grant() AS allowed');
 if(!r.rows[0]?.allowed)throw new ApiError(403,'IMPORT_GRANT_REQUIRED','Current CSV import authority is required.');
}
export async function checkGreenfieldImport(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  const m=await c.query('SELECT public.lock_membership($1,$2) AS writable',[s.actorId,s.siteId]);
  if(m.rows[0]?.writable!==true)throw new ApiError(403,'READ_ONLY','Writable membership is required.');
  await authority(c);
 });
}
export async function applyCsvRow(db:Database,s:Scope,kind:CsvKind,raw:string,line:number,expectedDigest:string) {
 const row=previewCsv(kind,raw).find(r=>r.line===line);
 if(!row?.valid||!row.values)throw new ApiError(400,'CSV_ROW_INVALID','Select a valid row.');
 const fingerprint=digest({kind,externalId:row.externalId,values:row.values});
 if(fingerprint!==expectedDigest)throw new ApiError(409,'CSV_CHANGED','Refresh the CSV preview.');
 const key=commandUuid(s,kind,row.externalId);
 const prior=await scoped(db,s,async c=>{
  const m=await c.query('SELECT public.lock_membership($1,$2) AS writable',[s.actorId,s.siteId]);
  if(m.rows[0]?.writable!==true)throw new ApiError(403,'READ_ONLY','Writable membership is required.');
  await authority(c);
  await lockAdvisoryRoots(c,[`greenfield:${s.organisationId}:${s.siteId}:${kind}:${row.externalId}`]);
  const existing=await c.query('SELECT digest,result,operator_id FROM greenfield_import_entries WHERE organisation_id=$1 AND site_id=$2 AND kind=$3 AND external_id=$4',
   [s.organisationId,s.siteId,kind,row.externalId]);
  if(existing.rowCount){
   if(existing.rows[0].digest!==fingerprint)throw new ApiError(409,'CSV_ID_CONFLICT','This external ID has different content.');
   if(!existing.rows[0].result&&existing.rows[0].operator_id!==s.actorId)
    throw new ApiError(409,'CSV_PENDING_OPERATOR','An earlier import is pending. The original operator must retry it.');
   return existing.rows[0].result as {id:string;state:string}|null;
  }
  // A different operator's reservation is hidden by RLS and the unique key blocks a second claim.
  await c.query('INSERT INTO greenfield_import_entries(organisation_id,site_id,kind,external_id,digest,command_id,operator_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [s.organisationId,s.siteId,kind,row.externalId,fingerprint,key,s.actorId]);
  return null;
 });
 if(prior)return prior;
 const v=row.values as Record<string,unknown>;
 let result:{id:string;state:string};
 if(kind==='parties'||kind==='vehicles'){
  result=await runStaffCommand(db,{scope:s,commandId:key,operation:'greenfield.'+kind,targetAggregateId:key,
   payload:v,responseSchema:z.object({id:uuid,state:z.string()}),
   lockSerializationRoots:c=>lockAdvisoryRoots(c,[`greenfield-master:${s.organisationId}`]),
   authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');await authority(c);},
   apply:async c=>{
    if(kind==='parties'){
     const exists=await c.query('SELECT 1 FROM parties WHERE organisation_id=$1 AND client_code=$2 AND $2 IS NOT NULL',[s.organisationId,v.client_code]);
     if(exists.rowCount)throw new ApiError(409,'CLIENT_CODE_EXISTS','Client code already exists.');
     await c.query('INSERT INTO parties(id,organisation_id,party_kind,display_name,phone,email,client_code) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [key,s.organisationId,v.kind,v.name,v.phone,v.email,v.client_code]);
    }else{
     const exists=await c.query('SELECT 1 FROM vehicles WHERE organisation_id=$1 AND vin=$2',[s.organisationId,v.vin]);
     if(exists.rowCount)throw new ApiError(409,'VIN_EXISTS','VIN already exists.');
     await c.query('INSERT INTO vehicles(id,organisation_id,vin,registration,make,model,variant,powertrain) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [key,s.organisationId,v.vin,v.registration,v.make,v.model,v.variant,v.powertrain]);
    }
    await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'greenfield-master')",[key,s.organisationId,s.siteId]);
    return {aggregateId:key,aggregateType:'greenfield-master',version:1,previous:{},next:{id:key,state:'created'},reason:'CSV master record created'};
   },project:async()=>({id:key,state:'created'})});
 }else if(kind==='service-requests'){
  const r=await createServiceRequest(db,s,key,serviceRequestInputSchema.parse({requestKind:v.request_kind,sourceChannel:'greenfield-csv',
   concern:v.concern,reportedContactName:v.contact_name,reportedContactPhone:v.contact_phone,reportedVehicle:v.vehicle,reportedClient:v.client}));
  result={id:r.id,state:'created'};
 }else if(kind==='vehicle-hr-profiles'){
  const r=await requestVehicleHr(db,s,key,{kind:'profile',subjectId:v.staff_id,content:{employmentClass:v.employment_class,
   employmentStart:v.employment_start,employmentEnd:v.employment_end,payrollStart:v.payroll_start,displayJobTitle:v.job_title,expectedRevision:0},reason:v.reason});
  result={id:r.id,state:r.state};
 }else if(kind==='service-rates'){
  const r=await proposeVehicleRate(db,s,key,{service:v.service,currency:v.currency,effectiveFrom:v.effective_from,effectiveUntil:v.effective_until,
   attendanceMinor:v.attendance_minor,includedMinutes:v.included_minutes,hourlyMinor:v.hourly_minor,diagnosticMinor:v.diagnostic_minor,
   approvalSourceReference:v.approval_reference});
  result=r;
 }else{
  const r=await proposeVehiclePayrollPolicy(db,s,key,v.scheme as 'mobile-collective'|'workshop',
   csvPayrollPolicyContent(v),v.basis_reference as string);
  result={id:r.proposalId,state:r.state};
 }
 await scoped(db,s,async c=>{
  await authority(c);
  await c.query('UPDATE greenfield_import_entries SET result=$5,completed_at=clock_timestamp() WHERE organisation_id=$1 AND site_id=$2 AND kind=$3 AND external_id=$4 AND result IS NULL',
   [s.organisationId,s.siteId,kind,row.externalId,JSON.stringify(result)]);
 });
 return result;
}
export function csvPreviewWithDigests(kind:CsvKind,raw:string) {
 return previewCsv(kind,raw).map(r=>({line:r.line,externalId:r.externalId,valid:r.valid,errors:r.errors,
  digest:r.valid?digest({kind,externalId:r.externalId,values:r.values}):null}));
}
