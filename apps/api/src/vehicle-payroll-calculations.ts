import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { evaluateContribution } from './remuneration-eligibility.js';
import { simulateContributionAllocation } from './remuneration-simulation.js';

const reason=z.string().trim().min(1).max(500),amount=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const proposal=z.object({periodId:uuid,workOrderId:uuid,classification:z.enum(['servicing','repair','mixed','excluded']),
 ownership:z.enum(['rg','partner']),basis:reason,expectedRevision:z.number().int().min(0)}).strict();
const calculation=z.object({deductions:z.array(z.object({employeeId:uuid,minor:amount,basis:reason}).strict()).min(1).max(100),reason}).strict();
const result=z.object({id:uuid,state:z.string(),revision:z.number().int().optional()});
const scopeArgs=(s:Scope)=>[s.organisationId,s.siteId];
export const payrollLocks=(s:Scope)=>[`vehicle-refund-period:${s.organisationId}:${s.siteId}`,`vehicle-payroll-calculation:${s.organisationId}:${s.siteId}`];
const fail=(code:string,message:string):never=>{throw new ApiError(409,code,message);};
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_payroll_calculation_grant($1) AS allowed',[cap]);
 if(!r.rows[0]?.allowed)throw new ApiError(403,'PAYROLL_GRANT_REQUIRED','Current payroll calculation authority is required.');
}
async function authorize(c:PoolClient,m:{canWrite:boolean},cap:string) {
 if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
 await grant(c,cap);
 const r=await c.query("SELECT public.lock_vehicle_payroll_grant('payroll.period.read') AS g");
 if(!r.rows[0]?.g)throw new ApiError(403,'PAYROLL_READ_REQUIRED','Payroll period read authority is required.');
}
async function period(c:PoolClient,s:Scope,id:string) {
 const r=await c.query(`SELECT p.*,p.period_start::text AS start,p.period_end::text AS finish,
  (clock_timestamp() AT TIME ZONE public.current_scoped_site_timezone())::date::text AS today
  FROM remuneration_periods p WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE`,[...scopeArgs(s),id]);
 if(!r.rowCount||r.rows[0].state!=='draft')return fail('PERIOD_NOT_DRAFT','A draft payroll period is required.');
 return r.rows[0];
}
async function source(c:PoolClient,s:Scope,workId:string,asOf:Date|null=null) {
 const r=await c.query(`SELECT g.id AS handover_id,g.invoice_revision_id,g.technical_release_id,
  (g.created_at AT TIME ZONE public.current_scoped_site_timezone())::date::text AS day,
  w.service_kind,w.version,t.work_order_version,i.invoice_id,i.state,i.total_minor::text AS total,i.currency_code,
  (SELECT coalesce(sum(a.amount_minor),0)::text FROM vehicle_payment_allocations a
   WHERE a.organisation_id=g.organisation_id AND a.site_id=g.site_id AND a.invoice_revision_id=i.id) AS paid,
  EXISTS(SELECT 1 FROM vehicle_refund_postings f JOIN vehicle_payment_allocations a
   ON a.organisation_id=f.organisation_id AND a.site_id=f.site_id AND a.id=f.allocation_id
   WHERE f.organisation_id=g.organisation_id AND f.site_id=g.site_id AND a.invoice_revision_id=i.id AND f.created_at<=coalesce($4::timestamptz,clock_timestamp())) AS refunded,
  EXISTS(SELECT 1 FROM vehicle_invoice_revisions n WHERE n.organisation_id=i.organisation_id
   AND n.site_id=i.site_id AND n.invoice_id=i.invoice_id AND n.revision>i.revision) AS superseded
  FROM vehicle_g5_handover_decisions g JOIN work_orders w ON w.organisation_id=g.organisation_id AND w.site_id=g.site_id AND w.id=g.work_order_id
  JOIN vehicle_technical_release_decisions t ON t.organisation_id=g.organisation_id AND t.site_id=g.site_id
    AND t.id=g.technical_release_id AND t.work_order_id=w.id
  JOIN vehicle_invoice_revisions i ON i.organisation_id=g.organisation_id AND i.site_id=g.site_id
    AND i.id=g.invoice_revision_id AND i.work_order_id=w.id
  WHERE g.organisation_id=$1 AND g.site_id=$2 AND g.work_order_id=$3`,[...scopeArgs(s),workId,asOf]);
 if(!r.rowCount)return fail('G5_REQUIRED','A verified commercial handover is required.');
 const v=r.rows[0];
 if(v.version!==v.work_order_version||v.state!=='issued'||v.superseded||BigInt(v.paid)<BigInt(v.total))
  return fail('SOURCE_CHANGED','The technical release or issued and paid invoice has changed.');
 const holds=await c.query(`SELECT 1 FROM holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3 AND h.severity='stop'
  AND NOT EXISTS(SELECT 1 FROM work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
   AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`,[...scopeArgs(s),workId]);
 if(holds.rowCount)return fail('SAFETY_HOLD_OPEN','An unresolved safety hold blocks payroll.');
 return v;
}
async function latest(c:PoolClient,s:Scope,workId:string) {
 const r=await c.query(`SELECT c.*,p.classification,p.ownership FROM vehicle_payroll_contributions c
  JOIN vehicle_payroll_contribution_proposals p ON p.organisation_id=c.organisation_id AND p.site_id=c.site_id AND p.id=c.proposal_id
  WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.work_order_id=$3 ORDER BY c.revision DESC LIMIT 1`,[...scopeArgs(s),workId]);
 return r.rows[0];
}
function contribution(p:Record<string,any>,v:Record<string,any>,src:Record<string,any>) {
 if(p.classification==='servicing'&&src.service_kind!=='routine-maintenance'||
    p.classification==='repair'&&src.service_kind!=='repair-maintenance'||
    p.classification==='mixed'&&!['routine-maintenance','repair-maintenance'].includes(src.service_kind))
  return fail('CLASSIFICATION_MISMATCH','Classification must match the authorised work order.');
 return evaluateContribution({invoiceId:src.invoice_revision_id,sourceJobId:p.work_order_id,ownership:p.ownership,
  classification:p.classification==='excluded'?'other':p.classification,authorisedWork:true,jobCardComplete:true,
  technicalClosed:true,invoiceIssued:true,verifiedFullyPaid:!src.refunded,reversed:src.refunded},
  {servicingMinor:v.servicing_contribution_minor.toString(),repairMinor:v.repair_contribution_minor.toString(),mixed:v.mixed_work_rule}).contributionMinor;
}
async function policy(c:PoolClient,s:Scope,p:Record<string,any>) {
 const r=await c.query(`SELECT * FROM vehicle_payroll_policy_revisions WHERE organisation_id=$1 AND site_id=$2 AND id=$3
  AND scheme=$4 AND effective_from<=$5::date AND (effective_until IS NULL OR effective_until>=$6::date)`,
  [...scopeArgs(s),p.policy_revision_id,p.scheme,p.start,p.finish]);
 if(!r.rowCount)return fail('POLICY_NOT_EFFECTIVE','An approved effective payroll policy is required.');
 return r.rows[0];
}
function inPeriod(day:string,p:Record<string,any>){return day>=p.start&&day<p.finish;}
async function root(c:PoolClient,s:Scope,id:string,type:string) {
 await c.query('INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,$4)',[id,...scopeArgs(s),type]);
}
export async function proposePayrollContribution(db:Database,s:Scope,key:string,raw:unknown) {
 const i=proposal.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'payroll.contribution-proposed',targetAggregateId:id,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,payrollLocks(s)),authorize:(c,m)=>authorize(c,m,'payroll.contribution.prepare'),
  apply:async c=>{
   const p=await period(c,s,i.periodId),src=await source(c,s,i.workOrderId),pol=await policy(c,s,p);
   if(!inPeriod(src.day,p)||src.currency_code!==pol.currency_code)return fail('SOURCE_PERIOD','Source date or currency does not match the period.');
   const prev=await latest(c,s,i.workOrderId);
   if((prev?.revision??0)!==i.expectedRevision||prev&&prev.period_id!==i.periodId)return fail('CONTRIBUTION_CHANGED','Refresh the contribution revision.');
   contribution({...i,work_order_id:i.workOrderId},pol,src);
   await root(c,s,id,'payroll-contribution');
   await c.query(`INSERT INTO vehicle_payroll_contribution_proposals(id,organisation_id,site_id,period_id,work_order_id,
    classification,ownership,basis,expected_revision,prepared_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id,...scopeArgs(s),i.periodId,i.workOrderId,i.classification,i.ownership,i.basis,i.expectedRevision,s.actorId,key]);
   return {aggregateId:id,aggregateType:'payroll-contribution',version:1,previous:{},next:{state:'proposed'},reason:'Contribution proposed'};
  },project:async()=>({id,state:'proposed'})});
}
export async function approvePayrollContribution(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=z.object({reason}).strict().parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'payroll.contribution-approved',targetAggregateId:id,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,payrollLocks(s)),authorize:(c,m)=>authorize(c,m,'payroll.contribution.approve'),
  apply:async c=>{
   const r=await c.query('SELECT * FROM vehicle_payroll_contribution_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
   if(!r.rowCount)return fail('PROPOSAL_MISSING','Contribution proposal unavailable.');
   const x=r.rows[0];if(x.prepared_by===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A separate reviewer is required.');
   const p=await period(c,s,x.period_id),src=await source(c,s,x.work_order_id),pol=await policy(c,s,p),prev=await latest(c,s,x.work_order_id);
   if(!inPeriod(src.day,p)||src.currency_code!==pol.currency_code||(prev?.revision??0)!==x.expected_revision||prev&&prev.period_id!==x.period_id)
    return fail('CONTRIBUTION_CHANGED','The source or contribution revision changed.');
   const value=contribution(x,pol,src),revision=x.expected_revision+1;
   await c.query(`INSERT INTO vehicle_payroll_contributions(id,organisation_id,site_id,period_id,work_order_id,proposal_id,
    revision,invoice_revision_id,handover_id,amount_minor,approved_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [key,...scopeArgs(s),x.period_id,x.work_order_id,id,revision,src.invoice_revision_id,src.handover_id,value,s.actorId,key]);
   return {aggregateId:id,aggregateType:'payroll-contribution',version:2,previous:{state:'proposed'},next:{state:'approved',revision},reason:'Contribution reviewed'};
  },project:async(_c,m)=>({id,state:'approved',revision:(m.next as {revision:number}).revision})});
}

