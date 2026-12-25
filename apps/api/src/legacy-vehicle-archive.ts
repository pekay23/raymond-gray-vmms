import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';

const text=z.string().max(4000), short=z.string().max(500), instant=z.iso.datetime({offset:true});
export const legacySnapshotSchema=z.object({
 schemaVersion:z.literal(1),sourceSystem:z.literal('raymond-gray-platform'),sourceId:z.string().min(1).max(160),
 bookingReference:z.string().min(1).max(160),createdAt:instant,updatedAt:instant,
 customer:z.object({name:short,phone:short,email:short.nullable()}).strict(),
 vehicle:z.object({make:short,model:short,registration:short,odometer:short.nullable()}).strict(),
 request:z.object({serviceType:short,description:text,location:text,preferredDate:short.nullable(),bookingOption:short.nullable(),
  photoReferences:z.array(text).max(100),latitude:z.number().nullable(),longitude:z.number().nullable()}).strict(),
 legacy:z.object({status:short,technicianReference:short.nullable(),quotedAmount:short.nullable(),approvedAmount:short.nullable(),
  invoiceNumber:short.nullable(),paymentStatus:short.nullable(),notes:text.nullable(),
  reportedFacts:z.record(z.string(),z.unknown()).nullable().optional(),clientRequestId:short.nullable().optional(),
  transfer:z.object({state:short,vmmsRequestId:short.nullable(),deliveredAt:instant.nullable()}).strict().nullable().optional()}).strict()
}).strict();
const reviewSchema=z.object({expectedRevision:z.number().int().min(0),requestId:uuid.nullable(),reason:z.string().trim().min(1).max(500)}).strict();
const imported=z.object({id:uuid,state:z.literal('archived')});
const reviewed=z.object({id:uuid,state:z.enum(['linked','unmatched']),revision:z.number().int().positive()});
const root=(s:Scope)=>`legacy-vehicle:${s.organisationId}:${s.siteId}`;
const a=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
async function grant(c:PoolClient,cap:string) {
 const q=await c.query('SELECT public.lock_legacy_vehicle_grant($1) AS g',[cap]);
 if(!q.rows[0]?.g)throw new ApiError(403,'LEGACY_GRANT_REQUIRED','Current historical-record authority is required.');
}
const authorize=(cap:string)=>async(c:PoolClient,m:{canWrite:boolean})=>{
 if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access required.');
 await grant(c,cap);
};
export async function importLegacyVehicle(db:Database,s:Scope,key:string,raw:unknown) {
 const i=legacySnapshotSchema.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'legacy.vehicle-archived',targetAggregateId:id,payload:i,responseSchema:imported,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:authorize('legacy.vehicle.import'),
  apply:async c=>{
   const duplicate=await c.query('SELECT 1 FROM legacy_vehicle_snapshots WHERE organisation_id=$1 AND site_id=$2 AND (source_id=$3 OR booking_reference=$4)',
    [s.organisationId,s.siteId,i.sourceId,i.bookingReference]);
   if(duplicate.rowCount)throw new ApiError(409,'LEGACY_DUPLICATE','A historical identity already exists. Review the original record.');
   const digest=createHash('sha256').update(JSON.stringify(i)).digest('hex');
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'legacy-vehicle')",[id,s.organisationId,s.siteId]);
   await c.query('INSERT INTO legacy_vehicle_snapshots(id,organisation_id,site_id,source_id,booking_reference,digest,snapshot,imported_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id,s.organisationId,s.siteId,i.sourceId,i.bookingReference,digest,JSON.stringify(i),s.actorId,key]);
   return {aggregateId:id,aggregateType:'legacy-vehicle',version:1,previous:{},next:{state:'archived'},reason:'Historical vehicle record archived'};
  },project:async()=>({id,state:'archived' as const})});
}
export async function reviewLegacyVehicle(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=reviewSchema.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'legacy.vehicle-reviewed',targetAggregateId:id,payload:i,responseSchema:reviewed,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:authorize('legacy.vehicle.review'),
  apply:async c=>{
   const p=await c.query('SELECT imported_by FROM legacy_vehicle_snapshots WHERE organisation_id=$1 AND site_id=$2 AND id=$3',a(s,id));
   if(!p.rowCount)throw new ApiError(404,'LEGACY_NOT_FOUND','Historical record unavailable.');
   if(p.rows[0].imported_by===s.actorId)throw new ApiError(403,'INDEPENDENT_REVIEW_REQUIRED','An independent reviewer is required.');
   const r=await c.query('SELECT coalesce(max(revision),0)::int AS revision FROM legacy_vehicle_reviews WHERE organisation_id=$1 AND site_id=$2 AND snapshot_id=$3',a(s,id));
   const revision=Number(r.rows[0].revision)+1;
   if(i.expectedRevision!==revision-1)throw new ApiError(409,'REVIEW_CHANGED','Refresh the historical review.');
   if(i.requestId) {
    const target=await c.query('SELECT 1 FROM service_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',a(s,i.requestId));
    if(!target.rowCount)throw new ApiError(404,'REQUEST_NOT_FOUND','The service request is unavailable.');
   }
   await c.query('INSERT INTO legacy_vehicle_reviews(organisation_id,site_id,snapshot_id,revision,request_id,outcome,reason,reviewed_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [...a(s,id),revision,i.requestId,i.requestId?'linked':'unmatched',i.reason,s.actorId,key]);
   return {aggregateId:id,aggregateType:'legacy-vehicle',version:revision+1,previous:{},next:{state:i.requestId?'linked':'unmatched'},reason:'Historical vehicle reconciliation reviewed'};
  },project:async c=>{
   const r=await c.query('SELECT revision,outcome FROM legacy_vehicle_reviews WHERE organisation_id=$1 AND site_id=$2 AND snapshot_id=$3 ORDER BY revision DESC LIMIT 1',a(s,id));
   return {id,state:r.rows[0].outcome,revision:r.rows[0].revision};
  }});
}
export async function readLegacyVehicles(db:Database,s:Scope,id?:string,offset=0,reference="") {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'legacy.vehicle.read');
  const r=await c.query(`SELECT p.id,p.booking_reference AS "bookingReference",p.imported_at AS "importedAt",
   p.imported_by AS "importedBy",coalesce(v.revision,0) AS revision,coalesce(v.outcome,'unreviewed') AS state,
   v.request_id AS "requestId",${id?'p.snapshot,':''} p.source_id AS "sourceId"
   FROM legacy_vehicle_snapshots p LEFT JOIN LATERAL
   (SELECT revision,outcome,request_id FROM legacy_vehicle_reviews WHERE organisation_id=p.organisation_id AND site_id=p.site_id AND snapshot_id=p.id ORDER BY revision DESC LIMIT 1) v ON true
   WHERE p.organisation_id=$1 AND p.site_id=$2 ${id?'AND p.id=$3':'AND strpos(lower(p.booking_reference),lower($3::text))>0'} ORDER BY p.imported_at DESC,p.id LIMIT 100 OFFSET $4`,
   [s.organisationId,s.siteId,id??reference,offset]);
  if(id&&!r.rowCount)throw new ApiError(404,'LEGACY_NOT_FOUND','Historical record unavailable.');
  await recordSensitiveRead(c,s,id?'legacy-vehicle-detail-prepared':'legacy-vehicle-read-prepared',r.rowCount??0,randomUUID());
  const actions:string[]=[];
  for(const cap of ['legacy.vehicle.import','legacy.vehicle.review']) {
   const g=await c.query('SELECT public.lock_legacy_vehicle_grant($1) AS g',[cap]);if(g.rows[0]?.g)actions.push(cap);
  }
  return {items:r.rows,actions};
 });
}
