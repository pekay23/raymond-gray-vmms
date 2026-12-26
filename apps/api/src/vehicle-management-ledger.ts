import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,uuid,scoped } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { lockVehicleFinancePeriod,requireOpenVehicleFinancePeriod } from './vehicle-refunds.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';
import { ApiError } from './errors.js';
import { randomUUID } from 'node:crypto';

const text=z.string().trim().min(1).max(500),date=z.iso.date(),currency=z.string().regex(/^[A-Z]{3}$/);
const money=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const unit=z.enum(['workshop','mobile','roadside-recovery','partner','parts','industrial','corporate']);
const account=z.object({code:z.string().regex(/^[A-Z0-9-]{1,30}$/),class:z.enum(['asset','liability','equity','revenue','expense']),
 costBehavior:z.enum(['fixed','variable','direct']).nullable()}).strict().refine(v=>(v.class==='expense')===(v.costBehavior!==null));
const line=z.object({accountId:uuid,unit,debitMinor:money,creditMinor:money}).strict().refine(v=>(BigInt(v.debitMinor)>0n)!==(BigInt(v.creditMinor)>0n));
const journal=z.object({postingDate:date,currency,sourceKind:z.enum(['invoice','payment','external-expense','credit-note','refund-payment']),
 sourceId:uuid,lines:z.array(line).min(2).max(100)}).strict();
const allocation=z.object({postingDate:date,sourceJournalId:uuid,
 targets:z.array(z.object({unit,weight:z.number().int().min(1).max(10000)}).strict()).min(1).max(6)}).strict();
const budget=z.object({unit,accountId:uuid,startsOn:date,endsOn:date,currency,amountMinor:money,
 budgetClass:z.enum(['capital','pre-opening','fixed','variable'])}).strict();
