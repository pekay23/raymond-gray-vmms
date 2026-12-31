import type { LocationProvider } from './catchment-location-provider.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';
import { catchmentPolicySchema,tariffSchema,locationSchema,journeyLegSchema,serviceKindSchema,
  classifyLocation,eligibility,calculateQuote,isCatchmentOperatingOpen } from './service-catchment-policy.js';

const reason=z.string().trim().min(1).max(1000);
const result=z.object({id:uuid,version:z.number().int().positive()});
const scopeArgs=(s:Scope)=>[s.organisationId,s.siteId];
const root=(s:Scope)=>`catchment:${s.organisationId}:${s.siteId}`;
type Grant={id:string;grant_revision:number};
async function authority(c:PoolClient,_s:Scope,cap:string):Promise<Grant>{
  const r=await c.query('SELECT public.lock_catchment_grant($1) AS snapshot',[cap]);
  if(!r.rows[0]?.snapshot) throw new ApiError(403,'CATCHMENT_GRANT_REQUIRED',`Current ${cap} authority is required.`);
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(r.rows[0].snapshot);
}
async function evidence(c:PoolClient,s:Scope,id:string){
  const r=await c.query("SELECT id FROM evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",[...scopeArgs(s),id]);
  if(!r.rowCount)throw new ApiError(409,'EVIDENCE_REQUIRED','Accepted evidence is required.');
}
function writable(m:{canWrite:boolean}){if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership is required.');}
export const proposal=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('zone'),payload:catchmentPolicySchema,supersedesId:uuid.nullable().optional(),reason}).strict(),
  z.object({kind:z.literal('tariff'),payload:tariffSchema,supersedesId:uuid.nullable().optional(),reason}).strict()
]);
// Drafts share the versioned proposal ledger but can never be approved or used for dispatch.
export const draftProposal=z.object({kind:z.enum(['zone','tariff']),editorState:z.record(z.string().max(80),z.json()),
  replaces:uuid.nullable(),reason}).strict().refine(v=>JSON.stringify(v.editorState).length<=32000,'Draft is too large.');
