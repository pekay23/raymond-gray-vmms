import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';

const text=(max:number)=>z.string().trim().min(1).max(max);
const claim=z.object({make:text(120),model:text(120),variantReference:text(160).nullable(),sourceReference:text(500)}).strict();
export const catalogueInput=z.object({
 expectedRevision:z.number().int().min(0).max(2147483646),
 manufacturerPartNumber:text(120),description:z.string().trim().min(2).max(500),
 variantClaims:z.array(claim).max(30),sourceReference:text(500),reason:z.string().trim().min(5).max(1500),
}).strict();
const instant=z.union([z.date(),z.iso.datetime({offset:true})]).transform(v=>v instanceof Date?v.toISOString():v);
export const catalogueView=z.object({
 proposalId:uuid,revision:z.number().int().positive(),manufacturerPartNumber:z.string(),description:z.string(),
 variantClaims:z.array(claim),sourceReference:z.string(),reason:z.string(),proposedBy:z.string(),recordedAt:instant,
 state:z.literal('unreviewed-proposal'),availableQuantity:z.literal('0'),isLatest:z.boolean(),
});
const cataloguePage=z.object({items:z.array(catalogueView),page:z.number().int().positive(),totalPages:z.number().int().nonnegative(),
 canPrepare:z.boolean()});
async function grant(c:PoolClient,cap:string,required=true) {
 const r=await c.query('SELECT public.lock_parts_catalogue_grant($1) AS g',[cap]);
 const g=r.rows[0]?.g as {id:string;grant_revision:number}|null;
 if(!g&&required) throw new ApiError(403,'CATALOGUE_GRANT_REQUIRED','A current site catalogue grant is required.');
 return g;
}
const projection=`SELECT p.proposal_id AS "proposalId",p.revision,p.manufacturer_part_number AS "manufacturerPartNumber",
 p.description,p.variant_claims AS "variantClaims",p.source_reference AS "sourceReference",p.reason,
 u.display_name AS "proposedBy",p.recorded_at AS "recordedAt",'unreviewed-proposal' AS state,'0' AS "availableQuantity",
 NOT EXISTS(SELECT 1 FROM public.parts_catalogue_proposal_revisions newer WHERE newer.organisation_id=p.organisation_id
 AND newer.site_id=p.site_id AND newer.proposal_id=p.proposal_id AND newer.revision>p.revision) AS "isLatest"
 FROM public.parts_catalogue_proposal_revisions p JOIN public.staff_users u ON u.id=p.proposed_by
 WHERE p.organisation_id=$1 AND p.site_id=$2`;
export async function readCatalogue(db:Database,s:Scope,requestId:string,page:number) {
 return scoped(db,s,async c=>{
  const writable=await requireActiveReadMembership(c,s);
  await grant(c,'parts.catalogue-proposal.read');
  const canPrepare=writable&&Boolean(await grant(c,'parts.catalogue-proposal.prepare',false));
  const args=[s.organisationId,s.siteId];
  const count=await c.query('SELECT count(*)::int AS n FROM public.parts_catalogue_proposal_revisions WHERE organisation_id=$1 AND site_id=$2',args);
  const totalPages=Math.ceil(Number(count.rows[0].n)/25),current=Math.min(page,Math.max(totalPages,1));
  const rows=await c.query(projection+' ORDER BY p.recorded_at DESC,p.proposal_id,p.revision DESC OFFSET $3 LIMIT 25',[...args,(current-1)*25]);
  await recordSensitiveRead(c,s,'parts-catalogue-read-prepared',rows.rowCount??0,requestId);
  return cataloguePage.parse({items:rows.rows,page:current,totalPages,canPrepare});
 });
}
export async function saveCatalogue(db:Database,s:Scope,key:string,proposalId:string,raw:unknown) {
 const input=catalogueInput.parse(raw);
 let authority:{id:string;grant_revision:number}|null=null;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'parts.catalogue-proposed',targetAggregateId:proposalId,
  payload:input,responseSchema:catalogueView,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[`parts-catalogue:${s.organisationId}:${s.siteId}:${proposalId}`]),
  authorize:async(c,m)=>{
   if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');
   authority=await grant(c,'parts.catalogue-proposal.prepare');
  },
  apply:async c=>{
   const latest=await c.query('SELECT max(revision)::int AS revision FROM public.parts_catalogue_proposal_revisions WHERE organisation_id=$1 AND site_id=$2 AND proposal_id=$3',[s.organisationId,s.siteId,proposalId]);
   const revision=Number(latest.rows[0].revision??0);
   if(revision!==input.expectedRevision)throw new ApiError(409,'STALE_CATALOGUE','The proposal changed. Refresh before saving.');
   if(!revision)await c.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'parts-catalogue-proposal')",[proposalId,s.organisationId,s.siteId]);
   await c.query(`INSERT INTO public.parts_catalogue_proposal_revisions
    (organisation_id,site_id,proposal_id,revision,manufacturer_part_number,description,variant_claims,source_reference,reason,proposed_by,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [s.organisationId,s.siteId,proposalId,revision+1,input.manufacturerPartNumber,input.description,JSON.stringify(input.variantClaims),
     input.sourceReference,input.reason,s.actorId,authority!.id,authority!.grant_revision]);
   return {aggregateId:proposalId,aggregateType:'parts-catalogue-proposal',version:revision+1,
    previous:{revision},next:{revision:revision+1,state:'unreviewed-proposal',grantId:authority!.id,grantRevision:authority!.grant_revision},reason:input.reason};
  },
  project:async(c,m)=>{
   const r=await c.query(projection+' AND p.proposal_id=$3 AND p.revision=$4',[s.organisationId,s.siteId,proposalId,m.version]);
   return catalogueView.parse(r.rows[0]);
  },
 });
}
