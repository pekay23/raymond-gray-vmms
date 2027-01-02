import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {lockAdvisoryRoots,runStaffCommand} from './commands.js';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {ApiError} from './errors.js';

const text=z.string().trim().min(1).max(160).nullable();
const minor=z.string().regex(/^(0|[1-9][0-9]{0,17})$/).nullable();
const bps=z.number().int().min(0).max(10000).nullable();
export const commercialDraftContent=z.strictObject({
 momoPayId:text,momoMerchantNumber:z.string().trim().regex(/^\+?[0-9]{9,15}$/).nullable(),
 momoMerchantName:text,bankName:text,bankAccountName:text,
 bankAccountNumber:z.string().trim().regex(/^[0-9]{6,34}$/).nullable(),
 currency:z.string().regex(/^[A-Z]{3}$/),
 taxBps:bps,discountBps:bps,
 tariffs:z.array(z.strictObject({service:z.string().trim().min(1).max(100),baseMinor:minor,
   perKmMinor:minor,attendanceMinor:minor})).max(100)
});
const input=z.strictObject({expectedRevision:z.number().int().nonnegative(),reason:z.string().trim().min(1).max(500),content:commercialDraftContent});
const result=z.strictObject({id:uuid,revision:z.number().int().positive()});
async function grant(c:PoolClient) {
 const r=await c.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['finance.policy.approve']);
 if(!r.rows[0]?.snapshot)throw new ApiError(403,'FINANCE_GRANT_REQUIRED','A current Finance policy grant is required.');
 return r.rows[0].snapshot as Record<string,unknown>;
}
export async function readCommercialDraft(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  const m=await c.query('SELECT public.lock_membership($1,$2) AS allowed',[s.actorId,s.siteId]);
  if(m.rows[0]?.allowed==null)throw new ApiError(403,'SITE_FORBIDDEN','Active membership required.');
  await grant(c);
  const r=await c.query('SELECT id,revision,content,recorded_at AS "recordedAt" FROM finance_commercial_drafts WHERE organisation_id=$1 AND site_id=$2 ORDER BY revision DESC LIMIT 1',[s.organisationId,s.siteId]);
  return r.rows[0]??null;
 });
}
export async function saveCommercialDraft(db:Database,s:Scope,key:string,raw:unknown) {
 const body=input.parse(raw);
 let authority:Record<string,unknown>;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'finance.commercial-draft-saved',
  targetAggregateId:'finance-commercial-draft',payload:body,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,['finance-commercial:'+s.organisationId+':'+s.siteId]),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable site access required.');authority=await grant(c);},
  apply:async c=>{
   const latest=await c.query('SELECT revision FROM finance_commercial_drafts WHERE organisation_id=$1 AND site_id=$2 ORDER BY revision DESC LIMIT 1',[s.organisationId,s.siteId]);
   const revision=Number(latest.rows[0]?.revision??0);
   if(revision!==body.expectedRevision)throw new ApiError(409,'STALE_VERSION','Reload the latest Finance draft before saving.',revision);
   const id=randomUUID(),next=revision+1;
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'finance-commercial-draft')",[id,s.organisationId,s.siteId]);
   await c.query('INSERT INTO finance_commercial_drafts(id,organisation_id,site_id,revision,content,recorded_by,grant_snapshot,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [id,s.organisationId,s.siteId,next,JSON.stringify(body.content),s.actorId,JSON.stringify(authority),body.reason]);
   return {aggregateId:id,aggregateType:'finance-commercial-draft',version:1,previous:{revision},
    next:{id,revision:next},reason:body.reason};
  },project:async(_,m)=>result.parse(m.next)});
}