type Deduction=z.infer<typeof calculation>['deductions'][number];
type Statement={employeeId:string;currency:string;baseMinor:string;topUpMinor:string;deductionsMinor:string;netMinor:string;basis:string};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function compute(c:PoolClient,s:Scope,p:Record<string,any>,deductions:Deduction[]) {
 if(p.finish>p.today)return fail('PERIOD_NOT_ENDED','Calculate only after the period ends.');
 const pol=await policy(c,s,p);
 const roster=await c.query(`SELECT DISTINCT ON(employee_id) id,employee_id,eligibility_class,eligible_from::text AS from_day,
  eligible_until::text AS until_day FROM vehicle_payroll_roster_revisions WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3
  ORDER BY employee_id,revision DESC`,[...scopeArgs(s),p.id]);
 if(!roster.rowCount||roster.rows.some(r=>r.from_day>p.start||r.until_day&&r.until_day<p.finish))
  return fail('ROSTER_INCOMPLETE','The approved roster must cover the whole period. Proration requires a separate approved policy.');
 const ids=roster.rows.map(r=>r.employee_id as string),dmap=new Map(deductions.map(d=>[d.employeeId,d]));
 if(dmap.size!==deductions.length||dmap.size!==ids.length||ids.some(id=>!dmap.has(id)))
  return fail('DEDUCTIONS_REQUIRED','Provide one reviewed deduction amount and basis for every roster member, including zero.');
 for(const id of ids) {
  const hr=await c.query(`SELECT payroll_start::text AS payroll_start,employment_end::text AS employment_end,employment_class
   FROM vehicle_employee_profiles WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 ORDER BY profile_revision DESC LIMIT 1`,
   [...scopeArgs(s),id]);
  const v=hr.rows[0];
  if(!v?.payroll_start||v.payroll_start>p.start||v.employment_end&&v.employment_end<p.finish||
    !['permanent','casual'].includes(v.employment_class))return fail('EMPLOYMENT_NOT_ELIGIBLE','Current payroll-eligible employment must cover the period.');
 }
 const missing=await c.query(`SELECT g.work_order_id FROM vehicle_g5_handover_decisions g
  WHERE g.organisation_id=$1 AND g.site_id=$2 AND (g.created_at AT TIME ZONE public.current_scoped_site_timezone())::date >= $3::date
  AND (g.created_at AT TIME ZONE public.current_scoped_site_timezone())::date < $4::date
  AND NOT EXISTS(SELECT 1 FROM vehicle_payroll_contributions x WHERE x.organisation_id=g.organisation_id
   AND x.site_id=g.site_id AND x.handover_id=g.id) LIMIT 1`,[...scopeArgs(s),p.start,p.finish]);
 if(missing.rowCount)return fail('UNREVIEWED_HANDOVERS','Classify and independently review every handover in the period first.');
 const list=await c.query(`SELECT DISTINCT ON(c.work_order_id) c.*,q.classification,q.ownership
  FROM vehicle_payroll_contributions c JOIN vehicle_payroll_contribution_proposals q
   ON q.organisation_id=c.organisation_id AND q.site_id=c.site_id AND q.id=c.proposal_id
  WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.period_id=$3 ORDER BY c.work_order_id,c.revision DESC`,
  [...scopeArgs(s),p.id]);
 const sources:{id:string;workOrderId:string;amountMinor:string}[]=[];let pool=0n;
 for(const x of list.rows) {
  const src=await source(c,s,x.work_order_id,p.approved_at??null),value=contribution(x,pol,src);
  if(src.handover_id!==x.handover_id||src.invoice_revision_id!==x.invoice_revision_id||value!==String(x.amount_minor))
   return fail('CONTRIBUTION_CHANGED','A contribution source changed. Review it again before calculating.');
  sources.push({id:x.id,workOrderId:x.work_order_id,amountMinor:value});pool+=BigInt(value);
 }
 const adjustments=await c.query(`SELECT id,amount_minor::text AS amount FROM vehicle_payroll_adjustments
  WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3 ORDER BY id`,[...scopeArgs(s),p.id]);
 for(const a of adjustments.rows)pool-=BigInt(a.amount);
 if(pool<0n)return fail('NEGATIVE_POOL','The period cannot absorb approved reversals. Select a later open period with sufficient contributions.');
 const tech=roster.rows.filter(r=>r.eligibility_class==='technician').map(r=>r.employee_id as string);
 const managers=roster.rows.filter(r=>r.eligibility_class==='manager').map(r=>r.employee_id as string);
 if(!tech.length||p.scheme==='mobile-collective'&&managers.length||p.scheme==='workshop'&&(managers.length!==1||!pol.manager_base_minor||!pol.manager_top_up_cap_minor))
  return fail('ROSTER_SCHEME','Roster must match the approved scheme and manager policy.');
 const allocation=simulateContributionAllocation({currency:pol.currency_code,contributionMinor:pool.toString(),technicians:tech,
  technicianBaseMinor:String(pol.technician_base_minor),technicianTopUpCapMinor:String(pol.technician_top_up_cap_minor),
  ...(pol.technician_max_total_minor==null?{}:{technicianMaxTotalMinor:String(pol.technician_max_total_minor)}),
  ...(managers.length?{managerId:managers[0],managerBaseMinor:String(pol.manager_base_minor),managerTopUpCapMinor:String(pol.manager_top_up_cap_minor),
    ...(pol.manager_max_total_minor==null?{}:{managerMaxTotalMinor:String(pol.manager_max_total_minor)})}:{})});
 const people=[...allocation.technicians,...(allocation.manager?[allocation.manager]:[])];
 const statements:Statement[]=people.map(v=>{
  const d=dmap.get(v.personId)!;if(BigInt(d.minor)>BigInt(v.totalMinor))return fail('DEDUCTION_EXCEEDS_PAY','Deduction exceeds gross pay.');
  return {employeeId:v.personId,currency:pol.currency_code,baseMinor:v.baseMinor,topUpMinor:v.topUpMinor,
   deductionsMinor:d.minor,netMinor:(BigInt(v.totalMinor)-BigInt(d.minor)).toString(),basis:d.basis};
 });
 return {policyId:p.policy_revision_id,rosterIds:roster.rows.map(r=>r.id),sources,adjustments:adjustments.rows,allocation,statements,
  deductions:[...deductions].sort((a,b)=>a.employeeId.localeCompare(b.employeeId))};
}
export async function preparePayrollCalculation(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=calculation.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'payroll.calculation-prepared',targetAggregateId:key,payload:{id,...i},responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,payrollLocks(s)),authorize:(c,m)=>authorize(c,m,'payroll.calculation.prepare'),
  apply:async c=>{
   const p=await period(c,s,id),snapshot=await compute(c,s,p,i.deductions);
   await root(c,s,key,'payroll-calculation');
   await c.query('INSERT INTO vehicle_payroll_calculations(id,organisation_id,site_id,period_id,snapshot,digest,prepared_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [key,...scopeArgs(s),id,JSON.stringify(snapshot),hash(snapshot),s.actorId,key]);
   return {aggregateId:key,aggregateType:'payroll-calculation',version:1,previous:{},next:{state:'prepared'},reason:'Payroll calculation prepared'};
  },project:async()=>({id:key,state:'prepared'})});
}
/** Called inside period approval and payable posting while the payroll/refund locks are held. */
export async function verifyPayrollCalculation(c:PoolClient,s:Scope,periodId:string) {
 const pr=await c.query(`SELECT p.*,p.period_start::text AS start,p.period_end::text AS finish,
  (clock_timestamp() AT TIME ZONE public.current_scoped_site_timezone())::date::text AS today
  FROM remuneration_periods p WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[...scopeArgs(s),periodId]);
 if(!pr.rowCount)return fail('PERIOD_MISSING','Payroll period unavailable.');
 const r=await c.query(`SELECT id,snapshot,digest,prepared_by FROM vehicle_payroll_calculations
  WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3 ORDER BY created_at DESC,id DESC LIMIT 1`,[...scopeArgs(s),periodId]);
 if(!r.rowCount)return fail('CALCULATION_REQUIRED','Prepare a payroll calculation first.');
 const saved=r.rows[0],deductions=calculation.shape.deductions.parse(saved.snapshot.deductions);
 const fresh=await compute(c,s,pr.rows[0],deductions);
 if(hash(fresh)!==saved.digest)return fail('CALCULATION_CHANGED','Payroll sources changed. Prepare a new calculation.');
 return {id:saved.id as string,preparedBy:saved.prepared_by as string,statements:fresh.statements};
}
export async function insertApprovedPayrollStatements(c:PoolClient,s:Scope,periodId:string,reason:string) {
 const calc=await verifyPayrollCalculation(c,s,periodId);
 if(calc.preparedBy===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A separate calculation approver is required.');
 for(const row of calc.statements) {
  await c.query(`INSERT INTO remuneration_statement_revisions
   (id,organisation_id,site_id,period_id,employee_id,revision,currency_code,base_minor,top_up_minor,deductions_minor,
    net_minor,calculation_snapshot,reason,approved_by,approved_at,calculation_id)
   VALUES($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp(),$14)`,
   [randomUUID(),...scopeArgs(s),periodId,row.employeeId,row.currency,row.baseMinor,row.topUpMinor,row.deductionsMinor,
    row.netMinor,JSON.stringify({calculationId:calc.id,statement:row}),reason,s.actorId,calc.id]);
 }
 return calc;
}
export async function verifyPostedPayrollStatements(c:PoolClient,s:Scope,periodId:string,rows:Record<string,unknown>[]) {
 const calc=await verifyPayrollCalculation(c,s,periodId);
 if(rows.length!==calc.statements.length)return fail('STATEMENT_MISMATCH','Statements do not match the calculation.');
 for(const row of rows) {
  const expected=calc.statements.find(v=>v.employeeId===row.employee_id);
  if(!expected||row.calculation_id!==calc.id||row.currency_code!==expected.currency||
   String(row.base_minor)!==expected.baseMinor||String(row.top_up_minor)!==expected.topUpMinor||
   String(row.deductions_minor)!==expected.deductionsMinor||String(row.net_minor)!==expected.netMinor)
   return fail('STATEMENT_MISMATCH','Statements do not match the verified calculation.');
 }
}
const adjustment=z.object({periodId:uuid,contributionId:uuid,refundId:uuid,amountMinor:amount,basis:reason}).strict();
async function checkAdjustment(c:PoolClient,s:Scope,i:{period_id:string;contribution_id:string;refund_id:string;amount_minor:string}) {
 const p=await period(c,s,i.period_id);
 const r=await c.query(`SELECT x.amount_minor::text AS original,x.period_id,r.state,r.period_end::text AS previous_end,
  f.amount_minor::text AS refund,(f.created_at AT TIME ZONE public.current_scoped_site_timezone())::date::text AS refund_date
  FROM vehicle_payroll_contributions x JOIN remuneration_periods r ON r.organisation_id=x.organisation_id AND r.site_id=x.site_id AND r.id=x.period_id
  JOIN vehicle_refund_postings f ON f.organisation_id=x.organisation_id AND f.site_id=x.site_id
  JOIN vehicle_payment_allocations a ON a.organisation_id=f.organisation_id AND a.site_id=f.site_id AND a.id=f.allocation_id
   AND a.invoice_revision_id=x.invoice_revision_id
  WHERE x.organisation_id=$1 AND x.site_id=$2 AND x.id=$3 AND f.id=$4`,
  [...scopeArgs(s),i.contribution_id,i.refund_id]);
 if(!r.rowCount)return fail('REFUND_SOURCE_REQUIRED','A verified refund linked to the original contribution is required.');
 const x=r.rows[0],day=x.refund_date as string;
 if(x.state!=='locked'||p.start<x.previous_end||day>=p.finish||BigInt(i.amount_minor)<=0n||BigInt(i.amount_minor)>BigInt(x.refund))
  return fail('ADJUSTMENT_INVALID','Use a later open period and an amount covered by the verified refund.');
 const posted=await c.query(`SELECT 1 FROM vehicle_payroll_payables y JOIN remuneration_statement_revisions st
  ON st.organisation_id=y.organisation_id AND st.site_id=y.site_id AND st.id=y.statement_id
  JOIN vehicle_payroll_calculations calc ON calc.organisation_id=st.organisation_id AND calc.site_id=st.site_id AND calc.id=st.calculation_id
  WHERE y.organisation_id=$1 AND y.site_id=$2 AND y.period_id=$3
   AND calc.snapshot->'sources' @> $4::jsonb LIMIT 1`,[...scopeArgs(s),x.period_id,JSON.stringify([{id:i.contribution_id}])]);
 if(!posted.rowCount)return fail('ORIGINAL_NOT_POSTED','Post the original locked liability before adjusting it.');
 const used=await c.query(`SELECT coalesce(sum(amount_minor),0)::text AS total FROM vehicle_payroll_adjustments
  WHERE organisation_id=$1 AND site_id=$2 AND contribution_id=$3`,[...scopeArgs(s),i.contribution_id]);
 if(BigInt(used.rows[0].total)+BigInt(i.amount_minor)>BigInt(x.original))
  return fail('ADJUSTMENT_EXCEEDS_SOURCE','Reversals exceed the original contribution.');
 const duplicate=await c.query('SELECT 1 FROM vehicle_payroll_adjustments WHERE organisation_id=$1 AND site_id=$2 AND contribution_id=$3 AND refund_id=$4',
  [...scopeArgs(s),i.contribution_id,i.refund_id]);
 if(duplicate.rowCount)return fail('ADJUSTMENT_DUPLICATE','This refund has already been applied.');
 return p;
}
export async function proposePayrollAdjustment(db:Database,s:Scope,key:string,raw:unknown) {
 const i=adjustment.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'payroll.adjustment-proposed',targetAggregateId:key,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,payrollLocks(s)),authorize:(c,m)=>authorize(c,m,'payroll.contribution.prepare'),
  apply:async c=>{
   await checkAdjustment(c,s,{period_id:i.periodId,contribution_id:i.contributionId,refund_id:i.refundId,amount_minor:i.amountMinor});
   await root(c,s,key,'payroll-adjustment');
   await c.query(`INSERT INTO vehicle_payroll_adjustment_proposals(id,organisation_id,site_id,period_id,contribution_id,refund_id,
    amount_minor,basis,prepared_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [key,...scopeArgs(s),i.periodId,i.contributionId,i.refundId,i.amountMinor,i.basis,s.actorId,key]);
   return {aggregateId:key,aggregateType:'payroll-adjustment',version:1,previous:{},next:{state:'proposed'},reason:'Adjustment proposed'};
  },project:async()=>({id:key,state:'proposed'})});
}
export async function approvePayrollAdjustment(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=z.object({reason}).strict().parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'payroll.adjustment-approved',targetAggregateId:id,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,payrollLocks(s)),authorize:(c,m)=>authorize(c,m,'payroll.contribution.approve'),
  apply:async c=>{
   const r=await c.query('SELECT * FROM vehicle_payroll_adjustment_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...scopeArgs(s),id]);
   if(!r.rowCount)return fail('ADJUSTMENT_MISSING','Adjustment proposal unavailable.');
   const p=r.rows[0];if(p.prepared_by===s.actorId)throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','A separate reviewer is required.');
   await checkAdjustment(c,s,p);
   await c.query(`INSERT INTO vehicle_payroll_adjustments(id,organisation_id,site_id,proposal_id,contribution_id,refund_id,period_id,
    amount_minor,approved_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [key,...scopeArgs(s),id,p.contribution_id,p.refund_id,p.period_id,p.amount_minor,s.actorId,key]);
   return {aggregateId:id,aggregateType:'payroll-adjustment',version:2,previous:{state:'proposed'},next:{state:'approved'},reason:'Adjustment reviewed'};
  },project:async()=>({id,state:'approved'})});
}

/** Return only the caller's current actions. No employee or payroll records are exposed. */
export async function payrollWorkspaceActions(db:Database,s:Scope) {
 const {scoped}=await import('./db.js');
 return scoped(db,s,async c=>{
  const m=await c.query('SELECT public.lock_membership($1,$2) AS writable',[s.actorId,s.siteId]);
  if(m.rows[0]?.writable==null)throw new ApiError(403,'SITE_FORBIDDEN','Active site membership required.');
  const read=await c.query("SELECT public.lock_vehicle_payroll_grant('payroll.period.read') AS grant");
  if(!read.rows[0]?.grant)throw new ApiError(403,'PAYROLL_READ_REQUIRED','Payroll read authority required.');
  if(!m.rows[0].writable)return {actions:[]};
  const actions:string[]=[];
  for(const cap of ['payroll.policy.prepare','payroll.policy.approve','payroll.period.prepare','payroll.period.lock',
   'payroll.roster.prepare','payroll.roster.approve']) {
   const r=await c.query('SELECT public.lock_vehicle_payroll_grant($1) AS grant',[cap]);
   if(r.rows[0]?.grant)actions.push(cap);
  }
  for(const cap of ['payroll.contribution.prepare','payroll.contribution.approve','payroll.calculation.prepare']) {
   const r=await c.query('SELECT public.lock_payroll_calculation_grant($1) AS allowed',[cap]);
   if(r.rows[0]?.allowed)actions.push(cap);
  }
  for(const [cap,fn] of [['payroll.period.approve','lock_vehicle_payroll_approve_grant'],
   ['payroll.payable.post','lock_vehicle_payable_post_grant']] as const) {
   const r=await c.query('SELECT public.'+fn+'() AS grant');
   if(r.rows[0]?.grant)actions.push(cap);
  }
  return {actions};
 });
}

/** Bounded, auditable reviewer projection for the caller's site. */
export async function readPayrollWorkspace(db:Database,s:Scope,offset=0) {
 const {scoped}=await import('./db.js');
 const {requireActiveReadMembership,recordSensitiveRead}=await import('./sensitive-read-audit.js');
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  const access=await c.query("SELECT public.lock_vehicle_payroll_grant('payroll.period.read') AS grant");
  if(!access.rows[0]?.grant)throw new ApiError(403,'PAYROLL_READ_REQUIRED','Payroll read authority required.');
  const queries:Record<string,string>={
   periods:`SELECT id,scheme,state,period_start::text AS start,period_end::text AS finish,policy_revision_id
    FROM remuneration_periods WHERE organisation_id=$1 AND site_id=$2 ORDER BY period_start DESC LIMIT 10 OFFSET $3`,
   policies:`SELECT p.id,p.scheme,p.revision,p.content,p.basis_reference,p.prepared_by,r.id AS approved_id
    FROM vehicle_payroll_policy_proposals p LEFT JOIN vehicle_payroll_policy_revisions r
    ON r.organisation_id=p.organisation_id AND r.site_id=p.site_id AND r.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.revision DESC LIMIT 10 OFFSET $3`,
   rosters:`SELECT p.id,p.period_id,p.employee_id,p.eligibility_class,p.eligible_from::text,p.eligible_until::text,
    p.basis_reference,p.prepared_by,r.id AS approved_id FROM vehicle_payroll_roster_proposals p
    LEFT JOIN vehicle_payroll_roster_revisions r ON r.organisation_id=p.organisation_id AND r.site_id=p.site_id AND r.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.prepared_at DESC LIMIT 10 OFFSET $3`,
   contributions:`SELECT p.id,p.period_id,p.work_order_id,p.classification,p.ownership,p.basis,p.prepared_by,
    a.id AS approved_id,a.amount_minor::text FROM vehicle_payroll_contribution_proposals p
    LEFT JOIN vehicle_payroll_contributions a ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.id DESC LIMIT 10 OFFSET $3`,
   adjustments:`SELECT p.id,p.period_id,p.contribution_id,p.refund_id,p.amount_minor::text,p.basis,p.prepared_by,a.id AS approved_id
    FROM vehicle_payroll_adjustment_proposals p LEFT JOIN vehicle_payroll_adjustments a
    ON a.organisation_id=p.organisation_id AND a.site_id=p.site_id AND a.proposal_id=p.id
    WHERE p.organisation_id=$1 AND p.site_id=$2 ORDER BY p.id DESC LIMIT 10 OFFSET $3`,
   calculations:`SELECT id,period_id,snapshot,prepared_by FROM vehicle_payroll_calculations
    WHERE organisation_id=$1 AND site_id=$2 ORDER BY created_at DESC LIMIT 10 OFFSET $3`
  };
  const data:Record<string,unknown[]>={};let count=0;
  for(const [key,sql] of Object.entries(queries)){
   const r=await c.query(sql,[...scopeArgs(s),offset]);data[key]=r.rows;count+=r.rows.length;
  }
  await recordSensitiveRead(c,s,'vehicle-payroll-workspace-read-prepared',count,randomUUID());
  return data;
 });
}