const request=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('account'),content:account,reason:text}).strict(),
 z.object({kind:z.literal('journal'),content:journal,reason:text}).strict(),
 z.object({kind:z.literal('allocation'),content:allocation,reason:text}).strict(),
 z.object({kind:z.literal('budget'),content:budget,reason:text}).strict(),
]);
const decision=z.object({approved:z.boolean(),reason:text}).strict();
const result=z.object({id:uuid,state:z.enum(['proposed','approved','declined'])});
const args=(s:Scope,id:string)=>[s.organisationId,s.siteId,id];
async function grant(c:PoolClient,cap:string) {
 const r=await c.query('SELECT public.lock_vehicle_ledger_grant($1) AS g',[cap]);
 if(!r.rows[0]?.g) throw new ApiError(403,'LEDGER_GRANT_REQUIRED','Current management finance authority is required.');
}
function authorize(cap:string) {
 return async(c:PoolClient,m:{canWrite:boolean})=>{
  if(!m.canWrite) throw new ApiError(403,'READ_ONLY','Write access required.');
  await grant(c,cap);
 };
}
async function lock(c:PoolClient,s:Scope) {
 await lockVehicleFinancePeriod(c,s);
 await lockAdvisoryRoots(c,[`vehicle-ledger:${s.organisationId}:${s.siteId}`]);
}
async function root(c:PoolClient,s:Scope,id:string) {
 await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'vehicle-ledger-request')",
  [id,s.organisationId,s.siteId]);
}
function mutation(id:string,state:string,reason:string,version=1) {
 return {aggregateId:id,aggregateType:'vehicle-ledger-request',version,previous:{},next:{state},reason};
}
export async function requestVehicleLedger(db:Database,s:Scope,key:string,raw:unknown) {
 const i=request.parse(raw),id=key;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.ledger-proposed',targetAggregateId:id,payload:i,
 responseSchema:result,lockSerializationRoots:c=>lock(c,s),authorize:authorize('finance.management.prepare'),
 apply:async c=>{
  if(i.kind==='budget'&&i.content.endsOn<i.content.startsOn) throw new ApiError(409,'INVALID_PERIOD','Invalid budget period.');
  await root(c,s,id);
  await c.query('INSERT INTO vehicle_ledger_requests(id,organisation_id,site_id,kind,payload,proposed_by,command_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
   [id,s.organisationId,s.siteId,i.kind,JSON.stringify(i),s.actorId,key]);
  return mutation(id,'proposed',i.reason);
 },project:async()=>({id,state:'proposed' as const})});
}
async function accounts(c:PoolClient,s:Scope,ids:string[]) {
 const r=await c.query('SELECT * FROM vehicle_ledger_accounts WHERE organisation_id=$1 AND site_id=$2 AND id=ANY($3::uuid[])',
 [s.organisationId,s.siteId,[...new Set(ids)]]);
 if(r.rowCount!==new Set(ids).size) throw new ApiError(409,'ACCOUNT_REQUIRED','All accounts must be approved.');
 return new Map(r.rows.map(a=>[a.id,a]));
}
async function insertJournal(c:PoolClient,s:Scope,id:string,day:string,cc:string,sourceKind:string,sourceId:string,
 lines:z.infer<typeof line>[]) {
 await requireOpenVehicleFinancePeriod(c,s,day);
 if(day>new Date().toISOString().slice(0,10)) throw new ApiError(409,'FUTURE_POSTING','Future postings are unavailable.');
 await accounts(c,s,lines.map(l=>l.accountId));
 let debit=0n,credit=0n;
 for(const l of lines){debit+=BigInt(l.debitMinor);credit+=BigInt(l.creditMinor);}
 if(debit!==credit||debit===0n) throw new ApiError(409,'UNBALANCED_JOURNAL','Journal debits and credits must balance.');
 const prior=await c.query('SELECT 1 FROM vehicle_ledger_journals WHERE organisation_id=$1 AND site_id=$2 AND source_kind=$3 AND source_reference=$4',
 [s.organisationId,s.siteId,sourceKind,sourceId]);
 if(prior.rowCount) throw new ApiError(409,'SOURCE_ALREADY_POSTED','This source has already been posted.');
 await c.query('INSERT INTO vehicle_ledger_journals(id,organisation_id,site_id,request_id,posting_date,currency_code,source_kind,source_reference) VALUES($1,$2,$3,$1,$4,$5,$6,$7)',
 [id,s.organisationId,s.siteId,day,cc,sourceKind,sourceId]);
 for(const [n,l] of lines.entries()) await c.query('INSERT INTO vehicle_ledger_lines(organisation_id,site_id,journal_id,line_no,account_id,unit,debit_minor,credit_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
 [s.organisationId,s.siteId,id,n+1,l.accountId,l.unit,l.debitMinor,l.creditMinor]);
}
export async function decideVehicleLedger(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=decision.parse(raw);
 return runStaffCommand(db,{scope:s,commandId:key,operation:'vehicle.ledger-decided',targetAggregateId:id,payload:i,responseSchema:result,
 lockSerializationRoots:c=>lock(c,s),authorize:authorize('finance.management.approve'),
 apply:async c=>{
  const r=await c.query('SELECT * FROM vehicle_ledger_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,id));
  if(!r.rowCount) throw new ApiError(404,'REQUEST_NOT_FOUND','Ledger request unavailable.');
  const row=r.rows[0];if(row.proposed_by===s.actorId) throw new ApiError(403,'INDEPENDENT_APPROVAL_REQUIRED','Independent approval required.');
  const prior=await c.query('SELECT 1 FROM vehicle_ledger_decisions WHERE organisation_id=$1 AND site_id=$2 AND request_id=$3',args(s,id));
  if(prior.rowCount) throw new ApiError(409,'ALREADY_DECIDED','Request already decided.');
  const req=request.parse(row.payload);
  if(i.approved) {
   if(req.kind==='account') {
    await c.query('INSERT INTO vehicle_ledger_accounts(id,organisation_id,site_id,code,class,cost_behavior,request_id) VALUES($1,$2,$3,$4,$5,$6,$1)',
     [id,s.organisationId,s.siteId,req.content.code,req.content.class,req.content.costBehavior]);
   } else if(req.kind==='budget') {
    const b=req.content;await accounts(c,s,[b.accountId]);
    const prior=await c.query('SELECT 1 FROM vehicle_ledger_budgets WHERE organisation_id=$1 AND site_id=$2 AND unit=$3 AND account_id=$4 AND currency_code=$5 AND budget_class=$6 AND starts_on<=$8 AND ends_on>=$7',
     [s.organisationId,s.siteId,b.unit,b.accountId,b.currency,b.budgetClass,b.startsOn,b.endsOn]);
    if(prior.rowCount) throw new ApiError(409,'BUDGET_OVERLAP','An approved budget already covers this period.');
    await c.query('INSERT INTO vehicle_ledger_budgets(organisation_id,site_id,request_id,unit,account_id,starts_on,ends_on,currency_code,amount_minor,budget_class) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
     [s.organisationId,s.siteId,id,b.unit,b.accountId,b.startsOn,b.endsOn,b.currency,b.amountMinor,b.budgetClass]);
   } else if(req.kind==='journal') {
    const j=req.content;
    let expected:bigint;
    if(j.sourceKind==='invoice') {
     const source=await c.query("SELECT total_minor,currency_code FROM vehicle_invoice_revisions WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND state='issued'",args(s,j.sourceId));
     if(!source.rowCount||source.rows[0].currency_code!==j.currency) throw new ApiError(409,'SOURCE_REQUIRED','An issued matching invoice is required.');
     expected=BigInt(source.rows[0].total_minor);
    } else if(j.sourceKind==='payment') {
     const source=await c.query('SELECT amount_minor,currency_code FROM finance_verified_external_payments WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args(s,j.sourceId));
     if(!source.rowCount||source.rows[0].currency_code!==j.currency) throw new ApiError(409,'SOURCE_REQUIRED','A verified matching payment is required.');
     expected=BigInt(source.rows[0].amount_minor);
    } else if(j.sourceKind==='credit-note'||j.sourceKind==='refund-payment') {
     const table=j.sourceKind==='credit-note'?'vehicle_refund_credit_notes':'vehicle_refund_postings';
     const source=await c.query(`SELECT amount_minor,currency_code FROM ${table} WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,args(s,j.sourceId));
     if(!source.rowCount||source.rows[0].currency_code!==j.currency) throw new ApiError(409,'SOURCE_REQUIRED','A verified matching correction is required.');
     expected=BigInt(source.rows[0].amount_minor);
    } else {
     const source=await c.query("SELECT 1 FROM evidence_records WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND scan_state='accepted'",args(s,j.sourceId));
     if(!source.rowCount) throw new ApiError(409,'SOURCE_REQUIRED','Accepted expense evidence is required.');
     expected=j.lines.reduce((sum,l)=>sum+BigInt(l.debitMinor),0n);
    }
    if(j.lines.reduce((sum,l)=>sum+BigInt(l.debitMinor),0n)!==expected) throw new ApiError(409,'SOURCE_AMOUNT_MISMATCH','Journal must match the source amount.');
    const chart=await accounts(c,s,j.lines.map(l=>l.accountId));
    const sides:Record<typeof j.sourceKind,{debit:string[];credit:string[]}>={
     invoice:{debit:['asset'],credit:['revenue','liability']},payment:{debit:['asset'],credit:['asset']},
     'external-expense':{debit:['expense'],credit:['asset','liability']},
     'credit-note':{debit:['revenue','liability'],credit:['asset']},
     'refund-payment':{debit:['asset','liability'],credit:['asset']},
    };
    if(j.lines.some(l=>!(BigInt(l.debitMinor)>0n?sides[j.sourceKind].debit:sides[j.sourceKind].credit).includes(chart.get(l.accountId).class)))
     throw new ApiError(409,'SOURCE_ACCOUNT_MISMATCH','Account classes do not match this source type.');
    await insertJournal(c,s,id,j.postingDate,j.currency,j.sourceKind,j.sourceId,j.lines);
   } else {
    const a=req.content;
    if(a.targets.reduce((sum,t)=>sum+t.weight,0)!==10000||new Set(a.targets.map(t=>t.unit)).size!==a.targets.length||a.targets.some(t=>t.unit==='corporate'))
     throw new ApiError(409,'INVALID_ALLOCATION','Distinct destination weights must total 10000.');
    const src=await c.query(`SELECT j.currency_code,l.account_id,l.debit_minor,a.class FROM vehicle_ledger_journals j
     JOIN vehicle_ledger_lines l ON l.organisation_id=j.organisation_id AND l.site_id=j.site_id AND l.journal_id=j.id
     JOIN vehicle_ledger_accounts a ON a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.id=l.account_id
     WHERE j.organisation_id=$1 AND j.site_id=$2 AND j.id=$3 AND j.source_kind='external-expense'
       AND l.unit='corporate' AND l.debit_minor>0 AND a.class='expense'`,args(s,a.sourceJournalId));
    if(src.rowCount!==1) throw new ApiError(409,'SHARED_EXPENSE_REQUIRED','A single corporate expense debit is required.');
    const x=src.rows[0],total=BigInt(x.debit_minor);let assigned=0n;
    const lines:z.infer<typeof line>[]=[];
    for(const [index,t] of a.targets.entries()) {
     const portion=index===a.targets.length-1?total-assigned:total*BigInt(t.weight)/10000n;
     assigned+=portion;if(portion>0n) lines.push({accountId:x.account_id,unit:t.unit,debitMinor:portion.toString(),creditMinor:'0'});
    }
    lines.push({accountId:x.account_id,unit:'corporate',debitMinor:'0',creditMinor:total.toString()});
    await insertJournal(c,s,id,a.postingDate,x.currency_code,'allocation',a.sourceJournalId,lines);
   }
  }
  await c.query('INSERT INTO vehicle_ledger_decisions(organisation_id,site_id,request_id,approved,decided_by,grant_id,command_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [...args(s,id),i.approved,s.actorId,await grantId(c),key,i.reason]);
  return mutation(id,i.approved?'approved':'declined',i.reason,2);
 },project:async()=>({id,state:i.approved?'approved' as const:'declined' as const})});
}
async function grantId(c:PoolClient) {
 const r=await c.query("SELECT public.lock_vehicle_ledger_grant('finance.management.approve') AS g");
 return uuid.parse(r.rows[0].g.id);
}
export async function readVehicleLedger(db:Database,s:Scope) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'finance.management.read');
  const actions:string[]=[];
  for(const cap of ['finance.management.prepare','finance.management.approve']) {
   const g=await c.query('SELECT public.lock_vehicle_ledger_grant($1) AS g',[cap]);if(g.rows[0]?.g) actions.push(cap);
  }
  const r=await c.query(`SELECT r.id,r.kind,r.payload,d.approved,r.created_at FROM vehicle_ledger_requests r
   LEFT JOIN vehicle_ledger_decisions d ON d.organisation_id=r.organisation_id AND d.site_id=r.site_id AND d.request_id=r.id
   WHERE r.organisation_id=$1 AND r.site_id=$2 ORDER BY r.created_at DESC LIMIT 100`,[s.organisationId,s.siteId]);
  const a=await c.query('SELECT id,code,class,cost_behavior AS "costBehavior" FROM vehicle_ledger_accounts WHERE organisation_id=$1 AND site_id=$2 ORDER BY code LIMIT 1000',[s.organisationId,s.siteId]);
  await recordSensitiveRead(c,s,'vehicle-ledger-read-prepared',r.rowCount??0,randomUUID());
  return {requests:r.rows,accounts:a.rows,actions};
 });
}
const filter=z.object({startsOn:date,endsOn:date,unit:unit.optional()}).strict().refine(v=>v.endsOn>=v.startsOn);
export async function reportVehicleLedger(db:Database,s:Scope,raw:unknown) {
 const f=filter.parse(raw);
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await grant(c,'finance.management.read');
  const rows=await c.query(`SELECT j.currency_code,l.unit,a.class,a.cost_behavior,
    sum(l.debit_minor)::text AS debit,sum(l.credit_minor)::text AS credit
   FROM vehicle_ledger_journals j JOIN vehicle_ledger_lines l ON l.organisation_id=j.organisation_id AND l.site_id=j.site_id AND l.journal_id=j.id
   JOIN vehicle_ledger_accounts a ON a.organisation_id=l.organisation_id AND a.site_id=l.site_id AND a.id=l.account_id
   WHERE j.organisation_id=$1 AND j.site_id=$2 AND j.posting_date BETWEEN $3::date AND $4::date
   AND ($5::text IS NULL OR l.unit=$5) GROUP BY j.currency_code,l.unit,a.class,a.cost_behavior`,
   [s.organisationId,s.siteId,f.startsOn,f.endsOn,f.unit??null]);
  const budgets=await c.query(`SELECT b.currency_code,b.unit,b.budget_class,a.class,sum(b.amount_minor)::text AS amount
   FROM vehicle_ledger_budgets b JOIN vehicle_ledger_accounts a ON a.organisation_id=b.organisation_id AND a.site_id=b.site_id AND a.id=b.account_id
   WHERE b.organisation_id=$1 AND b.site_id=$2 AND b.starts_on>=$3::date AND b.ends_on<=$4::date
   AND ($5::text IS NULL OR b.unit=$5) GROUP BY b.currency_code,b.unit,b.budget_class,a.class`,
   [s.organisationId,s.siteId,f.startsOn,f.endsOn,f.unit??null]);
  type Tot={revenue:bigint;expense:bigint;direct:bigint;fixed:bigint;variable:bigint;assets:bigint;liabilities:bigint;
   budgetRevenue:bigint;budgetExpense:bigint;capital:bigint;preOpening:bigint};
  const zero=():Tot=>({revenue:0n,expense:0n,direct:0n,fixed:0n,variable:0n,assets:0n,liabilities:0n,
   budgetRevenue:0n,budgetExpense:0n,capital:0n,preOpening:0n});
  const groups=new Map<string,Tot>();
  const group=(cc:string,u:string)=>{const k=cc+'|'+u;let g=groups.get(k);if(!g){g=zero();groups.set(k,g);}return g;};
  for(const r of rows.rows) {
   const g=group(r.currency_code,r.unit),debit=BigInt(r.debit),credit=BigInt(r.credit);
   if(r.class==='revenue') g.revenue+=credit-debit;
   if(r.class==='expense') {const v=debit-credit;g.expense+=v;
    if(r.cost_behavior==='direct') g.direct+=v;
    if(r.cost_behavior==='fixed') g.fixed+=v;
    if(r.cost_behavior==='variable') g.variable+=v;}
   if(r.class==='asset') g.assets+=debit-credit;
   if(r.class==='liability') g.liabilities+=credit-debit;
  }
  for(const r of budgets.rows) {
   const g=group(r.currency_code,r.unit),v=BigInt(r.amount);
   if(r.budget_class==='capital') g.capital+=v;
   else if(r.budget_class==='pre-opening') g.preOpening+=v;
   else if(r.class==='revenue') g.budgetRevenue+=v;
   else if(r.class==='expense') g.budgetExpense+=v;
  }
  const consolidated=new Map<string,Tot>();
  for(const [key,g] of groups) {
   const cc=key.split('|')[0]!,total=consolidated.get(cc)??zero();
   for(const k of Object.keys(g) as (keyof Tot)[]) total[k]+=g[k];
   consolidated.set(cc,total);
  }
  const project=(cc:string,u:string,g:Tot)=>{
   const margin=g.revenue-g.variable;
   // Direct costs have no approved fixed/variable classification in this chart.
   const breakEven=g.direct===0n&&g.revenue>0n&&margin>0n?(g.fixed*g.revenue+margin-1n)/margin:null;
   return {currency:cc,unit:u,revenueMinor:g.revenue.toString(),expenseMinor:g.expense.toString(),
    grossProfitMinor:(g.revenue-g.direct).toString(),operatingResultMinor:(g.revenue-g.expense).toString(),
    marginBasisPoints:g.revenue>0n?((g.revenue-g.direct)*10000n/g.revenue).toString():null,
    breakEvenRevenueMinor:breakEven?.toString()??null,assetMovementMinor:g.assets.toString(),liabilityMovementMinor:g.liabilities.toString(),
    budgetRevenueMinor:g.budgetRevenue.toString(),budgetExpenseMinor:g.budgetExpense.toString(),
    revenueVarianceMinor:(g.revenue-g.budgetRevenue).toString(),expenseVarianceMinor:(g.expense-g.budgetExpense).toString(),
    capitalBudgetMinor:g.capital.toString(),preOpeningBudgetMinor:g.preOpening.toString()};
  };
  const items=[...groups].map(([key,g])=>{const [cc,u]=key.split('|');return project(cc!,u!,g);});
  const totals=[...consolidated].map(([cc,g])=>project(cc,'consolidated',g));
  if(items.length>100) throw new ApiError(409,'REPORT_TOO_LARGE','Narrow the report period.');
  await recordSensitiveRead(c,s,'vehicle-ledger-report-read-prepared',items.length,randomUUID());
  return {items,totals,budgetBasis:'fully-contained-periods' as const,breakEvenBasis:'classified-fixed-variable-only' as const};
 });
}
export function vehicleLedgerCsv(report:Awaited<ReturnType<typeof reportVehicleLedger>>) {
 const rows=[...report.items,...report.totals];
 const keys=['currency','unit','revenueMinor','expenseMinor','grossProfitMinor','operatingResultMinor',
  'marginBasisPoints','breakEvenRevenueMinor','assetMovementMinor','liabilityMovementMinor','budgetRevenueMinor',
  'budgetExpenseMinor','revenueVarianceMinor','expenseVarianceMinor','capitalBudgetMinor','preOpeningBudgetMinor'] as const;
 const cell=(value:string|null)=>'"'+(value??'').replaceAll('"','""')+'"';
 return [keys.join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n')+'\r\n';
}
