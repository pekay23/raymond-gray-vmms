import { payrollLocks,verifyPostedPayrollStatements } from './vehicle-payroll-calculations.js';
import { lockAdvisoryRoots } from './commands.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';

const input=z.object({reason:z.string().trim().min(1).max(1000)}).strict();
const result=z.object({periodId:uuid,postedCount:z.number().int().positive(),grossMinor:z.string(),netMinor:z.string(),currency:z.string().regex(/^[A-Z]{3}$/).optional()});
// PostgreSQL bigint values arrive as decimal strings. Do not coerce null,
// booleans or floating-point numbers into amounts.
const minor=z.union([z.bigint(),z.string().regex(/^(0|[1-9][0-9]*)$/)])
  .transform(BigInt).refine(value=>value>=0n&&value<=9223372036854775807n);
const statement=z.object({id:uuid,employee_id:uuid,currency_code:z.string().regex(/^[A-Z]{3}$/),
  base_minor:minor,top_up_minor:minor,deductions_minor:minor,net_minor:minor,
  revision:z.number().int().positive(),calculation_id:uuid});

export function validatePayableStatement(raw:unknown) {
  const row=statement.parse(raw);
  if(row.revision!==1)throw new ApiError(409,'CORRECTION_REVIEW_REQUIRED','A corrected statement requires reconciliation before payable posting.');
  if(row.base_minor+row.top_up_minor>9223372036854775807n)
    throw new ApiError(409,'STATEMENT_AMOUNT_LIMIT','Gross pay exceeds the payable storage limit.');
  if(row.base_minor+row.top_up_minor<row.deductions_minor||row.net_minor!==row.base_minor+row.top_up_minor-row.deductions_minor)
    throw new ApiError(409,'STATEMENT_UNBALANCED','The employee statement does not balance.');
  return row;
}

export async function postVehiclePayrollPayables(pool:Database,scope:Scope,commandId:string,periodId:string,raw:z.input<typeof input>) {
  const id=uuid.parse(periodId),body=input.parse(raw);
  let grant:{id:string;grant_revision:number};
  return runStaffCommand(pool,{scope,commandId,operation:'payroll.payables-posted',targetAggregateId:id,payload:body,responseSchema:result,
    lockSerializationRoots:async client=>{
      await lockAdvisoryRoots(client,payrollLocks(scope));
      const row=await client.query('SELECT 1 FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,id]);
      if(!row.rowCount)throw new ApiError(404,'NOT_FOUND','Payroll period not found.');
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
      const found=await client.query('SELECT public.lock_vehicle_payable_post_grant() AS snapshot');
      if(!found.rows[0]?.snapshot)throw new ApiError(403,'PAYABLE_GRANT_REQUIRED','Current payable posting authority required.');
      grant=z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(found.rows[0].snapshot);
      const reader=await client.query("SELECT public.lock_vehicle_payroll_grant('payroll.period.read') AS snapshot");
      if(!reader.rows[0]?.snapshot)throw new ApiError(403,'PAYROLL_READ_GRANT_REQUIRED','Current payroll period read authority required.');
    },
    apply:async client=>{
      const period=await client.query(`SELECT state,scheme,policy_revision_id,prepared_by,approved_by,locked_by,period_start,period_end
        FROM public.remuneration_periods WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,
        [scope.organisationId,scope.siteId,id]);
      const p=period.rows[0];
      if(!p||p.state!=='locked'||!p.policy_revision_id)throw new ApiError(409,'PERIOD_NOT_LOCKED','An approved locked payroll period is required.');
      if([p.prepared_by,p.approved_by,p.locked_by].includes(scope.actorId))
        throw new ApiError(403,'PAYROLL_SELF_APPROVAL','A separate authorised person must post the payable.');
      const policy=await client.query(`SELECT 1 FROM public.vehicle_payroll_policy_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scheme=$4
          AND effective_from<=$5::date AND (effective_until IS NULL OR effective_until>=$6::date)
        LIMIT 1`,[scope.organisationId,scope.siteId,p.policy_revision_id,p.scheme,p.period_start,p.period_end]);
      if(!policy.rowCount)throw new ApiError(409,'POLICY_NOT_EFFECTIVE','The approved policy does not cover this period.');
      const rows=await client.query(`SELECT DISTINCT ON (employee_id) id,employee_id,currency_code,base_minor,top_up_minor,deductions_minor,net_minor,revision,calculation_id
        FROM public.remuneration_statement_revisions WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3
        ORDER BY employee_id,revision DESC`,[scope.organisationId,scope.siteId,id]);
      if(!rows.rowCount)throw new ApiError(409,'STATEMENTS_REQUIRED','Approved statements are required.');
      await verifyPostedPayrollStatements(client,scope,id,rows.rows);
      const statements=rows.rows.map(validatePayableStatement);
      const all=await client.query(`SELECT employee_id FROM public.vehicle_payroll_roster_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3`,[scope.organisationId,scope.siteId,id]);
      const eligible=new Set(all.rows.map(row=>uuid.parse(row.employee_id)));
      if(statements.length!==eligible.size||statements.some(row=>!eligible.has(row.employee_id)))
        throw new ApiError(409,'ROSTER_MISMATCH','Statements must match the approved roster.');
      if(new Set(statements.map(row=>row.currency_code)).size!==1)
        throw new ApiError(409,'STATEMENT_CURRENCY_MISMATCH','Payroll statements must use one policy currency.');
      const existing=await client.query('SELECT 1 FROM public.vehicle_payroll_payables WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3 LIMIT 1',
        [scope.organisationId,scope.siteId,id]);
      if(existing.rowCount)throw new ApiError(409,'PAYABLE_ALREADY_POSTED','Payables have already been posted for this period.');
      let gross=0n,net=0n;
      for(const row of statements){
        gross+=row.base_minor+row.top_up_minor;net+=row.net_minor;
        await client.query(`INSERT INTO public.vehicle_payroll_payables
          (id,organisation_id,site_id,period_id,employee_id,statement_id,currency_code,gross_minor,deductions_minor,net_minor,posted_by,post_grant_id,post_grant_revision,command_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [randomUUID(),scope.organisationId,scope.siteId,id,row.employee_id,row.id,row.currency_code,(row.base_minor+row.top_up_minor).toString(),
            row.deductions_minor.toString(),row.net_minor.toString(),scope.actorId,grant.id,grant.grant_revision,commandId]);
      }
      return {aggregateId:id,aggregateType:'remuneration-period',version:4,previous:{state:'locked',payables:0},
        next:{periodId:id,postedCount:statements.length,grossMinor:gross.toString(),netMinor:net.toString(),currency:statements[0]!.currency_code},reason:body.reason};
    },
    project:async(_client,mutation)=>result.parse(mutation.next),
  });
}