export async function saveCatchmentDraft(db:Database,s:Scope,key:string,raw:unknown){
  const body=draftProposal.parse(raw);let grant:Grant;const id=randomUUID();
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.policy-drafted',targetAggregateId:'new',
    payload:body,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.policy.prepare');},
    apply:async c=>{
      if(body.replaces)await approvedPolicy(c,s,body.replaces,body.kind,new Date());
      await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-policy')",[id,...scopeArgs(s)]);
      const rev=await c.query('SELECT coalesce(max(revision),0)::int+1 AS n FROM service_catchment_proposals WHERE organisation_id=$1 AND site_id=$2 AND kind=$3',[...scopeArgs(s),body.kind]);
      const payload={draft:true,editorState:body.editorState,replaces:body.replaces};
      await c.query(`INSERT INTO service_catchment_proposals(id,organisation_id,site_id,kind,revision,payload,proposed_by,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,...scopeArgs(s),body.kind,rev.rows[0].n,JSON.stringify(payload),s.actorId,grant.id,grant.grant_revision]);
      return {aggregateId:id,aggregateType:'catchment-policy',version:1,previous:{},next:{id,version:1,...body,grant},reason:body.reason};
    },project:async()=>({id,version:1})});
}
export async function proposeCatchment(db:Database,s:Scope,key:string,raw:unknown){
  const body=proposal.parse(raw);let grant:Grant;const id=randomUUID();
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.policy-proposed',targetAggregateId:'new',
    payload:body,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.policy.prepare');},
    apply:async c=>{
      await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-policy')",[id,...scopeArgs(s)]);
      const rev=await c.query('SELECT coalesce(max(revision),0)::int+1 AS n FROM service_catchment_proposals WHERE organisation_id=$1 AND site_id=$2 AND kind=$3',[...scopeArgs(s),body.kind]);
      await c.query(`INSERT INTO service_catchment_proposals(id,organisation_id,site_id,kind,revision,payload,proposed_by,grant_id,grant_revision,supersedes_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,...scopeArgs(s),body.kind,rev.rows[0].n,JSON.stringify(body.payload),s.actorId,grant.id,grant.grant_revision,body.supersedesId??null]);
      return {aggregateId:id,aggregateType:'catchment-policy',version:1,previous:{},next:{id,version:1,...body,grant},reason:body.reason};
    },project:async()=>({id,version:1})});
}
export const decision=z.object({approved:z.boolean(),evidenceId:uuid,reason}).strict();
export async function decideCatchment(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const body=decision.parse(raw);let grant:Grant;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.policy-decided',targetAggregateId:id,payload:body,responseSchema:result,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.policy.approve');},
    apply:async c=>{
      const p=await c.query('SELECT kind,payload,proposed_by,supersedes_id FROM service_catchment_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      if(!p.rowCount)throw new ApiError(404,'NOT_FOUND','Policy proposal unavailable.');
      if(p.rows[0].proposed_by===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A different authorised approver is required.');
      const prior=await c.query('SELECT 1 FROM service_catchment_decisions WHERE organisation_id=$1 AND site_id=$2 AND proposal_id=$3',[...scopeArgs(s),id]);
      if(prior.rowCount)throw new ApiError(409,'ALREADY_DECIDED','Policy has already been decided.');
      await evidence(c,s,body.evidenceId);
      if(p.rows[0].payload.draft===true)throw new ApiError(409,'DRAFT_ONLY','Create a complete proposal before requesting approval.');
      if(body.approved){
        const pld=p.rows[0].kind==='zone'?catchmentPolicySchema.parse(p.rows[0].payload):tariffSchema.parse(p.rows[0].payload);
        if(p.rows[0].kind==='zone'&&!('operatingHours' in pld&&pld.operatingHours))
          throw new ApiError(409,'OPERATING_HOURS_REQUIRED','Specify operating hours before approving the catchment.');
        const others=await c.query(`SELECT p.id,p.payload,p.supersedes_id FROM service_catchment_proposals p JOIN service_catchment_decisions d
          ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
          WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.kind=$3 AND d.approved`,[...scopeArgs(s),p.rows[0].kind]);
        const predecessor=p.rows[0].supersedes_id;
        if(predecessor){
          const prior=others.rows.find(r=>r.id===predecessor);
          const o=prior?.payload;
          if(!o||others.rows.some(r=>r.supersedes_id===predecessor)||Date.parse(pld.effectiveFrom)<=Date.parse(o.effectiveFrom)||
            (o.effectiveUntil&&Date.parse(pld.effectiveFrom)>Date.parse(o.effectiveUntil))||
            (p.rows[0].kind==='tariff'&&(!('service' in pld)||o.service!==pld.service||o.vehicleClass!==pld.vehicleClass||
              o.equipmentClass!==pld.equipmentClass||o.payerAccountId!==pld.payerAccountId)))
            throw new ApiError(409,'INVALID_PREDECESSOR','Select the current policy in the same scope to supersede.');
        }
        for(const row of others.rows){
          if(row.id===predecessor)continue;
          // A successor ends its predecessor at the successor's effective start.
          const successor=others.rows.find(r=>r.supersedes_id===row.id);
          const o={...row.payload,effectiveUntil:successor?.payload.effectiveFrom??row.payload.effectiveUntil};
          const same=p.rows[0].kind==='zone'||(o.service===('service' in pld?pld.service:undefined)&&
            o.vehicleClass===('vehicleClass' in pld?pld.vehicleClass:undefined)&&o.equipmentClass===('equipmentClass' in pld?pld.equipmentClass:undefined)&&
            o.payerAccountId===('payerAccountId' in pld?pld.payerAccountId:undefined));
          if(same&&Date.parse(o.effectiveFrom)<(pld.effectiveUntil?Date.parse(pld.effectiveUntil):Infinity)&&
            Date.parse(pld.effectiveFrom)<(o.effectiveUntil?Date.parse(o.effectiveUntil):Infinity))
            throw new ApiError(409,'POLICY_OVERLAP','Approved policy periods must not overlap.');
        }
      }
      await c.query(`INSERT INTO service_catchment_decisions(organisation_id,site_id,proposal_id,approved,decided_by,grant_id,grant_revision,evidence_id,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...scopeArgs(s),id,body.approved,s.actorId,grant.id,grant.grant_revision,body.evidenceId,body.reason]);
      return {aggregateId:id,aggregateType:'catchment-policy',version:2,previous:{version:1},next:{id,version:2,...body,grant},reason:body.reason};
    },project:async()=>({id,version:2})});
}

async function approvedPolicy(c:PoolClient,s:Scope,id:string,kind:'zone'|'tariff',at:Date){
  const r=await c.query(`SELECT p.payload FROM service_catchment_proposals p JOIN service_catchment_decisions d
    ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.id=$3 AND p.kind=$4 AND d.approved`,[...scopeArgs(s),id,kind]);
  if(!r.rowCount)throw new ApiError(409,'APPROVED_POLICY_REQUIRED','An approved policy is required.');
  const p=r.rows[0].payload;
  const successor=await c.query(`SELECT p.payload FROM service_catchment_proposals p JOIN service_catchment_decisions d
    ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.supersedes_id=$3 AND d.approved`,[...scopeArgs(s),id]);
  if(successor.rowCount&&Date.parse(successor.rows[0].payload.effectiveFrom)<=at.getTime())
    throw new ApiError(409,'POLICY_SUPERSEDED','Select the current approved policy.');
  if(Date.parse(p.effectiveFrom)>at.getTime()||(p.effectiveUntil&&Date.parse(p.effectiveUntil)<=at.getTime()))
    throw new ApiError(409,'POLICY_INACTIVE','Policy is not currently effective.');
  return p as unknown;
}
// Staff attestations require a current review grant and accepted evidence. Public callers cannot supply these facts.
export const quoteInput=z.object({
  requestId:uuid,recoveryRequestId:uuid.nullable(),zoneId:uuid,tariffId:uuid,kind:serviceKindSchema,
  pickup:locationSchema,destination:locationSchema.nullable(),
  pickupRoadEstimateId:uuid.nullable(),destinationRoadEstimateId:uuid.nullable(),
  customerAccountId:uuid.nullable(),membershipId:uuid.nullable(),destinationAgreed:z.boolean(),payerKind:z.enum(['customer','insurer']),payerPartyId:uuid,
  vehicleClass:z.string().min(1),equipmentClass:z.string().min(1),legs:z.array(journeyLegSchema).max(3),
  holiday:z.boolean().nullable(),extras:z.array(z.string().min(1)).max(50),evidenceId:uuid,reason,
  expectedVersion:z.number().int().positive().nullable(),
}).strict();
export async function quoteCatchment(db:Database,s:Scope,key:string,raw:unknown,provider:LocationProvider){
  const b=quoteInput.parse(raw);let grant:Grant;let caseId='';let version=0;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.quote-issued',targetAggregateId:b.requestId,payload:b,responseSchema:result,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s),`catchment-request:${s.organisationId}:${s.siteId}:${b.requestId}`]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.quote.prepare');},
    apply:async c=>{
      await evidence(c,s,b.evidenceId);
      const request=await c.query(`SELECT r.work_order_id,w.vehicle_id,w.client_party_id FROM service_requests r JOIN work_orders w
        ON w.organisation_id=r.organisation_id AND w.site_id=r.site_id AND w.id=r.work_order_id
        WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3 FOR UPDATE OF r`,[...scopeArgs(s),b.requestId]);
      if(!request.rowCount)throw new ApiError(409,'LINKED_WORK_REQUIRED','Link the request to its work order first.');
      if(b.kind==='recovery'){
        if(!b.recoveryRequestId)throw new ApiError(409,'RECOVERY_REQUEST_REQUIRED','Link the existing incident recovery proposal.');
        const recovery=await c.query(`SELECT r.id FROM vehicle_recovery_requests r JOIN vehicle_incidents i
          ON i.organisation_id=r.organisation_id AND i.site_id=r.site_id AND i.id=r.incident_id
          WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3 AND r.status IN ('proposed','approved','dispatched')
          AND i.status='open' AND (i.source_request_id=$4 OR EXISTS(SELECT 1 FROM vehicle_incident_work_orders w
          WHERE w.organisation_id=i.organisation_id AND w.site_id=i.site_id AND w.incident_id=i.id AND w.work_order_id=$5)) FOR UPDATE OF r`,
          [...scopeArgs(s),b.recoveryRequestId,b.requestId,request.rows[0].work_order_id]);
        if(!recovery.rowCount)throw new ApiError(409,'RECOVERY_REQUEST_REQUIRED','The recovery proposal must match this incident and job.');
      }else if(b.recoveryRequestId)throw new ApiError(409,'RECOVERY_KIND_MISMATCH','Only recovery quotes can link a recovery proposal.');
      // A direct customer request must be reviewed against its latest signed revision.
      const v2=await c.query(`SELECT r.id,l.account_id,a.party_id,a.vehicle_id,d.revision,d.payload
        FROM catchment_v2_requests r JOIN catchment_v2_identity_links l
        ON l.organisation_id=r.organisation_id AND l.site_id=r.site_id AND l.id=r.identity_link_id
        JOIN catchment_customer_accounts a ON a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.id=l.account_id
        JOIN LATERAL (SELECT revision,payload FROM catchment_v2_deliveries d WHERE d.organisation_id=r.organisation_id
         AND d.site_id=r.site_id AND d.request_link_id=r.id AND d.action='submission' ORDER BY revision DESC LIMIT 1) d ON true
        WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3
        AND l.revoked_at IS NULL AND NOT EXISTS(SELECT 1 FROM catchment_account_revocations v
         WHERE v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.account_id=a.id)`,[...scopeArgs(s),b.requestId]);
      if(v2.rowCount){
        const v=v2.rows[0];
        const reviewed=await c.query('SELECT 1 FROM catchment_v2_revision_reviews WHERE organisation_id=$1 AND site_id=$2 AND request_link_id=$3 AND revision=$4',[...scopeArgs(s),v.id,v.revision]);
        if(!reviewed.rowCount||b.customerAccountId!==v.account_id||(b.payerKind==='customer'&&b.payerPartyId!==v.party_id)||
          request.rows[0].vehicle_id!==v.vehicle_id||b.kind!==v.payload.service)
          throw new ApiError(409,'CUSTOMER_REQUEST_REVIEW','Review the latest verified customer request and vehicle.');
      }else{
        const source=await c.query('SELECT 1 FROM catchment_v2_requests WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',[...scopeArgs(s),b.requestId]);
        if(source.rowCount)throw new ApiError(409,'ACCOUNT_REVOKED','Customer identity requires review.');
      }
      const payer=await c.query('SELECT id FROM parties WHERE organisation_id=$1 AND id=$2',[s.organisationId,b.payerPartyId]);
      if(!payer.rowCount)throw new ApiError(404,'PAYER_NOT_FOUND','Payer unavailable.');
      const referral=await c.query(`SELECT a.party_id,a.vehicle_id,w.vehicle_id AS order_vehicle,v.access_id AS revoked FROM catchment_insurer_referrals r
        JOIN catchment_insurer_access a ON a.organisation_id=r.organisation_id AND a.site_id=r.site_id AND a.id=r.access_id
        JOIN evidence_records e ON e.organisation_id=a.organisation_id AND e.site_id=a.site_id AND e.id=a.evidence_id AND e.scan_state='accepted'
        JOIN memberships m ON m.site_id=a.site_id AND m.user_id=a.actor_id AND m.active
        JOIN staff_users u ON u.id=a.actor_id AND u.active
        LEFT JOIN catchment_insurer_revocations v ON v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.access_id=a.id
        JOIN work_orders w ON w.organisation_id=r.organisation_id AND w.site_id=r.site_id AND w.id=$4
        WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3`,[...scopeArgs(s),b.requestId,request.rows[0].work_order_id]);
      if((b.payerKind==='insurer'&&(!referral.rowCount||referral.rows[0].revoked||referral.rows[0].party_id!==b.payerPartyId||referral.rows[0].vehicle_id!==referral.rows[0].order_vehicle)) ||
        (b.payerKind==='customer'&&(!!referral.rowCount||b.payerPartyId!==(v2.rows[0]?.party_id??request.rows[0].client_party_id))))
        throw new ApiError(409,'REFERRAL_MISMATCH','The payer and vehicle must match the insurer referral.');
      const now=new Date();
      const account=b.customerAccountId?await c.query(`SELECT id,accra_based FROM catchment_customer_accounts
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND vehicle_id=$4 AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=catchment_customer_accounts.organisation_id
        AND e.site_id=catchment_customer_accounts.site_id AND e.id=catchment_customer_accounts.evidence_id AND e.scan_state='accepted')
        AND NOT EXISTS (SELECT 1 FROM catchment_account_revocations r WHERE r.organisation_id=catchment_customer_accounts.organisation_id AND r.site_id=catchment_customer_accounts.site_id AND r.account_id=catchment_customer_accounts.id)`,[...scopeArgs(s),b.customerAccountId,request.rows[0].vehicle_id]):null;
      if(b.customerAccountId&&!account?.rowCount)throw new ApiError(409,'ACCOUNT_NOT_VERIFIED','Verify the customer account for this vehicle.');

      const zone=catchmentPolicySchema.parse(await approvedPolicy(c,s,b.zoneId,'zone',now));
      const tariff=tariffSchema.parse(await approvedPolicy(c,s,b.tariffId,'tariff',now));
      if(tariff.service!==b.kind||tariff.vehicleClass!==b.vehicleClass||tariff.equipmentClass!==b.equipmentClass||
        (tariff.payerAccountId&&tariff.payerAccountId!==b.payerPartyId))
        throw new ApiError(409,'TARIFF_MISMATCH','The tariff does not match this service and payer.');
      if(!tariff.payerAccountId){
        const candidates=await c.query(`SELECT p.payload FROM service_catchment_proposals p JOIN service_catchment_decisions d
          ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
          WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.kind='tariff' AND d.approved`,scopeArgs(s));
        if(candidates.rows.some(r=>{
          const t=tariffSchema.parse(r.payload);
          return t.payerAccountId===b.payerPartyId&&t.service===b.kind&&t.vehicleClass===b.vehicleClass&&
            t.equipmentClass===b.equipmentClass&&Date.parse(t.effectiveFrom)<=now.getTime()&&
            (!t.effectiveUntil||Date.parse(t.effectiveUntil)>now.getTime());
        }))throw new ApiError(409,'PAYER_TARIFF_REQUIRED','An effective payer-specific tariff takes precedence.');
      }

      const priorCase=await c.query('SELECT id FROM service_catchment_cases WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',[...scopeArgs(s),b.requestId]);
      if(b.payerKind==='insurer'&&b.membershipId)throw new ApiError(409,'MEMBERSHIP_PAYER_REVIEW','Insurer membership offsets require separate approved policy.');
      const benefit=await membershipBenefit(c,s,b.membershipId,b.customerAccountId,b.kind,now,tariff.baseMinor,priorCase.rows[0]?.id??null);

      const zoneDistance=async (location:typeof b.pickup|null,estimateId:string|null)=>{
        if(zone.method!=='road'||!location?.point||location.confidence!=='verified')return null;
        if(estimateId)return (await manualRoute(c,s,estimateId,zone.reference,location.point)).metres;
        return (await provider.route(zone.reference,location.point)).metres;
      };
      const pickupDistance=await zoneDistance(b.pickup,b.pickupRoadEstimateId);
      const destinationDistance=await zoneDistance(b.destination,b.destinationRoadEstimateId);
      const decision=eligibility({kind:b.kind,pickup:classifyLocation(zone,b.pickup,pickupDistance),
        destination:b.destination?classifyLocation(zone,b.destination,destinationDistance):'review',
        verifiedAccraAccount:account?.rows[0]?.accra_based===true,destinationAgreed:b.destinationAgreed});
      if(decision.classification==='manual-review'||decision.classification==='ineligible')
        throw new ApiError(409,'LOCATION_REVIEW_REQUIRED',decision.reason);
      // Every route must match the recorded endpoints where the endpoints are known.
      const same=(a:{lat:number;lng:number},p:{lat:number;lng:number})=>a.lat===p.lat&&a.lng===p.lng;
      for(const l of b.legs){
        if((l.kind==='base-pickup'&&!b.pickup.point)||(l.kind==='loaded'&&(!b.pickup.point||!b.destination?.point)))
          throw new ApiError(409,'ROUTE_ENDPOINT_REQUIRED','Route endpoints require review.');
        if((l.kind==='base-pickup'&&!same(l.to,b.pickup.point!))||
          (l.kind==='loaded'&&(!same(l.from,b.pickup.point!)||!same(l.to,b.destination!.point!)))||
          (l.kind==='return'&&(!b.destination?.point||!same(l.from,b.destination.point))))
          throw new ApiError(409,'ROUTE_ENDPOINT_MISMATCH','Route endpoints do not match the request.');
      }
      const measuredLegs=await Promise.all(b.legs.map(async leg=>{
        if(leg.source==='approved-manual'){
          const approved=await manualRoute(c,s,leg.evidence,leg.from,leg.to);
          return {...leg,metres:String(approved.metres)};
        }
        const measured=await provider.route(leg.from,leg.to);
        return {...leg,metres:String(measured.metres),evidence:measured.reference};
      }));
      const price=calculateQuote({tariff,legs:measuredLegs,inbound:decision.classification==='inbound-exception',at:now,
        holiday:b.holiday,benefitMinor:benefit.minor,benefitReference:benefit.reference,extras:b.extras});
      const existing=await c.query('SELECT id,version,state,payer_party_id,recovery_request_id FROM service_catchment_cases WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3 FOR UPDATE',[...scopeArgs(s),b.requestId]);
      if(existing.rowCount){
        const old=existing.rows[0];
        if(old.version!==b.expectedVersion||['completed','cancelled'].includes(old.state))
          throw new ApiError(409,'STALE_VERSION','Refresh the recovery case.');
        if(old.recovery_request_id!==b.recoveryRequestId)throw new ApiError(409,'RECOVERY_CHANGED','The linked recovery proposal cannot change.');
        if(old.payer_party_id!==b.payerPartyId)throw new ApiError(409,'PAYER_CHANGED','Payer changes require review.');
        caseId=old.id;version=old.version+1;
        await c.query("UPDATE service_catchment_cases SET version=$4,state='quoted' WHERE organisation_id=$1 AND site_id=$2 AND id=$3",[...scopeArgs(s),caseId,version]);
      }else{
        if(b.expectedVersion!==null)throw new ApiError(409,'STALE_VERSION','Case does not exist.');
        caseId=randomUUID();version=1;
        await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-case')",[caseId,...scopeArgs(s)]);
        await c.query(`INSERT INTO service_catchment_cases(id,organisation_id,site_id,request_id,work_order_id,payer_party_id,version,state,created_by,recovery_request_id)
          VALUES($1,$2,$3,$4,$5,$6,1,'quoted',$7,$8)`,[caseId,...scopeArgs(s),b.requestId,request.rows[0].work_order_id,b.payerPartyId,s.actorId,b.recoveryRequestId]);
      }
      const rev=await c.query('SELECT coalesce(max(revision),0)::int AS n FROM service_catchment_quotes WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3',[...scopeArgs(s),caseId]);
      const quoteId=randomUUID();
      await c.query(`INSERT INTO service_catchment_quotes(id,organisation_id,site_id,case_id,revision,zone_id,tariff_id,snapshot,actor_id,grant_id,grant_revision,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[quoteId,...scopeArgs(s),caseId,rev.rows[0].n+1,b.zoneId,b.tariffId,
          JSON.stringify({input:{...b,legs:measuredLegs},benefit,zone,tariff,decision,price,quotedAt:now.toISOString()}),s.actorId,grant.id,grant.grant_revision,b.reason]);
      if(v2.rowCount)await c.query(`INSERT INTO catchment_v2_quote_bindings(organisation_id,site_id,request_link_id,quote_id,revision)
        VALUES($1,$2,$3,$4,$5)`,[...scopeArgs(s),v2.rows[0].id,quoteId,v2.rows[0].revision]);
      return {aggregateId:caseId,aggregateType:'catchment-case',version,previous:{version:version-1},next:{id:caseId,version,quoteId,decision,price,grant},reason:b.reason};
    },project:async(_c,m)=>({id:m.aggregateId,version:m.version})});
}

