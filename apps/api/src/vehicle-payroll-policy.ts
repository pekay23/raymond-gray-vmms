import { z } from 'zod';
import type { PoolClient } from 'pg';
import { runStaffCommand, lockAdvisoryRoots } from './commands.js';
import type { Database, Scope } from './db.js';
import { uuid } from './db.js';
import { ApiError } from './errors.js';

const amount = z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
export const vehiclePayrollPolicyContent = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  effectiveFrom: z.iso.date(),
  effectiveUntil: z.iso.date().nullable(),
  servicingContributionMinor: amount,
  repairContributionMinor: amount,
  mixedWorkRule: z.enum(['excluded','servicing','repair']),
  technicianBaseMinor: amount,
  technicianTopUpCapMinor: amount,
  technicianMaxTotalMinor: amount.optional(),
  managerBaseMinor: amount.nullable(),
  managerTopUpCapMinor: amount.nullable(),
  managerMaxTotalMinor: amount.nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.managerMaxTotalMinor!=null && (value.managerBaseMinor===null || value.managerTopUpCapMinor===null))
    context.addIssue({code:'custom',message:'Manager maximum total requires a manager base and top-up ceiling.'});
  if ((value.managerBaseMinor === null) !== (value.managerTopUpCapMinor === null))
    context.addIssue({code:'custom',message:'Manager base and ceiling must be supplied together.'});
  if (value.effectiveUntil !== null && value.effectiveUntil <= value.effectiveFrom)
    context.addIssue({code:'custom',message:'Effective end must follow effective start.'});
  if (value.technicianMaxTotalMinor!==undefined && (BigInt(value.technicianMaxTotalMinor)<BigInt(value.technicianBaseMinor) || BigInt(value.technicianMaxTotalMinor)>BigInt(value.technicianBaseMinor)+BigInt(value.technicianTopUpCapMinor)))
    context.addIssue({code:'custom',message:'Technician maximum total must include base and stay within the top-up ceiling.'});
  if (value.managerBaseMinor!==null && value.managerTopUpCapMinor!==null && value.managerMaxTotalMinor!=null && (BigInt(value.managerMaxTotalMinor)<BigInt(value.managerBaseMinor) || BigInt(value.managerMaxTotalMinor)>BigInt(value.managerBaseMinor)+BigInt(value.managerTopUpCapMinor)))
    context.addIssue({code:'custom',message:'Manager maximum total must include base and stay within the top-up ceiling.'});
});
export type VehiclePayrollPolicyContent = z.input<typeof vehiclePayrollPolicyContent>;
export type VehiclePayrollScheme = 'mobile-collective'|'workshop';
const schemeSchema = z.enum(['mobile-collective','workshop']);
const proposalResult = z.object({proposalId:uuid,revision:z.number().int().positive(),state:z.literal('draft')});
const approvalResult = z.object({policyId:uuid,proposalId:uuid,revision:z.number().int().positive(),state:z.literal('approved')});

async function requireGrant(client:PoolClient,_scope:Scope,capability:string) {
  const found=await client.query('SELECT public.lock_vehicle_payroll_grant($1) AS grant',[capability]);
  if(!found.rows[0]?.grant) throw new ApiError(403,'PAYROLL_GRANT_REQUIRED','Current payroll policy authority is required.');
}

