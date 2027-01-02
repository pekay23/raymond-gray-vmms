import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { lockAdvisoryRoots, runStaffCommand } from './commands.js';
import { type Database, type Scope, uuid } from './db.js';
import { ApiError, notFound } from './errors.js';

const positive = z.string().regex(/^[1-9][0-9]{0,17}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const reason = z.string().trim().min(1).max(500);
const validity = { evidenceId: uuid, validUntil: z.iso.datetime({offset:true}) };
const existing = { accountId: uuid, expectedVersion: z.number().int().positive(), reason };
const role = z.discriminatedUnion('role', [
  z.strictObject({role:z.literal('company-administrator')}),
  z.strictObject({role:z.enum(['fleet-manager','driver','finance']),vehicleId:uuid}),
  z.strictObject({role:z.literal('approver'),vehicleId:uuid,limitMinor:positive,currency})
]);
const check = z.discriminatedUnion('action', [
  z.strictObject({action:z.literal('administer')}),
  z.strictObject({action:z.enum(['request','fleet-report','invoice']),vehicleId:uuid}),
  z.strictObject({action:z.literal('spend'),vehicleId:uuid,payerPartyId:uuid,currency,totalObligationMinor:positive})
]);
const command = z.discriminatedUnion('operation', [
  z.strictObject({operation:z.literal('verify'),partyId:uuid,...validity,reason}),
  z.strictObject({operation:z.literal('delegate'),...existing,...validity,principalId:uuid,assignment:role}),
  z.strictObject({operation:z.literal('revoke'),...existing,delegationId:uuid}),
  z.strictObject({operation:z.literal('suspend'),...existing}),
  z.strictObject({operation:z.literal('review'),...existing,principalId:uuid,check})
]);
const response = z.object({
  accountId:uuid,version:z.number().int().positive(),delegationId:uuid.optional(),
  assessment:z.enum(['eligible-for-review','outside-delegation']).optional()
});
type Account = { id:string; party_id:string; version:number; evidence_id:string; verified_by:string };
const staffGrant = z.object({id:uuid,revision:z.number().int().positive(),capability:z.string()});

async function accepted(c:PoolClient,s:Scope,evidenceId:string,targetId:string) {
  const ok=await c.query(`SELECT public.lock_accepted_owner_evidence(id,site_id) AS ok FROM evidence_records
    WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND purpose_kind='attachment' AND target_id=$4`,
    [s.organisationId,s.siteId,evidenceId,targetId]);
  if (!ok.rows[0]?.ok) throw new ApiError(422,'CORPORATE_EVIDENCE_REQUIRED','Provide a scanned, accepted attachment for the selected record.');
}

// Staff may assess the complete proposed obligation, never issue consent, credit,
// payment proof or dispatch authority. A later execution command must recheck
// the current delegation against server-derived totals inside its own transaction.
async function assess(c:PoolClient,s:Scope,account:Account,principal:string,input:z.infer<typeof check>) {
  const roles={
    administer:['company-administrator'],request:['driver','fleet-manager'],
    'fleet-report':['fleet-manager'],invoice:['finance'],spend:['approver']
  };
  if (input.action==='spend' && account.party_id!==input.payerPartyId) return null;
  const match=await c.query(`SELECT id,role_code,evidence_id FROM corporate_delegations
    WHERE organisation_id=$1 AND site_id=$2 AND account_id=$3 AND principal_id=$4
    AND vehicle_id IS NOT DISTINCT FROM $5 AND role_code=ANY($6::text[])
    AND revoked_at IS NULL AND valid_until>clock_timestamp()
    AND (role_code<>'approver' OR (currency=$7 AND limit_minor >= $8::numeric))
    ORDER BY id LIMIT 1 FOR SHARE`,
    [s.organisationId,s.siteId,account.id,principal,'vehicleId' in input?input.vehicleId:null,roles[input.action],
      input.action==='spend'?input.currency:null,input.action==='spend'?input.totalObligationMinor:null]);
  const row=match.rows[0];
  if(!row) return null;
  const active=await c.query('SELECT public.lock_independent_corporate_principal($1) AS ok',[principal]);
  if(!active.rows[0]?.ok) return null;
  await accepted(c,s,row.evidence_id,account.id);
  return {id:uuid.parse(row.id),role:row.role_code};
}

export async function corporateCommand(pool:Database,scope:Scope,key:string,raw:unknown) {
  const input=command.parse(raw);
  const prefix=[scope.organisationId,scope.siteId];
  const target=input.operation==='verify'?input.partyId:input.accountId;
  const capability=input.operation==='delegate' && input.assignment.role==='approver'?'corporate.spend.delegate'
    : input.operation==='suspend'?'corporate.revoke':'corporate.'+input.operation;
  let account:Account|undefined;
  let grant:z.infer<typeof staffGrant>;
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'corporate.'+input.operation,targetAggregateId:target,payload:input,responseSchema:response,
    lockSerializationRoots:async c=>{
      await lockAdvisoryRoots(c,[['corporate',...prefix,target].join(':')]);
      if(input.operation!=='verify') account=(await c.query<Account>(`SELECT id,party_id,verified_by,evidence_id,version
        FROM corporate_accounts WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE`,[...prefix,target])).rows[0];
    },
    authorize:async(c,m)=>{
      if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      const current=await c.query('SELECT public.lock_corporate_grant($1) AS grant',[capability]);
      if(!current.rows[0]?.grant) throw new ApiError(403,'CORPORATE_GRANT_REQUIRED','A current corporate access grant is required.');
      grant=staffGrant.parse(current.rows[0].grant);
    },
    apply:async c=>{
      const id=input.operation==='verify'?randomUUID():target;
      const args=[...prefix,id];
      const version=input.operation==='verify'?1:input.expectedVersion+1;
      const next:z.infer<typeof response>={accountId:id,version};
      let matched:{id:string;role:string}|null=null;
      if('validUntil' in input && !(await c.query('SELECT $1::timestamptz>clock_timestamp() AS ok',[input.validUntil])).rows[0]?.ok)
        throw new ApiError(422,'FUTURE_EXPIRY_REQUIRED','Choose a future expiry.');
      if(input.operation==='verify'){
        if(!(await c.query("SELECT 1 FROM parties WHERE organisation_id=$1 AND id=$2 AND party_kind='organisation'",[scope.organisationId,target])).rowCount)
          throw new ApiError(422,'ORGANISATION_REQUIRED','Choose an organisation party.');
        if((await c.query('SELECT 1 FROM corporate_accounts WHERE organisation_id=$1 AND site_id=$2 AND party_id=$3',[...prefix,target])).rowCount)
          throw new ApiError(409,'ACCOUNT_EXISTS','This party already has a corporate account.');
        await accepted(c,scope,input.evidenceId,target);
        await c.query("INSERT INTO aggregate_roots(organisation_id,site_id,id,aggregate_type) VALUES($1,$2,$3,'corporate-account')",args);
        await c.query(`INSERT INTO corporate_accounts(organisation_id,site_id,id,party_id,verified_by,evidence_id,valid_until)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,[...args,target,scope.actorId,input.evidenceId,input.validUntil]);
      }else{
        if(!account) notFound();
        if(account.version!==input.expectedVersion) throw new ApiError(409,'STALE_VERSION','Refresh the corporate account.',account.version);
        if(input.operation==='revoke'){
          const changed=await c.query(`UPDATE corporate_delegations SET revoked_at=clock_timestamp()
            WHERE organisation_id=$1 AND site_id=$2 AND account_id=$3 AND id=$4 AND revoked_at IS NULL`,[...args,input.delegationId]);
          if(!changed.rowCount) notFound();
          next.delegationId=input.delegationId;
        }else if(input.operation==='suspend'){
          const changed=await c.query(`UPDATE corporate_accounts SET suspended_at=clock_timestamp()
            WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND suspended_at IS NULL`,args);
          if(!changed.rowCount) throw new ApiError(409,'ACCOUNT_SUSPENDED','The account is already suspended.');
        }else{
          await accepted(c,scope,account.evidence_id,account.party_id);
          const valid=await c.query(`SELECT public.lock_independent_corporate_principal($4) AS ok FROM corporate_accounts
            WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND suspended_at IS NULL AND valid_until>clock_timestamp()
            AND ($5::timestamptz IS NULL OR valid_until>=$5)`,[...args,input.principalId,input.operation==='delegate'?input.validUntil:null]);
          if(!valid.rows[0]?.ok) throw new ApiError(403,'CORPORATE_SCOPE_REQUIRED','Check account validity and the independent, active principal.');
          if(input.operation==='delegate'){
            const a=input.assignment;
            if(a.role==='approver'&&scope.actorId===account.verified_by)
              throw new ApiError(403,'INDEPENDENT_DELEGATE_REQUIRED','A different authorised person must record spending authority.');
            await accepted(c,scope,input.evidenceId,id);
            const vehicle='vehicleId' in a?a.vehicleId:null;
            if(vehicle && !(await c.query('SELECT 1 FROM vehicles WHERE organisation_id=$1 AND id=$2',[scope.organisationId,vehicle])).rowCount) notFound();
            const existing=await c.query(`SELECT 1 FROM corporate_delegations WHERE organisation_id=$1 AND site_id=$2 AND account_id=$3
              AND principal_id=$4 AND role_code=$5 AND vehicle_id IS NOT DISTINCT FROM $6
              AND revoked_at IS NULL AND valid_until>clock_timestamp()`,[...args,input.principalId,a.role,vehicle]);
            if(existing.rowCount) throw new ApiError(409,'DELEGATION_EXISTS','Revoke the existing delegation before replacing it.');
            next.delegationId=randomUUID();
            await c.query(`INSERT INTO corporate_delegations(organisation_id,site_id,account_id,id,principal_id,role_code,vehicle_id,
              currency,limit_minor,evidence_id,delegated_by,valid_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
              [...args,next.delegationId,input.principalId,a.role,vehicle,a.role==='approver'?a.currency:null,
                a.role==='approver'?a.limitMinor:null,input.evidenceId,scope.actorId,input.validUntil]);
          }else{
            matched=await assess(c,scope,account,input.principalId,input.check);
            next.assessment=matched?'eligible-for-review':'outside-delegation';
          }
        }
        await c.query('UPDATE corporate_accounts SET version=$4 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...args,version]);
      }
      return {aggregateId:id,aggregateType:'corporate-account',version,previous:{version:version-1},
        next:{...next,grant,decision:input,matched},reason:input.reason};
    },
    project:async(_c,m)=>response.parse(m.next)
  });
}