async function lockCase(c:PoolClient,s:Scope,id:string){
  const r=await c.query('SELECT * FROM service_catchment_cases WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[...scopeArgs(s),id]);
  if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Recovery case unavailable.');
  return r.rows[0] as {version:number;state:string;work_order_id:string;payer_party_id:string;request_id:string;recovery_request_id:string|null};
}
async function latestQuote(c:PoolClient,s:Scope,id:string){
  const r=await c.query(`SELECT id,snapshot FROM service_catchment_quotes WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY revision DESC LIMIT 1`,[...scopeArgs(s),id]);
  if(!r.rowCount)throw new ApiError(409,'QUOTE_REQUIRED','A quotation is required.');
  const binding=await c.query(`SELECT d.revision,b.revision AS bound_revision,l.revoked_at,
   EXISTS(SELECT 1 FROM catchment_account_revocations v WHERE v.organisation_id=l.organisation_id AND v.site_id=l.site_id AND v.account_id=l.account_id) AS revoked
   FROM service_catchment_cases c JOIN catchment_v2_requests v ON v.organisation_id=c.organisation_id AND v.site_id=c.site_id AND v.request_id=c.request_id
   JOIN catchment_v2_identity_links l ON l.organisation_id=v.organisation_id AND l.site_id=v.site_id AND l.id=v.identity_link_id
   LEFT JOIN catchment_v2_quote_bindings b ON b.organisation_id=v.organisation_id AND b.site_id=v.site_id AND b.request_link_id=v.id AND b.quote_id=$3
   LEFT JOIN LATERAL (SELECT revision FROM catchment_v2_deliveries d WHERE d.organisation_id=v.organisation_id AND d.site_id=v.site_id
    AND d.request_link_id=v.id AND d.action='submission' ORDER BY revision DESC LIMIT 1) d ON true
   WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.id=$4`,[...scopeArgs(s),r.rows[0].id,id]);
  if(binding.rowCount&&(binding.rows[0].revoked_at||binding.rows[0].revoked||
   !binding.rows[0].bound_revision||binding.rows[0].bound_revision!==binding.rows[0].revision))
   throw new ApiError(409,'REVISION_REVIEW','Review and quote the latest customer revision.');
  const q=r.rows[0] as {id:string;snapshot:{price:{validUntil:string};input:{zoneId:string}}};
  if(Date.parse(q.snapshot.price.validUntil)<=Date.now())throw new ApiError(409,'QUOTE_EXPIRED','Prepare a new quotation.');
  return q;
}
export const transition=z.object({expectedVersion:z.number().int().positive(),quoteId:uuid,evidenceId:uuid,reason}).strict();
export async function approveCatchment(db:Database,s:Scope,key:string,id:string,raw:unknown,insurer=false){
  const b=transition.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.payer-approval-recorded',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{
      await lockAdvisoryRoots(c,[root(s)]);
      if(insurer){
        const access=await c.query(`SELECT 1 FROM service_catchment_cases c JOIN catchment_insurer_referrals r
          ON r.organisation_id=c.organisation_id AND r.site_id=c.site_id AND r.request_id=c.request_id
          JOIN catchment_insurer_access a ON a.organisation_id=r.organisation_id AND a.site_id=r.site_id AND a.id=r.access_id
          JOIN evidence_records e ON e.organisation_id=a.organisation_id AND e.site_id=a.site_id AND e.id=a.evidence_id AND e.scan_state='accepted'
          LEFT JOIN catchment_insurer_revocations v ON v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.access_id=a.id
          WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.id=$3 AND a.actor_id=$4 AND a.party_id=c.payer_party_id AND v.access_id IS NULL`,
          [...scopeArgs(s),id,s.actorId]);
        if(!access.rowCount)throw new ApiError(404,'NOT_FOUND','Referral unavailable.');
      }
      current=await lockCase(c,s,id);
    },
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,insurer?'catchment.insurer.approve':'catchment.payer.record');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||current.state!=='quoted')throw new ApiError(409,'STALE_VERSION','Refresh the quotation.');
      const q=await latestQuote(c,s,id);
      if(q.id!==b.quoteId)throw new ApiError(409,'QUOTE_CHANGED','Approve the latest quotation.');
      await evidence(c,s,b.evidenceId);
      const snap=q.snapshot as unknown as {input:z.infer<typeof quoteInput>;benefit:{minor:string};tariff:{baseMinor:string}};
      if((snap.input.payerKind==='insurer')!==insurer)throw new ApiError(403,'PAYER_AUTHORITY_REQUIRED','Use the matching payer approval route.');
      const benefit=await membershipBenefit(c,s,snap.input.membershipId,snap.input.customerAccountId,snap.input.kind,new Date(),snap.tariff.baseMinor,id);
      if(benefit.minor!==snap.benefit.minor)throw new ApiError(409,'BENEFIT_CHANGED','The remaining entitlement changed. Prepare a new quote.');
      await c.query(`INSERT INTO service_catchment_approvals(id,organisation_id,site_id,quote_id,payer_party_id,evidence_id,actor_id,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[randomUUID(),...scopeArgs(s),q.id,current.payer_party_id,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
      await c.query(`INSERT INTO catchment_benefit_uses
        (organisation_id,site_id,quote_id,case_id,membership_id) VALUES($1,$2,$3,$4,$5)`,[...scopeArgs(s),q.id,id,benefit.minor==='0'?null:snap.input.membershipId]);
      await c.query("UPDATE service_catchment_cases SET state='approved',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3",[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{state:current.state},next:{state:'approved',quoteId:q.id,grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}
export const safety=z.object({expectedVersion:z.number().int().positive(),quoteId:uuid,operatorId:uuid,qualificationId:uuid,
  equipmentReference:z.string().trim().min(1).max(500),evidenceId:uuid,reason}).strict();
async function lockOrderAndCheck(c:PoolClient,s:Scope,orderId:string){
  const order=await c.query('SELECT version,powertrain_class FROM work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[...scopeArgs(s),orderId]);
  if(!order.rowCount)throw new ApiError(404,'NOT_FOUND','Work order unavailable.');
  const holds=await c.query(`SELECT h.id FROM holds h LEFT JOIN work_order_hold_resolutions r
    ON r.organisation_id=h.organisation_id AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id
    JOIN work_orders hw ON hw.organisation_id=h.organisation_id AND hw.site_id=h.site_id AND hw.id=h.work_order_id
    JOIN work_orders target ON target.organisation_id=hw.organisation_id AND target.site_id=hw.site_id AND target.vehicle_id=hw.vehicle_id
    WHERE h.organisation_id=$1 AND h.site_id=$2 AND target.id=$3 AND h.severity='stop' AND r.id IS NULL`,[...scopeArgs(s),orderId]);
  if(holds.rowCount)throw new ApiError(409,'SAFETY_HOLD','Resolve the work-order stop hold through authorised technical review.');
  if(['EV','HYB'].includes(order.rows[0].powertrain_class))await authority(c,s,'ev.assessment.read');
  const ev=await c.query(`SELECT r.content FROM ev_assessment_cases a JOIN ev_assessment_revisions r
    ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.case_id=a.id
    JOIN work_orders w ON w.organisation_id=a.organisation_id AND w.site_id=a.site_id AND w.id=a.work_order_id
    JOIN work_orders target ON target.organisation_id=w.organisation_id AND target.site_id=w.site_id AND target.vehicle_id=w.vehicle_id
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND target.id=$3
    AND r.revision=(SELECT max(n.revision) FROM ev_assessment_revisions n WHERE n.organisation_id=a.organisation_id AND n.site_id=a.site_id AND n.case_id=a.id)
    ORDER BY (r.content->>'safetyHoldOpen') ASC NULLS FIRST LIMIT 1`,[...scopeArgs(s),orderId]);
  if(!order.rows[0].powertrain_class)throw new ApiError(409,'POWERTRAIN_REVIEW_REQUIRED','Confirm the vehicle powertrain before dispatch.');
  if(['EV','HYB'].includes(order.rows[0].powertrain_class)){
    const issued=await c.query(`SELECT r.content FROM ev_assessment_cases a JOIN ev_assessment_revisions r
      ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.case_id=a.id AND r.state='issued'
      JOIN work_orders w ON w.organisation_id=a.organisation_id AND w.site_id=a.site_id AND w.id=a.work_order_id
      JOIN work_orders target ON target.organisation_id=w.organisation_id AND target.site_id=w.site_id AND target.vehicle_id=w.vehicle_id
      WHERE a.organisation_id=$1 AND a.site_id=$2 AND target.id=$3 AND r.revision=(
        SELECT max(n.revision) FROM ev_assessment_revisions n WHERE n.organisation_id=a.organisation_id AND n.site_id=a.site_id AND n.case_id=a.id AND n.state='issued')`,
      [...scopeArgs(s),orderId]);
    if(!issued.rowCount||issued.rows.some(r=>r.content.safetyHoldOpen!==false))
      throw new ApiError(409,'EV_SAFETY_HOLD','An issued EV or hybrid assessment without an open hold is required.');
  }
  if(ev.rowCount&&ev.rows[0].content.safetyHoldOpen!==false)
    throw new ApiError(409,'EV_SAFETY_HOLD','The latest EV assessment requires authorised safety review.');

  return Number(order.rows[0].version);
}
async function qualified(c:PoolClient,s:Scope,operatorId:string,qualificationId:string,orderId:string){
  const r=await c.query(`SELECT q.id FROM staff_qualifications q JOIN memberships m ON m.user_id=q.staff_user_id AND m.site_id=q.site_id
    JOIN staff_users u ON u.id=q.staff_user_id JOIN work_orders w ON w.organisation_id=q.organisation_id AND w.site_id=q.site_id AND w.id=$5 WHERE q.organisation_id=$1 AND q.site_id=$2 AND q.id=$3 AND q.staff_user_id=$4
    AND q.state='accepted' AND q.valid_from<=clock_timestamp() AND (q.valid_until IS NULL OR q.valid_until>clock_timestamp())
    AND m.active AND u.active AND q.powertrain_classes @> ARRAY[w.powertrain_class]::text[] AND q.restrictions='[]'::jsonb AND NOT EXISTS(SELECT 1 FROM staff_qualifications n WHERE n.organisation_id=q.organisation_id
    AND n.site_id=q.site_id AND n.staff_user_id=q.staff_user_id AND n.qualification_code=q.qualification_code
    AND n.qualification_revision>q.qualification_revision)`,[...scopeArgs(s),qualificationId,operatorId,orderId]);
  if(!r.rowCount)throw new ApiError(409,'QUALIFICATION_REQUIRED','A current accepted operator qualification is required.');
}
export async function reviewCatchmentSafety(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=safety.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.safety-reviewed',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.safety.review');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||!['quoted','approved'].includes(current.state))throw new ApiError(409,'STALE_VERSION','Refresh the quoted or approved case.');
      const q=await latestQuote(c,s,id);
      if(q.id!==b.quoteId)throw new ApiError(409,'QUOTE_CHANGED','Review the latest quotation.');
      const orderVersion=await lockOrderAndCheck(c,s,current.work_order_id);
      await qualified(c,s,b.operatorId,b.qualificationId,current.work_order_id);await evidence(c,s,b.evidenceId);
      await c.query(`INSERT INTO service_catchment_safety_reviews(id,organisation_id,site_id,case_id,quote_id,work_order_version,
        operator_id,qualification_id,equipment_reference,evidence_id,reviewer_id,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[randomUUID(),...scopeArgs(s),id,q.id,orderVersion,b.operatorId,b.qualificationId,b.equipmentReference,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
      await c.query('UPDATE service_catchment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{version:current.version},next:{version:current.version+1,quoteId:q.id,grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}
export const dispatch=z.object({expectedVersion:z.number().int().positive(),reviewId:uuid,availabilityEvidenceId:uuid,reason}).strict();
export async function dispatchCatchment(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=dispatch.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.dispatched',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.dispatch');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||current.state!=='approved')throw new ApiError(409,'STALE_VERSION','Refresh the approved case.');
      const q=await latestQuote(c,s,id);
      const checkedAt=new Date();
      const zone=catchmentPolicySchema.parse(await approvedPolicy(c,s,q.snapshot.input.zoneId,'zone',checkedAt));
      if(!isCatchmentOperatingOpen(zone.operatingHours,checkedAt))throw new ApiError(409,'OUTSIDE_OPERATING_HOURS','Dispatch is outside approved operating hours. Escalate for review.');
      const review=await c.query(`SELECT * FROM service_catchment_safety_reviews WHERE organisation_id=$1 AND site_id=$2
        AND id=$3 AND case_id=$4 AND quote_id=$5`,[...scopeArgs(s),b.reviewId,id,q.id]);
      if(!review.rowCount)throw new ApiError(409,'SAFETY_REVIEW_REQUIRED','An applicable technical suitability review is required.');
      const r=review.rows[0];
      const version=await lockOrderAndCheck(c,s,current.work_order_id);
      if(version!==r.work_order_version)throw new ApiError(409,'SAFETY_REVIEW_STALE','Review the changed work order.');
      await qualified(c,s,r.operator_id,r.qualification_id,current.work_order_id);await evidence(c,s,r.evidence_id);
      await evidence(c,s,b.availabilityEvidenceId);
      const approval=await c.query('SELECT 1 FROM service_catchment_approvals WHERE organisation_id=$1 AND site_id=$2 AND quote_id=$3',[...scopeArgs(s),q.id]);
      if(!approval.rowCount)throw new ApiError(409,'PAYER_APPROVAL_REQUIRED','Payer approval is required.');
      await c.query(`INSERT INTO service_catchment_dispatches(id,organisation_id,site_id,case_id,review_id,actor_id,grant_id,grant_revision,availability_evidence_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[randomUUID(),...scopeArgs(s),id,b.reviewId,s.actorId,grant.id,grant.grant_revision,b.availabilityEvidenceId]);
      if(current.recovery_request_id){
        const linked=await c.query("UPDATE vehicle_recovery_requests SET status='dispatched',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND status IN ('proposed','approved','dispatched') RETURNING id",[...scopeArgs(s),current.recovery_request_id]);
        if(!linked.rowCount)throw new ApiError(409,'RECOVERY_CHANGED','The recovery proposal changed.');
      }
      await c.query("UPDATE service_catchment_cases SET state='dispatched',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3",[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{state:'approved'},next:{state:'dispatched',reviewId:b.reviewId,quoteId:q.id,operatingPolicyId:q.snapshot.input.zoneId,checkedAt:checkedAt.toISOString(),grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}
export const accessInput=z.object({actorId:uuid,partyId:uuid,vehicleId:uuid,evidenceId:uuid,reason}).strict();
export async function grantCatchmentInsurer(db:Database,s:Scope,key:string,raw:unknown){
  const b=accessInput.parse(raw);let grant:Grant;const id=randomUUID();
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.insurer-access-granted',targetAggregateId:'new',payload:b,responseSchema:result,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.insurer.manage');},
    apply:async c=>{
      await evidence(c,s,b.evidenceId);
      const member=await c.query(`SELECT 1 FROM memberships m JOIN staff_users u ON u.id=m.user_id
        JOIN sites t ON t.id=m.site_id WHERE m.user_id=$1 AND m.site_id=$2 AND t.organisation_id=$3 AND m.active AND u.active`,[b.actorId,s.siteId,s.organisationId]);
      if(!member.rowCount)throw new ApiError(403,'MEMBERSHIP_REQUIRED','The insurer identity needs active site membership.');
      const exists=await c.query('SELECT 1 FROM catchment_insurer_access WHERE organisation_id=$1 AND site_id=$2 AND actor_id=$3 AND party_id=$4 AND vehicle_id=$5',
        [...scopeArgs(s),b.actorId,b.partyId,b.vehicleId]);
      if(exists.rowCount)throw new ApiError(409,'ACCESS_EXISTS','An access record already exists. Review its revocation status.');
      await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-insurer-access')",[id,...scopeArgs(s)]);
      await c.query(`INSERT INTO catchment_insurer_access(id,organisation_id,site_id,actor_id,party_id,vehicle_id,evidence_id,granted_by,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[id,...scopeArgs(s),b.actorId,b.partyId,b.vehicleId,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
      return {aggregateId:id,aggregateType:'catchment-insurer-access',version:1,previous:{},next:{id,...b,grant},reason:b.reason};
    },project:async()=>({id,version:1})});
}
export async function revokeCatchmentInsurer(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=z.object({reason}).strict().parse(raw);let grant:Grant;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.insurer-access-revoked',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.insurer.manage');},
    apply:async c=>{
      const access=await c.query('SELECT 1 FROM catchment_insurer_access WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      if(!access.rowCount)throw new ApiError(404,'NOT_FOUND','Access record unavailable.');
      const prior=await c.query('SELECT 1 FROM catchment_insurer_revocations WHERE organisation_id=$1 AND site_id=$2 AND access_id=$3',[...scopeArgs(s),id]);
      if(prior.rowCount)throw new ApiError(409,'ACCESS_REVOKED','Access is already revoked.');
      await c.query('INSERT INTO catchment_insurer_revocations(organisation_id,site_id,access_id,revoked_by,grant_id,grant_revision,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [...scopeArgs(s),id,s.actorId,grant.id,grant.grant_revision,b.reason]);
      return {aggregateId:id,aggregateType:'catchment-insurer-access',version:2,previous:{},next:{revoked:true,grant},reason:b.reason};
    },project:async()=>({id,version:2})});
}
async function insurerAccess(c:PoolClient,s:Scope,id:string){
  const r=await c.query(`SELECT a.* FROM catchment_insurer_access a LEFT JOIN catchment_insurer_revocations r
    ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.access_id=a.id
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.id=$3 AND a.actor_id=$4 AND r.access_id IS NULL`,[...scopeArgs(s),id,s.actorId]);
  if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Insurer access unavailable.');
  return r.rows[0] as {party_id:string;vehicle_id:string};
}
export const referral=z.object({accessId:uuid,concern:z.string().trim().min(1).max(4000),kind:serviceKindSchema}).strict();
export async function submitCatchmentReferral(db:Database,s:Scope,key:string,raw:unknown){
  const b=referral.parse(raw);const id=randomUUID();
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.insurer-referred',targetAggregateId:'new',payload:b,responseSchema:result,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
    authorize:async(c,m)=>{writable(m);await authority(c,s,'catchment.insurer.submit');await insurerAccess(c,s,b.accessId);},
    apply:async c=>{
      await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'service-request')",[id,...scopeArgs(s)]);
      await c.query(`INSERT INTO service_requests(id,organisation_id,site_id,version,request_kind,source_channel,concern,created_by)
        VALUES($1,$2,$3,1,'repair-maintenance',$4,$5,$6)`,[id,...scopeArgs(s),'insurer:'+b.kind,b.concern,s.actorId]);
      await c.query('INSERT INTO catchment_insurer_referrals(organisation_id,site_id,request_id,access_id) VALUES($1,$2,$3,$4)',[...scopeArgs(s),id,b.accessId]);
      return {aggregateId:id,aggregateType:'service-request',version:1,previous:{},next:{id,...b},reason:'Insurer referral received.'};
    },project:async()=>({id,version:1})});
}
export async function readCatchment(db:Database,s:Scope,id:string,requestId:string,insurer:boolean){
  return scoped(db,s,async c=>{
    await requireActiveReadMembership(c,s);
    await authority(c,s,insurer?'catchment.insurer.read':'catchment.read');
    if(insurer){
      const allowed=await c.query(`SELECT 1 FROM catchment_insurer_referrals r JOIN catchment_insurer_access a
        ON a.organisation_id=r.organisation_id AND a.site_id=r.site_id AND a.id=r.access_id
        LEFT JOIN catchment_insurer_revocations v ON v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.access_id=a.id
        WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3 AND a.actor_id=$4 AND v.access_id IS NULL`,[...scopeArgs(s),id,s.actorId]);
      if(!allowed.rowCount)throw new ApiError(404,'NOT_FOUND','Referral unavailable.');
    }
    const r=await c.query(`SELECT r.id,r.status,c.id AS case_id,c.version,c.state FROM service_requests r
      LEFT JOIN service_catchment_cases c ON c.organisation_id=r.organisation_id AND c.site_id=r.site_id AND c.request_id=r.id
      WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3`,[...scopeArgs(s),id]);
    if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Request unavailable.');
    const q=await c.query(`SELECT q.id,q.revision,q.snapshot,q.created_at,a.id AS approval_id FROM service_catchment_quotes q
      LEFT JOIN service_catchment_approvals a ON a.organisation_id=q.organisation_id AND a.site_id=q.site_id AND a.quote_id=q.id
      WHERE q.organisation_id=$1 AND q.site_id=$2 AND q.case_id=$3 ORDER BY q.revision DESC LIMIT 100`,[...scopeArgs(s),r.rows[0].case_id]);
    const progress=await c.query('SELECT kind,created_at FROM catchment_progress WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY created_at DESC LIMIT 100',[...scopeArgs(s),r.rows[0].case_id]);
    const locationReviews=insurer?[]:(await c.query('SELECT snapshot,created_at FROM catchment_location_reviews WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3 ORDER BY created_at DESC LIMIT 100',[...scopeArgs(s),id])).rows;
    const reviews=insurer?[]:(await c.query('SELECT id,quote_id,operator_id,equipment_reference FROM service_catchment_safety_reviews WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY created_at DESC LIMIT 100',[...scopeArgs(s),r.rows[0].case_id])).rows;
    const actuals=insurer?[]:(await c.query('SELECT id,quote_id,snapshot FROM catchment_actuals WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY created_at DESC LIMIT 100',[...scopeArgs(s),r.rows[0].case_id])).rows;
    await recordSensitiveRead(c,s,'catchment-read-prepared',q.rowCount??0,requestId);
    return {request:r.rows[0],progress:progress.rows,locationReviews,reviews,actuals,quotes:q.rows.map(v=>({id:v.id,revision:v.revision,createdAt:v.created_at,approvalId:v.approval_id,
      ...(insurer?{price:v.snapshot.price,decision:v.snapshot.decision}:{snapshot:v.snapshot})}))};
  });
}
export const actualInput=z.object({expectedVersion:z.number().int().positive(),quoteId:uuid,
  legs:z.array(journeyLegSchema).max(3),evidenceId:uuid,reason}).strict();
