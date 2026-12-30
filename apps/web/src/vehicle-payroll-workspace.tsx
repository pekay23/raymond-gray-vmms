import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink } from "./site-links";
import { z } from 'zod';
import { request,sitePath } from './api';
import { useStaff } from './workspace';
import { RecordSummary } from './record-presentation';
import { CommandForm,type Field } from './vehicle-admin-workflows';
import { Failure,Loading,PageHeading } from './ui';
import {parseCurrencyAmountToMinorUnits} from './formatting';

const f=(name:string,label:string,type:Field['type']='text',options?:Field['options'],optional=false):Field=>({name,label,type,...(options?{options}:{}),optional});
const opts=(items:string[])=>items.map(v=>[v,v] as const);
const v=(d:FormData,k:string)=>String(d.get(k)??'').trim();
const reason=f('reason','Review reason','textarea'),period=f('periodId','Period UUID'),
 proposal=f('proposalId','Proposal UUID'),basis=f('basis','Evidence or policy reference','textarea');
function payrollPolicyBody(d:FormData){
 const currency=v(d,'currency');
 const exact=(key:string,label:string)=>{
  try {
   const amount=parseCurrencyAmountToMinorUnits(v(d,key),currency);
   if(!/^(0|[1-9][0-9]{0,17})$/.test(amount))throw new RangeError('Amount is too large.');
   return amount;
  } catch(error) { throw new Error(label+' · '+(error instanceof Error?error.message:'Enter a valid currency amount.'),{cause:error}); }
 };
 const base=exact('base','Technician base'),cap=exact('cap','Technician top-up ceiling');
 const optional=(key:string,label:string)=>v(d,key)?exact(key,label):'';
 const techMax=optional('technicianMaxTotal','Technician maximum total'),
  managerBase=optional('managerBase','Manager base'),managerCap=optional('managerCap','Manager top-up ceiling'),
  managerMax=optional('managerMaxTotal','Manager maximum total');
 const checkMax=(label:string,value:string,baseValue:string,capValue:string)=>{
  if(!value)return;
  if(!baseValue||!capValue||BigInt(value)<BigInt(baseValue)||BigInt(value)>BigInt(baseValue)+BigInt(capValue))
   throw new Error(label+' must be at least the base and no more than base plus top-up ceiling.');
 };
 if(Boolean(managerBase)!==Boolean(managerCap))throw new Error('Manager base and top-up ceiling must be supplied together.');
 checkMax('Technician maximum total',techMax,base,cap);
 checkMax('Manager maximum total',managerMax,managerBase,managerCap);
 return {scheme:v(d,'scheme'),basisReference:v(d,'basis'),content:{
  currency:v(d,'currency'),effectiveFrom:v(d,'from'),effectiveUntil:v(d,'until')||null,
  servicingContributionMinor:exact('servicing','Servicing contribution'),repairContributionMinor:exact('repair','Repair contribution'),mixedWorkRule:v(d,'mixed'),
  technicianBaseMinor:base,technicianTopUpCapMinor:cap,...(techMax?{technicianMaxTotalMinor:techMax}:{}),
  managerBaseMinor:managerBase||null,managerTopUpCapMinor:managerCap||null,...(managerMax?{managerMaxTotalMinor:managerMax}:{})}};
}
type Action={title:string;fields:Field[];path:(d:FormData)=>string;body:(d:FormData)=>unknown;cap:string};
export function VehiclePayrollWorkspaceNav({siteId}:{siteId:string}) {
 const q=useQuery({queryKey:['payroll-actions',siteId],queryFn:()=>request(sitePath(siteId)+'/vehicle-payroll/actions',z.object({actions:z.array(z.string())})),retry:false});
 return q.isSuccess?<NavLink className="nav-link" to={'/sites/'+siteId+'/vehicle-payroll'}>Vehicle payroll</NavLink>:null;
}
export function VehiclePayrollWorkspace() {
 const {site}=useStaff(),base=sitePath(site.id)+'/vehicle-payroll',[selected,setSelected]=useState(''),[page,setPage]=useState(0);
 const q=useQuery({queryKey:['payroll-actions',site.id],queryFn:()=>request(base+'/actions',z.object({actions:z.array(z.string())})),retry:false});
 const records=useQuery({queryKey:['payroll-workspace',site.id,page],queryFn:()=>request(base+'/workspace?page='+page,z.record(z.string(),z.array(z.record(z.string(),z.unknown())))),retry:false});
 const simple=(suffix:string)=>()=>base+'/'+suffix;
 const keyed=(prefix:string,key:string,suffix:string)=>(d:FormData)=>base+'/'+prefix+'/'+encodeURIComponent(v(d,key))+'/'+suffix;
 const why=(d:FormData)=>({reason:v(d,'reason')});
 const actions:Action[]=[
  {title:'Propose payroll policy',cap:'payroll.policy.prepare',fields:[f('scheme','Scheme','select',opts(['mobile-collective','workshop'])),
   {...f('currency','Currency code'),initial:'GHS'},f('from','Effective from','date'),f('until','Effective until','date',undefined,true),
   f('servicing','Servicing contribution in selected currency','text'),f('repair','Repair contribution in selected currency','text'),
   f('mixed','Mixed work rule','select',opts(['excluded','servicing','repair'])),
   f('base','Technician base in selected currency','text'),f('cap','Technician top-up ceiling in selected currency','text'),
   f('technicianMaxTotal','Technician maximum total in selected currency','text',undefined,true),
   f('managerBase','Manager base in selected currency','text',undefined,true),f('managerCap','Manager top-up ceiling in selected currency','text',undefined,true),
   f('managerMaxTotal','Manager maximum total in selected currency','text',undefined,true),basis],
   path:simple('policy-proposals'),body:payrollPolicyBody},
  {title:'Approve payroll policy',cap:'payroll.policy.approve',fields:[proposal,reason],path:keyed('policy-proposals','proposalId','approval'),body:why},
  {title:'Prepare payroll period',cap:'payroll.period.prepare',fields:[f('scheme','Scheme','select',opts(['mobile-collective','workshop'])),
   f('policyRevisionId','Approved policy revision UUID'),f('start','Start date','date'),f('end','End date (exclusive)','date'),reason],
   path:simple('periods'),body:d=>({scheme:v(d,'scheme'),policyRevisionId:v(d,'policyRevisionId'),periodStart:v(d,'start'),periodEnd:v(d,'end'),...why(d)})},
  {title:'Propose roster member',cap:'payroll.roster.prepare',fields:[period,f('employeeId','Employee UUID'),
   f('eligibilityClass','Role','select',opts(['technician','manager'])),f('from','Eligible from','date'),
   f('until','Eligible until (exclusive)','date',undefined,true),basis],path:simple('roster-proposals'),
   body:d=>({periodId:v(d,'periodId'),employeeId:v(d,'employeeId'),eligibilityClass:v(d,'eligibilityClass'),
    eligibleFrom:v(d,'from'),eligibleUntil:v(d,'until')||null,basisReference:v(d,'basis')})},
  {title:'Approve roster member',cap:'payroll.roster.approve',fields:[proposal,reason],path:keyed('roster-proposals','proposalId','approval'),body:why},
  {title:'Propose job contribution',cap:'payroll.contribution.prepare',fields:[period,f('workOrderId','Work order UUID'),
   f('classification','Classification','select',opts(['servicing','repair','mixed','excluded'])),
   f('ownership','Work ownership','select',opts(['rg','partner'])),f('revision','Expected revision, 0 for new','number'),basis],
   path:simple('contributions'),body:d=>({periodId:v(d,'periodId'),workOrderId:v(d,'workOrderId'),classification:v(d,'classification'),
    ownership:v(d,'ownership'),expectedRevision:Number(v(d,'revision')),basis:v(d,'basis')})},
  {title:'Approve job contribution',cap:'payroll.contribution.approve',fields:[proposal,reason],path:keyed('contributions','proposalId','approval'),body:why},
  {title:'Propose refund adjustment',cap:'payroll.contribution.prepare',fields:[period,f('contributionId','Original contribution UUID'),
   f('refundId','Verified refund UUID'),f('amount','Amount in minor units','number'),basis],path:simple('adjustments'),
   body:d=>({periodId:v(d,'periodId'),contributionId:v(d,'contributionId'),refundId:v(d,'refundId'),amountMinor:v(d,'amount'),basis:v(d,'basis')})},
  {title:'Approve refund adjustment',cap:'payroll.contribution.approve',fields:[proposal,reason],path:keyed('adjustments','proposalId','approval'),body:why},
  {title:'Prepare payroll calculation',cap:'payroll.calculation.prepare',fields:[period,f('deductions','Deductions JSON — employeeId, minor and basis per roster member','textarea'),reason],
   path:keyed('periods','periodId','calculations'),body:d=>({deductions:JSON.parse(v(d,'deductions')), ...why(d)})},
  {title:'Approve period and statements',cap:'payroll.period.approve',fields:[period,reason],path:keyed('periods','periodId','approval'),body:why},
  {title:'Lock approved period',cap:'payroll.period.lock',fields:[period,reason],path:keyed('periods','periodId','lock'),body:why},
  {title:'Post payroll liabilities',cap:'payroll.payable.post',fields:[period,reason],path:keyed('periods','periodId','payables'),body:why},
 ];
 const allowed=actions.filter(a=>q.data?.actions.includes(a.cap)),active=allowed.find(a=>a.title===selected);
 return <><PageHeading eyebrow="Private vehicle finance" title="Vehicle payroll">Prepare and independently approve policies, rosters, contributions and calculations. Posting records liabilities and does not send payments.</PageHeading>
 {q.isPending?<Loading label="Checking payroll access"/>:q.isError?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
 <section className="panel mb-4 space-y-3 p-5"><h2 className="section-title">Review payroll records</h2>
 <p>Inspect the source, amounts and basis before approving. Each category shows up to ten records per page.</p>
 {records.isPending?<Loading label="Loading payroll records"/>:records.isError?<Failure error={records.error} retry={()=>void records.refetch()}/>:
 Object.entries(records.data).map(([kind,rows])=><details key={kind}><summary className="cursor-pointer font-medium">{kind} · {rows.length}</summary>
 {rows.length?rows.map((row,i)=><article key={String(row.id??i)} className="my-2 rounded border p-3"><RecordSummary value={row}/></article>):<p>No records on this page.</p>}</details>)}
 <div className="flex gap-3"><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button>
 <button disabled={records.isFetching||!records.data||!Object.values(records.data).some(rows=>rows.length===10)} onClick={()=>setPage(p=>p+1)}>Next</button><span>Page {page+1}</span></div>
 </section>
 <label className="panel grid gap-2 p-5">Payroll action
 <select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Select an action</option>
 {allowed.map(a=><option key={a.title} value={a.title}>{a.title}</option>)}</select></label>
 <p className="mt-3">You can also create policy proposals in <NavLink to={'/sites/'+site.id+'/csv-import'}>CSV and manual entry</NavLink> if you have import access. Keep returned IDs for subsequent reviews.</p>
 {active&&<CommandForm key={active.title} title={active.title} path={active.path} fields={active.fields} build={active.body}>
  {active.title==='Propose payroll policy'&&<p className="text-sm">Optional maximum totals include base pay. Leave blank to use base plus the top-up ceiling. A proposal takes effect only after independent approval for its effective dates.</p>}
 </CommandForm>}
 </>}</>;
}