/** Draft policy with explicit amounts. No amount becomes effective at this step. */
export async function proposeVehiclePayrollPolicy(
  pool:Database,scope:Scope,commandId:string,schemeRaw:VehiclePayrollScheme,
  contentRaw:VehiclePayrollPolicyContent,basisReference:string,
) {
  const scheme=schemeSchema.parse(schemeRaw);
  const content=vehiclePayrollPolicyContent.parse(contentRaw);
  const basis=z.string().trim().min(1).max(500).parse(basisReference);
  const proposalId=uuid.parse(commandId);
  let revision=0;
  return runStaffCommand(pool,{
    scope,commandId,operation:'payroll.policy-proposed',targetAggregateId:proposalId,
    payload:{scheme,content,basis},responseSchema:proposalResult,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`payroll-policy:${scope.organisationId}:${scope.siteId}:${scheme}`]),
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Write access is required.');
      await requireGrant(client,scope,'payroll.policy.prepare');
    },
    apply:async client=>{
      const latest=await client.query(
        `SELECT greatest(
          coalesce((SELECT max(revision) FROM public.vehicle_payroll_policy_proposals
            WHERE organisation_id=$1 AND site_id=$2 AND scheme=$3),0),
          coalesce((SELECT max(revision) FROM public.vehicle_payroll_policy_revisions
            WHERE organisation_id=$1 AND site_id=$2 AND scheme=$3),0)
        ) AS revision`,
        [scope.organisationId,scope.siteId,scheme],
      );
      revision=Number(latest.rows[0].revision)+1;
      await client.query(
        "INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'payroll-policy-proposal')",
        [proposalId,scope.organisationId,scope.siteId],
      );
      await client.query(
        `INSERT INTO public.vehicle_payroll_policy_proposals
          (id,organisation_id,site_id,scheme,revision,content,basis_reference,prepared_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [proposalId,scope.organisationId,scope.siteId,scheme,revision,JSON.stringify(content),basis,scope.actorId],
      );
      return {aggregateId:proposalId,aggregateType:'payroll-policy-proposal',version:1,
        previous:null,next:{scheme,revision,state:'draft'},reason:basis};
    },
    project:async()=>({proposalId,revision,state:'draft' as const}),
  });
}

/** A second authorised person approves one immutable proposal. */
export async function approveVehiclePayrollPolicy(
  pool:Database,scope:Scope,commandId:string,proposalIdRaw:string,reason:string,
) {
  const proposalId=uuid.parse(proposalIdRaw);
  const note=z.string().trim().min(1).max(500).parse(reason);
  const policyId=uuid.parse(commandId);
  let revision=0;
  return runStaffCommand(pool,{
    scope,commandId,operation:'payroll.policy-approved',targetAggregateId:proposalId,
    payload:{proposalId,reason:note},responseSchema:approvalResult,
    lockSerializationRoots:async client=>{
      const proposal=await client.query(
        'SELECT scheme FROM public.vehicle_payroll_policy_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,proposalId],
      );
      if(!proposal.rowCount) throw new ApiError(404,'NOT_FOUND','Policy proposal is unavailable.');
      await lockAdvisoryRoots(client,[`payroll-policy:${scope.organisationId}:${scope.siteId}:${proposal.rows[0].scheme}`,`payroll-policy-proposal:${proposalId}`]);
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Write access is required.');
      await requireGrant(client,scope,'payroll.policy.approve');
      await requireGrant(client,scope,'payroll.period.read');
    },
    apply:async client=>{
      const found=await client.query(
        `SELECT scheme,revision,content,prepared_by AS "preparedBy",basis_reference AS "basis"
           FROM public.vehicle_payroll_policy_proposals
          WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
        [scope.organisationId,scope.siteId,proposalId],
      );
      if(!found.rowCount) throw new ApiError(404,'NOT_FOUND','Policy proposal is unavailable.');
      const row=found.rows[0] as {scheme:VehiclePayrollScheme;revision:number;content:unknown;preparedBy:string;basis:string};
      if(row.preparedBy===scope.actorId) throw new ApiError(403,'SEPARATE_APPROVER_REQUIRED','A second authorised person must approve this policy.');
      const content=vehiclePayrollPolicyContent.parse(row.content);
      revision=row.revision;
      const latest=await client.query(
        `SELECT 1 FROM public.vehicle_payroll_policy_revisions
          WHERE organisation_id=$1 AND site_id=$2 AND scheme=$3
            AND revision>=$4 LIMIT 1`,
        [scope.organisationId,scope.siteId,row.scheme,revision],
      );
      if(latest.rowCount) throw new ApiError(409,'POLICY_SUPERSEDED','A newer policy is already approved.');
      await client.query(
        `INSERT INTO public.vehicle_payroll_policy_revisions
         (id,organisation_id,site_id,scheme,revision,currency_code,effective_from,effective_until,
          servicing_contribution_minor,repair_contribution_minor,mixed_work_rule,
          technician_base_minor,technician_top_up_cap_minor,technician_max_total_minor,manager_base_minor,manager_top_up_cap_minor,manager_max_total_minor,
          approved_by,approved_at,basis_reference,proposal_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,clock_timestamp(),$19,$20)`,
        [policyId,scope.organisationId,scope.siteId,row.scheme,revision,content.currency,
         content.effectiveFrom,content.effectiveUntil,content.servicingContributionMinor,
         content.repairContributionMinor,content.mixedWorkRule,content.technicianBaseMinor,
         content.technicianTopUpCapMinor,content.technicianMaxTotalMinor??(BigInt(content.technicianBaseMinor)+BigInt(content.technicianTopUpCapMinor)).toString(),content.managerBaseMinor,content.managerTopUpCapMinor,
         content.managerMaxTotalMinor??(content.managerBaseMinor===null||content.managerTopUpCapMinor===null?null:(BigInt(content.managerBaseMinor)+BigInt(content.managerTopUpCapMinor)).toString()),scope.actorId,row.basis,proposalId],
      );
      return {aggregateId:proposalId,aggregateType:'payroll-policy-proposal',version:2,
        previous:{state:'draft'},next:{state:'approved',policyId},reason:note};
    },
    project:async()=>({policyId,proposalId,revision,state:'approved' as const}),
  });
}