export async function proposeCatchmentActual(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=actualInput.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;const actualId=randomUUID();
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.actuals-proposed',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.complete');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||current.state!=='dispatched')throw new ApiError(409,'STALE_VERSION','Refresh the dispatched case.');
      const q=await c.query(`SELECT q.id,q.snapshot FROM service_catchment_quotes q JOIN service_catchment_approvals a
        ON a.organisation_id=q.organisation_id AND a.site_id=q.site_id AND a.quote_id=q.id
        WHERE q.organisation_id=$1 AND q.site_id=$2 AND q.case_id=$3 ORDER BY q.revision DESC LIMIT 1`,[...scopeArgs(s),id]);
      if(!q.rowCount||q.rows[0].id!==b.quoteId)throw new ApiError(409,'QUOTE_CHANGED','The approved quotation is required.');
      const snap=q.rows[0].snapshot as {input:z.infer<typeof quoteInput>;tariff:unknown;decision:{classification:string};quotedAt:string;benefit:{minor:string;reference:string|null}};
      const original=snap.input.legs;
      for(const leg of b.legs){
        const old=original.find(l=>l.kind===leg.kind);
        if(!old||old.from.lat!==leg.from.lat||old.from.lng!==leg.from.lng||old.to.lat!==leg.to.lat||old.to.lng!==leg.to.lng)
          throw new ApiError(409,'ROUTE_CHANGED','A changed destination requires a supplementary quotation before dispatch.');
      }
      const price=calculateQuote({tariff:tariffSchema.parse(snap.tariff),legs:b.legs,inbound:snap.decision.classification==='inbound-exception',
        at:new Date(snap.quotedAt),holiday:snap.input.holiday,benefitMinor:snap.benefit.minor,
        benefitReference:snap.benefit.reference,extras:snap.input.extras});
      await evidence(c,s,b.evidenceId);
      await c.query(`INSERT INTO catchment_actuals(id,organisation_id,site_id,case_id,quote_id,snapshot,evidence_id,actor_id,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[actualId,...scopeArgs(s),id,b.quoteId,JSON.stringify({legs:b.legs,price,reason:b.reason}),b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
      await c.query('UPDATE service_catchment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{version:current.version},next:{actualId,price,grant},reason:b.reason};
    },project:async(_c,m)=>({id:actualId,version:m.version})});
}
export const actualDecision=z.object({expectedVersion:z.number().int().positive(),actualId:uuid,evidenceId:uuid,reason}).strict();
export async function approveCatchmentActual(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=actualDecision.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.actuals-approved',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.payer.record');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||current.state!=='dispatched')throw new ApiError(409,'STALE_VERSION','Refresh the dispatched case.');
      const a=await c.query('SELECT id,actor_id FROM catchment_actuals WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY created_at DESC,id DESC LIMIT 1',[...scopeArgs(s),id]);
      if(a.rows[0]?.id!==b.actualId)throw new ApiError(409,'ACTUALS_CHANGED','Approve the latest actuals.');
      if(a.rows[0].actor_id===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A separate payer approval recorder is required.');
      await evidence(c,s,b.evidenceId);
      await c.query('INSERT INTO catchment_actual_approvals(organisation_id,site_id,actual_id,evidence_id,actor_id,grant_id,grant_revision) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [...scopeArgs(s),b.actualId,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
      await c.query('UPDATE service_catchment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{version:current.version},next:{actualId:b.actualId,grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}
export async function completeCatchment(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=actualDecision.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.completed',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.complete');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||current.state!=='dispatched')throw new ApiError(409,'STALE_VERSION','Refresh the dispatched case.');
      const a=await c.query(`SELECT x.id,x.quote_id,y.actual_id FROM catchment_actuals x LEFT JOIN catchment_actual_approvals y
        ON y.organisation_id=x.organisation_id AND y.site_id=x.site_id AND y.actual_id=x.id
        WHERE x.organisation_id=$1 AND x.site_id=$2 AND x.case_id=$3 ORDER BY x.created_at DESC,x.id DESC LIMIT 1`,[...scopeArgs(s),id]);
      const latest=await c.query('SELECT id FROM service_catchment_quotes WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY revision DESC LIMIT 1',[...scopeArgs(s),id]);
      if(a.rows[0]?.quote_id!==latest.rows[0]?.id)throw new ApiError(409,'ACTUALS_CHANGED','Reconcile actuals against the latest approved quote.');
      if(a.rows[0]?.id!==b.actualId||!a.rows[0]?.actual_id)throw new ApiError(409,'ACTUALS_APPROVAL_REQUIRED','Approved latest actuals are required for billing handoff.');
      await evidence(c,s,b.evidenceId);
      if(current.recovery_request_id){
        const linked=await c.query("UPDATE vehicle_recovery_requests SET status='completed',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND status='dispatched' RETURNING id",[...scopeArgs(s),current.recovery_request_id]);
        if(!linked.rowCount)throw new ApiError(409,'RECOVERY_CHANGED','The dispatched recovery proposal changed.');
      }
      await c.query("UPDATE service_catchment_cases SET state='completed',version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3",[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{state:'dispatched'},next:{state:'completed',actualId:b.actualId,grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}

export async function lookupCatchmentLocation(db:Database,s:Scope,provider:LocationProvider,raw:unknown){
  const body=z.object({address:z.string().trim().min(1).max(500)}).strict().parse(raw);
  await scoped(db,s,async c=>{await requireActiveReadMembership(c,s);await authority(c,s,'catchment.quote.prepare');});
  return provider.geocode(body.address);
}
export const progressInput=z.object({expectedVersion:z.number().int().positive(),
  kind:z.enum(['arrival','recovered','destination','delay-escalation','customer-contact']),evidenceId:uuid,reason}).strict();
export async function recordCatchmentProgress(db:Database,s:Scope,key:string,id:string,raw:unknown){
  const b=progressInput.parse(raw);let grant:Grant;let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.progress-recorded',targetAggregateId:id,payload:b,responseSchema:result,
    lockSerializationRoots:async c=>{current=await lockCase(c,s,id);},
    authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.dispatch');},
    apply:async c=>{
      if(current.version!==b.expectedVersion||!(current.state==='dispatched'||(b.kind==='delay-escalation'||b.kind==='customer-contact')&&['quoted','approved'].includes(current.state)))throw new ApiError(409,'STALE_VERSION','Refresh the recovery case.');
      await evidence(c,s,b.evidenceId);
      const prior=await c.query('SELECT kind FROM catchment_progress WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3',[...scopeArgs(s),id]);
      const kinds=prior.rows.map(r=>r.kind);
      if((['arrival','recovered','destination'].includes(b.kind)&&kinds.includes(b.kind))||
        (b.kind==='recovered'&&!kinds.includes('arrival'))||(b.kind==='destination'&&!kinds.includes('recovered')))
        throw new ApiError(409,'PROGRESS_ORDER','Record arrival, recovery and destination in order.');
      await c.query(`INSERT INTO catchment_progress(id,organisation_id,site_id,case_id,kind,evidence_id,reason,actor_id,grant_id,grant_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),...scopeArgs(s),id,b.kind,b.evidenceId,b.reason,s.actorId,grant.id,grant.grant_revision]);
      await c.query('UPDATE service_catchment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
      return {aggregateId:id,aggregateType:'catchment-case',version:current.version+1,previous:{version:current.version},next:{kind:b.kind,grant},reason:b.reason};
    },project:async(_c,m)=>({id,version:m.version})});
}
export async function listCatchmentPolicies(db:Database,s:Scope,requestId:string){
  return scoped(db,s,async c=>{
    await requireActiveReadMembership(c,s);await authority(c,s,'catchment.read');
    const r=await c.query(`SELECT p.id,p.kind,p.revision,p.payload,p.proposed_by,d.approved,d.reason FROM service_catchment_proposals p
      LEFT JOIN service_catchment_decisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id AND d.proposal_id=p.id
      WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.created_at DESC LIMIT 100`,scopeArgs(s));
    await recordSensitiveRead(c,s,'catchment-read-prepared',r.rowCount??0,requestId);
    return {items:r.rows};
  });
}
async function membershipBenefit(c:PoolClient,s:Scope,id:string|null,accountId:string|null,kind:string,at:Date,baseMinor:string,caseId:string|null){
  if(!id)return {minor:'0',reference:null,remaining:null,status:'not-selected' as const,coveredServices:null,excludedServices:null};
  const m=await c.query(`SELECT m.* FROM catchment_memberships m LEFT JOIN catchment_membership_revocations r
    ON r.organisation_id=m.organisation_id AND r.site_id=m.site_id AND r.membership_id=m.id
    LEFT JOIN catchment_account_revocations a ON a.organisation_id=m.organisation_id AND a.site_id=m.site_id AND a.account_id=m.account_id
    WHERE m.organisation_id=$1 AND m.site_id=$2 AND m.id=$3 AND m.account_id=$4 AND r.membership_id IS NULL
    AND a.account_id IS NULL AND EXISTS(SELECT 1 FROM evidence_records e WHERE e.organisation_id=m.organisation_id
    AND e.site_id=m.site_id AND e.id=m.evidence_id AND e.scan_state='accepted') AND m.effective_from<=$5 AND m.effective_until>$5`,[...scopeArgs(s),id,accountId,at]);
  if(!m.rowCount)throw new ApiError(409,'MEMBERSHIP_UNAVAILABLE','Select a current verified membership.');
  const row=m.rows[0];
  const uses=await c.query(`SELECT count(*)::int AS n FROM (
    SELECT DISTINCT ON (case_id) case_id,membership_id FROM catchment_benefit_uses
    WHERE organisation_id=$1 AND site_id=$2 ORDER BY case_id,created_at DESC,quote_id DESC
  ) latest WHERE membership_id=$3 AND ($4::uuid IS NULL OR case_id<>$4)`,[...scopeArgs(s),id,caseId]);
  const remaining=Math.max(0,Number(row.allowed_uses)-Number(uses.rows[0].n));
  const applies=row.services.includes(kind)&&remaining>0;
  const minor=applies?(BigInt(row.benefit_minor)<BigInt(baseMinor)?String(row.benefit_minor):baseMinor):'0';
  const services=serviceKindSchema.options;
  const coveredServices=services.filter(k=>row.services.includes(k));
  const excludedServices=services.filter(k=>!row.services.includes(k));
  const status=!row.services.includes(kind)?'service-excluded':remaining===0?'exhausted':minor==='0'?'no-credit':'applied';
  return {minor,reference:minor==='0'?null:String(row.package_reference),remaining,status,coveredServices,excludedServices};
}
export const accountInput=z.object({partyId:uuid,vehicleId:uuid,registeredAddress:z.string().trim().min(1).max(500),
  accraBased:z.boolean(),evidenceId:uuid,reason}).strict();
