import { payrollLocks,insertApprovedPayrollStatements } from './vehicle-payroll-calculations.js';
import { lockAdvisoryRoots } from './commands.js';
import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { validatePayableStatement } from './vehicle-payroll-payables.js';

const bodySchema=z.object({reason:z.string().trim().min(1).max(1000)}).strict();
const response=z.object({periodId:uuid,state:z.literal('approved'),statementCount:z.number().int().positive()});

/** Independent approval of a prepared payroll period. No employee payment occurs. */
export async function approveVehiclePayrollPeriod(pool:Database,scope:Scope,commandId:string,periodId:string,raw:z.input<typeof bodySchema>) {
  const id=uuid.parse(periodId),body=bodySchema.parse(raw);
  let grant:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId,operation:'payroll.period-approved',targetAggregateId:id,payload:body,responseSchema:response,
    lockSerializationRoots:async client=>{
      await lockAdvisoryRoots(client,payrollLocks(scope));
      const row=await client.query('SELECT 1 FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
        [scope.organisationId,scope.siteId,id]);
      if(!row.rowCount)throw new ApiError(404,'NOT_FOUND','Payroll period not found.');
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
      const found=await client.query('SELECT public.lock_vehicle_payroll_approve_grant() AS snapshot');
      if(!found.rows[0]?.snapshot)throw new ApiError(403,'PAYROLL_APPROVAL_GRANT_REQUIRED','Current payroll approval authority required.');
      grant=z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(found.rows[0].snapshot);
      const reader=await client.query("SELECT public.lock_vehicle_payroll_grant('payroll.period.read') AS snapshot");
      if(!reader.rows[0]?.snapshot)throw new ApiError(403,'PAYROLL_READ_GRANT_REQUIRED','Current payroll period read authority required.');
    },
    apply:async client=>{
      const period=await client.query(`SELECT state,scheme,policy_revision_id,prepared_by,period_start,period_end
        FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
        [scope.organisationId,scope.siteId,id]);
      const p=period.rows[0];
      if(!p||p.state!=='draft'||!p.policy_revision_id)throw new ApiError(409,'PERIOD_NOT_READY','A prepared draft payroll period is required.');
      if(p.prepared_by===scope.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A different person must approve payroll.');
      const policy=await client.query(`SELECT 1 FROM public.vehicle_payroll_policy_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scheme=$4
          AND effective_from<=$5::date AND (effective_until IS NULL OR effective_until>=$6::date)
        LIMIT 1`,[scope.organisationId,scope.siteId,p.policy_revision_id,p.scheme,p.period_start,p.period_end]);
      if(!policy.rowCount)throw new ApiError(409,'POLICY_NOT_EFFECTIVE','The policy does not cover this period.');
      const roster=await client.query('SELECT employee_id FROM public.vehicle_payroll_roster_revisions WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3',
        [scope.organisationId,scope.siteId,id]);
      const eligible=new Set(roster.rows.map(row=>uuid.parse(row.employee_id)));
      if(!eligible.size)throw new ApiError(409,'ROSTER_REQUIRED','An approved roster is required.');
      await insertApprovedPayrollStatements(client,scope,id,body.reason);
      const rows=await client.query(`SELECT DISTINCT ON (employee_id) id,employee_id,currency_code,base_minor,top_up_minor,deductions_minor,net_minor,revision,calculation_id
        FROM public.remuneration_statement_revisions WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3
        ORDER BY employee_id,revision DESC`,[scope.organisationId,scope.siteId,id]);
      const statements=rows.rows.map(validatePayableStatement);
      if(statements.length!==eligible.size||statements.some(row=>!eligible.has(row.employee_id)))
        throw new ApiError(409,'ROSTER_MISMATCH','Statements must match the approved roster.');
      await client.query(`UPDATE public.remuneration_periods SET state='approved',approved_by=$4,approved_at=clock_timestamp(),
        approval_grant_id=$5,approval_grant_revision=$6 WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
        [scope.organisationId,scope.siteId,id,scope.actorId,grant.id,grant.grant_revision]);
      return {aggregateId:id,aggregateType:'remuneration-period',version:2,
        previous:{state:'draft'},next:{periodId:id,state:'approved',statementCount:statements.length},reason:body.reason};
    },
    project:async(_client,m)=>response.parse(m.next),
  });
}
