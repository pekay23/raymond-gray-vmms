import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid,scoped } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';
import { randomUUID } from 'node:crypto';

const money=z.string().regex(/^(0|[1-9][0-9]{0,17})$/),instant=z.iso.datetime({offset:true});
const rate=z.object({service:z.enum(['routine-service','repair-callout','roadside-callout']),currency:z.string().regex(/^[A-Z]{3}$/),
 effectiveFrom:instant,effectiveUntil:instant.nullable(),attendanceMinor:money,includedMinutes:z.number().int().min(0).max(1440),
 hourlyMinor:money,diagnosticMinor:money,approvalSourceReference:z.string().trim().min(1).max(500)}).strict();
const decision=z.object({approved:z.boolean(),publicVisible:z.boolean(),reason:z.string().trim().min(1).max(500)}).strict();
const result=z.object({id:uuid,state:z.enum(['proposed','approved','declined'])});
const args=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_vehicle_rate_grant($1) AS g',[cap]);
 if(!r.rows[0]?.g)throw new ApiError(403,'RATE_GRANT_REQUIRED','Current rate authority is required.');
 return r.rows[0].g as {id:string;grant_revision:number};
}
const lock=(c:PoolClient,s:Scope)=>lockAdvisoryRoots(c,[`vehicle-rates:${s.organisationId}:${s.siteId}`]);
const mutation=(id:string,state:string,reason:string,version=1)=>({aggregateId:id,aggregateType:'vehicle-rate-proposal',version,
 previous:{},next:{state},reason});
export async function proposeVehicleRate(db:Database,s:Scope,key:string,raw:unknown) {
 const i=rate.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.rate-proposed',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lock(c,s),authorize:async(c,m)=>{
  if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');await grant(c,'finance.rate-card.prepare');
 },apply:async c=>{
  if(i.effectiveUntil&&Date.parse(i.effectiveUntil)<=Date.parse(i.effectiveFrom))throw new ApiError(409,'INVALID_PERIOD','Invalid rate period.');
  await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-rate-proposal')",[id,s.organisationId,s.siteId]);
  await c.query('INSERT INTO vehicle_rate_proposals(id,organisation_id,site_id,payload,proposed_by,command_id) VALUES($1,$2,$3,$4,$5,$6)',
   [id,s.organisationId,s.siteId,JSON.stringify(i),s.actorId,key]);
  return mutation(id,'proposed','Rate proposed');
 },project:async()=>({id,state:'proposed' as const})});
}
export async function decideVehicleRate(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=decision.parse(raw);let g:{id:string;grant_revision:number};
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.rate-decided',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lock(c,s),authorize:async(c,m)=>{
  if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');g=await grant(c,'finance.rate-card.approve');
 },apply:async c=>{
  const p=await c.query('SELECT payload,proposed_by FROM vehicle_rate_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  if(!p.rowCount)throw new ApiError(404,'RATE_NOT_FOUND','Rate proposal unavailable.');
  if(p.rows[0].proposed_by===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','Independent rate approval is required.');
  if(i.publicVisible&&!i.approved)throw new ApiError(409,'APPROVAL_REQUIRED','Only approved rates can be published.');
  const prior=await c.query('SELECT 1 FROM vehicle_rate_decisions WHERE organisation_id=$1 AND site_id=$2 AND proposal_id=$3',args(s,id));
  if(prior.rowCount)throw new ApiError(409,'ALREADY_DECIDED','Rate already decided.');
  const r=rate.parse(p.rows[0].payload);
  if(i.approved) {
   const overlap=await c.query(`SELECT 1 FROM service_rate_card_versions WHERE organisation_id=$1 AND site_id=$2
    AND service_code=$3 AND currency_code=$4 AND state='approved' AND (effective_until IS NULL OR effective_until>$5::timestamptz)
    AND ($6::timestamptz IS NULL OR effective_from<$6::timestamptz)`,[s.organisationId,s.siteId,r.service,r.currency,r.effectiveFrom,r.effectiveUntil]);
   if(overlap.rowCount)throw new ApiError(409,'RATE_OVERLAP','An approved rate already covers this period.');
   const latest=await c.query('SELECT coalesce(max(revision_number),0)::int AS revision FROM service_rate_card_versions WHERE organisation_id=$1 AND site_id=$2 AND service_code=$3 AND currency_code=$4',
    [s.organisationId,s.siteId,r.service,r.currency]);
   await c.query(`INSERT INTO service_rate_card_versions(id,organisation_id,site_id,service_code,currency_code,revision_number,state,
    effective_from,effective_until,attendance_minor,included_minutes,additional_hour_minor,diagnostic_minor,
    approval_reference,approval_grant_id,approval_grant_revision,approved_by,approved_at)
    VALUES($1,$2,$3,$4,$5,$6,'approved',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp())`,
    [id,s.organisationId,s.siteId,r.service,r.currency,Number(latest.rows[0].revision)+1,r.effectiveFrom,r.effectiveUntil,
     r.attendanceMinor,r.includedMinutes,r.hourlyMinor,r.diagnosticMinor,r.approvalSourceReference,g!.id,g!.grant_revision,s.actorId]);
  }
  await c.query('INSERT INTO vehicle_rate_decisions(organisation_id,site_id,proposal_id,approved,public_visible,decided_by,grant_id,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [...args(s,id),i.approved,i.publicVisible,s.actorId,g!.id,key]);
  return mutation(id,i.approved?'approved':'declined',i.reason,2);
 },project:async()=>({id,state:i.approved?'approved' as const:'declined' as const})});
}
export async function readVehicleRates(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'finance.rate-card.read');
  const r=await c.query(`SELECT p.id,p.payload,d.approved,d.public_visible AS "publicVisible" FROM vehicle_rate_proposals p
   LEFT JOIN vehicle_rate_decisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
   WHERE p.organisation_id=$1 AND p.site_id=$2 LIMIT 100`,[s.organisationId,s.siteId]);
  const actions:string[]=[];
  for(const cap of ['finance.rate-card.prepare','finance.rate-card.approve']) {
   const g=await c.query('SELECT public.lock_vehicle_rate_grant($1) AS g',[cap]);if(g.rows[0]?.g)actions.push(cap);
  }
  await recordSensitiveRead(c,s,'vehicle-rate-read-prepared',r.rowCount??0,randomUUID());
  return {items:r.rows,actions};
 });
}
export async function readPublishedVehicleRates(db:Database,s:Scope,channel:'platform'|'vehicle-services'='platform') {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,channel==='platform'?'platform.pricing.read':'vehicle-services.pricing.read');
  const r=await c.query(`SELECT v.id AS "versionId",v.service_code AS service,v.currency_code AS currency,
    v.attendance_minor::text AS "attendanceMinor",v.included_minutes AS "includedMinutes",
    v.additional_hour_minor::text AS "hourlyMinor",v.diagnostic_minor::text AS "diagnosticMinor",
    v.effective_from AS "effectiveFrom",v.effective_until AS "effectiveUntil"
   FROM service_rate_card_versions v JOIN vehicle_rate_decisions d ON d.organisation_id=v.organisation_id
    AND d.site_id=v.site_id AND d.proposal_id=v.id
   WHERE v.organisation_id=$1 AND v.site_id=$2 AND v.state='approved' AND d.approved AND d.public_visible
    AND v.effective_from<=clock_timestamp() AND (v.effective_until IS NULL OR v.effective_until>clock_timestamp())
   ORDER BY v.service_code,v.currency_code`,[s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'vehicle-public-rate-read-prepared',r.rowCount??0,randomUUID());
  return {available:r.rowCount!==0,rates:r.rows};
 });
}