export async function recordCatchmentAccount(db:Database,s:Scope,key:string,raw:unknown){
 const b=accountInput.parse(raw);const id=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.account-verified',targetAggregateId:'new',payload:b,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.membership.manage');},
  apply:async c=>{
   await evidence(c,s,b.evidenceId);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-account')",[id,...scopeArgs(s)]);
   await c.query(`INSERT INTO catchment_customer_accounts(id,organisation_id,site_id,party_id,vehicle_id,registered_address,accra_based,evidence_id,verified_by,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[id,...scopeArgs(s),b.partyId,b.vehicleId,b.registeredAddress,b.accraBased,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
   return {aggregateId:id,aggregateType:'catchment-account',version:1,previous:{},next:{id,...b,grant},reason:b.reason};
  },project:async()=>({id,version:1})});
}
export const membershipInput=z.object({accountId:uuid,packageReference:z.string().trim().min(1).max(500),services:z.array(serviceKindSchema).min(1).max(6),
  benefitMinor:z.string().regex(/^(0|[1-9][0-9]{0,14})$/),allowedUses:z.number().int().nonnegative().max(100000),
  effectiveFrom:z.iso.datetime({offset:true}),effectiveUntil:z.iso.datetime({offset:true}),evidenceId:uuid,reason}).strict();
export async function recordCatchmentMembership(db:Database,s:Scope,key:string,raw:unknown){
 const b=membershipInput.parse(raw);const id=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.membership-recorded',targetAggregateId:'new',payload:b,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.membership.manage');},
  apply:async c=>{
   if(Date.parse(b.effectiveUntil)<=Date.parse(b.effectiveFrom)||new Set(b.services).size!==b.services.length)
    throw new ApiError(409,'INVALID_MEMBERSHIP','Check the membership period and services.');
   await evidence(c,s,b.evidenceId);
   const account=await c.query(`SELECT 1 FROM catchment_customer_accounts a LEFT JOIN catchment_account_revocations r
    ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.account_id=a.id
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.id=$3 AND r.account_id IS NULL`,[...scopeArgs(s),b.accountId]);
   if(!account.rowCount)throw new ApiError(409,'ACCOUNT_NOT_VERIFIED','A verified account is required.');
   const overlap=await c.query(`SELECT 1 FROM catchment_memberships m LEFT JOIN catchment_membership_revocations r
    ON r.organisation_id=m.organisation_id AND r.site_id=m.site_id AND r.membership_id=m.id
    WHERE m.organisation_id=$1 AND m.site_id=$2 AND m.account_id=$3 AND m.package_reference=$4
    AND r.membership_id IS NULL AND m.effective_from<$6 AND m.effective_until>$5`,
    [...scopeArgs(s),b.accountId,b.packageReference,b.effectiveFrom,b.effectiveUntil]);
   if(overlap.rowCount)throw new ApiError(409,'MEMBERSHIP_OVERLAP','An overlapping package already exists.');
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-membership')",[id,...scopeArgs(s)]);
   await c.query(`INSERT INTO catchment_memberships(id,organisation_id,site_id,account_id,package_reference,services,benefit_minor,
    allowed_uses,effective_from,effective_until,evidence_id,actor_id,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [id,...scopeArgs(s),b.accountId,b.packageReference,b.services,b.benefitMinor,b.allowedUses,b.effectiveFrom,b.effectiveUntil,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
   return {aggregateId:id,aggregateType:'catchment-membership',version:1,previous:{},next:{id,...b,grant},reason:b.reason};
  },project:async()=>({id,version:1})});
}
export async function revokeCatchmentMembership(db:Database,s:Scope,key:string,id:string,raw:unknown,account:boolean){
 const b=z.object({reason}).strict().parse(raw);let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:account?'catchment.account-revoked':'catchment.membership-revoked',
  targetAggregateId:id,payload:b,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),
  authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.membership.manage');},
  apply:async c=>{
   const table=account?'catchment_customer_accounts':'catchment_memberships';
   const rev=account?'catchment_account_revocations':'catchment_membership_revocations';
   const column=account?'account_id':'membership_id';
   const found=await c.query(`SELECT 1 FROM ${table} WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[...scopeArgs(s),id]);
   if(!found.rowCount)throw new ApiError(404,'NOT_FOUND','Record unavailable.');
   const prior=await c.query(`SELECT 1 FROM ${rev} WHERE organisation_id=$1 AND site_id=$2 AND ${column}=$3`,[...scopeArgs(s),id]);
   if(prior.rowCount)throw new ApiError(409,'ALREADY_REVOKED','Record already revoked.');
   await c.query(`INSERT INTO ${rev}(organisation_id,site_id,${column},actor_id,grant_id,grant_revision,reason) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [...scopeArgs(s),id,s.actorId,grant.id,grant.grant_revision,b.reason]);
   return {aggregateId:id,aggregateType:account?'catchment-account':'catchment-membership',version:2,previous:{},next:{revoked:true,grant},reason:b.reason};
  },project:async()=>({id,version:2})});
}
export const locationReviewInput=z.object({requestId:uuid,zoneId:uuid.nullable(),pickup:locationSchema,destination:locationSchema.nullable(),evidenceId:uuid,reason}).strict();
export async function recordCatchmentLocationReview(db:Database,s:Scope,key:string,raw:unknown){
 const b=locationReviewInput.parse(raw);const id=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.location-review-recorded',targetAggregateId:'new',payload:b,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.quote.prepare');},
  apply:async c=>{
   const request=await c.query('SELECT 1 FROM service_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),b.requestId]);
   if(!request.rowCount)throw new ApiError(404,'NOT_FOUND','Request unavailable.');
   if(b.zoneId)await approvedPolicy(c,s,b.zoneId,'zone',new Date());
   await evidence(c,s,b.evidenceId);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-location-review')",[id,...scopeArgs(s)]);
   await c.query(`INSERT INTO catchment_location_reviews(id,organisation_id,site_id,request_id,snapshot,evidence_id,actor_id,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,...scopeArgs(s),b.requestId,JSON.stringify(b),b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
   return {aggregateId:id,aggregateType:'catchment-location-review',version:1,previous:{},next:{id,...b,grant},reason:b.reason};
  },project:async()=>({id,version:1})});
}
const coordinate=z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).strict();
export const manualRouteInput=z.object({from:coordinate,to:coordinate,metres:z.number().int().nonnegative().max(100000000),evidenceId:uuid,reason}).strict();
async function manualRoute(c:PoolClient,s:Scope,id:string,from:z.infer<typeof coordinate>,to:z.infer<typeof coordinate>){
 const r=await c.query('SELECT origin,destination,metres FROM catchment_manual_routes WHERE organisation_id=$1 AND site_id=$2 AND id::text=$3',[...scopeArgs(s),id]);
 const row=r.rows[0];
 if(!row||row.origin.lat!==from.lat||row.origin.lng!==from.lng||row.destination.lat!==to.lat||row.destination.lng!==to.lng)
  throw new ApiError(409,'MANUAL_ROUTE_REQUIRED','An approved manual road estimate for these endpoints is required.');
 return {metres:Number(row.metres)};
}
export async function approveCatchmentRoute(db:Database,s:Scope,key:string,raw:unknown){
 const b=manualRouteInput.parse(raw);const id=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.manual-route-approved',targetAggregateId:'new',payload:b,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s)]),authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.route.approve');},
  apply:async c=>{
   await evidence(c,s,b.evidenceId);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-manual-route')",[id,...scopeArgs(s)]);
   await c.query(`INSERT INTO catchment_manual_routes(id,organisation_id,site_id,origin,destination,metres,evidence_id,approved_by,grant_id,grant_revision,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[id,...scopeArgs(s),JSON.stringify(b.from),JSON.stringify(b.to),b.metres,b.evidenceId,s.actorId,grant.id,grant.grant_revision,b.reason]);
   return {aggregateId:id,aggregateType:'catchment-manual-route',version:1,previous:{},next:{id,...b,grant},reason:b.reason};
  },project:async()=>({id,version:1})});
}


export async function reviewCatchmentV2Revision(db:Database,s:Scope,key:string,requestId:string,raw:unknown){
 const b=z.object({revision:z.number().int().positive(),evidenceId:uuid,reason}).strict().parse(raw);
 const id=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.v2-revision-reviewed',targetAggregateId:requestId,
  payload:b,responseSchema:result,lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s),`catchment-request:${s.organisationId}:${s.siteId}:${requestId}`]),
  authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.quote.prepare');},
  apply:async c=>{
   await evidence(c,s,b.evidenceId);
   const r=await c.query(`SELECT r.id,d.revision FROM catchment_v2_requests r JOIN catchment_v2_identity_links l
    ON l.organisation_id=r.organisation_id AND l.site_id=r.site_id AND l.id=r.identity_link_id
    JOIN catchment_v2_deliveries d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_link_id=r.id
    WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3 AND l.revoked_at IS NULL AND d.action='submission'
    ORDER BY d.revision DESC LIMIT 1`,[...scopeArgs(s),requestId]);
   if(!r.rowCount||r.rows[0].revision!==b.revision)throw new ApiError(409,'REVISION_CONFLICT','Review the latest request revision.');
   const prior=await c.query('SELECT 1 FROM catchment_v2_revision_reviews WHERE organisation_id=$1 AND site_id=$2 AND request_link_id=$3 AND revision=$4',[...scopeArgs(s),r.rows[0].id,b.revision]);
   if(prior.rowCount)throw new ApiError(409,'ALREADY_REVIEWED','This revision has already been reviewed.');
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-v2-review')",[id,...scopeArgs(s)]);
   await c.query(`INSERT INTO catchment_v2_revision_reviews(id,organisation_id,site_id,request_link_id,revision,evidence_id,actor_id,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,...scopeArgs(s),r.rows[0].id,b.revision,b.evidenceId,s.actorId,grant.id,grant.grant_revision]);
   return {aggregateId:id,aggregateType:'catchment-v2-review',version:1,previous:{},next:{...b,requestId,grant},reason:b.reason};
  },project:async()=>({id,version:1})});
}


export async function readCatchmentV2Review(db:Database,s:Scope,requestId:string,readId:string){
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await authority(c,s,'catchment.read');
  const r=await c.query(`SELECT d.revision,d.payload,v.id AS review_id FROM catchment_v2_requests r
   JOIN catchment_v2_deliveries d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_link_id=r.id
   LEFT JOIN catchment_v2_revision_reviews v ON v.organisation_id=r.organisation_id AND v.site_id=r.site_id
    AND v.request_link_id=r.id AND v.revision=d.revision
   WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3 AND d.action='submission'
   ORDER BY d.revision DESC LIMIT 1`,[...scopeArgs(s),requestId]);
  if(!r.rowCount)throw new ApiError(404,'NOT_FOUND','Direct request unavailable.');
  const consent=await c.query(`SELECT d.payload->>'decision' AS decision,d.payload->>'quoteId' AS quote_id,
   d.payload->>'consentReference' AS reference,d.received_at FROM catchment_v2_requests r JOIN catchment_v2_deliveries d
   ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_link_id=r.id
   WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.request_id=$3 AND d.action='approval'
   ORDER BY d.received_at DESC LIMIT 20`,[...scopeArgs(s),requestId]);
  await recordSensitiveRead(c,s,'catchment-read-prepared',1,readId);
  return {revision:r.rows[0].revision,reviewed:!!r.rows[0].review_id,submission:r.rows[0].payload,consents:consent.rows};
 });
}

// Bind an existing, independently granted insurer access to a verified request.
// This does not create access or establish a payer agreement.
export const insurerPayerInput=z.object({accessId:uuid,reason}).strict();
export async function bindCatchmentInsurer(db:Database,s:Scope,key:string,id:string,raw:unknown){
 const b=insurerPayerInput.parse(raw);const bindingId=randomUUID();let grant:Grant;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'catchment.insurer-payer-bound',targetAggregateId:id,payload:b,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[root(s),`catchment-request:${s.organisationId}:${s.siteId}:${id}`]),
  authorize:async(c,m)=>{writable(m);grant=await authority(c,s,'catchment.insurer.manage');},
  apply:async c=>{
   const r=await c.query(`SELECT w.vehicle_id FROM service_requests r JOIN work_orders w
    ON w.organisation_id=r.organisation_id AND w.site_id=r.site_id AND w.id=r.work_order_id
    WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3 FOR UPDATE OF r`,[...scopeArgs(s),id]);
   const a=await c.query(`SELECT a.* FROM catchment_insurer_access a JOIN memberships m ON m.user_id=a.actor_id AND m.site_id=a.site_id
    JOIN staff_users u ON u.id=a.actor_id JOIN evidence_records e ON e.organisation_id=a.organisation_id AND e.site_id=a.site_id AND e.id=a.evidence_id
    LEFT JOIN catchment_insurer_revocations v ON v.organisation_id=a.organisation_id AND v.site_id=a.site_id AND v.access_id=a.id
    WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.id=$3 AND m.active AND u.active AND e.scan_state='accepted' AND v.access_id IS NULL`,
    [...scopeArgs(s),b.accessId]);
   if(!r.rowCount||!a.rowCount||r.rows[0].vehicle_id!==a.rows[0].vehicle_id)throw new ApiError(409,'REFERRAL_MISMATCH','Verify the insurer and vehicle.');
   const existing=await c.query('SELECT 1 FROM service_catchment_cases WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3 UNION ALL SELECT 1 FROM catchment_insurer_referrals WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',[...scopeArgs(s),id]);
   if(existing.rowCount)throw new ApiError(409,'PAYER_CHANGED','Payer binding requires review before quotation.');
   await c.query('INSERT INTO catchment_insurer_referrals(organisation_id,site_id,request_id,access_id) VALUES($1,$2,$3,$4)',[...scopeArgs(s),id,b.accessId]);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'catchment-insurer-payer')",[bindingId,...scopeArgs(s)]);
   return {aggregateId:bindingId,aggregateType:'catchment-insurer-payer',version:1,previous:{},next:{requestId:id,insurerAccessId:b.accessId,grant},reason:b.reason};
  },project:async()=>({id:bindingId,version:1})});
}
