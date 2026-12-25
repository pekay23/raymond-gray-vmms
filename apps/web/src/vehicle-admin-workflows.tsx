import { useRef,useState,type FormEvent } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { z } from 'zod';
import { request,sitePath } from './api';
import { Button,Empty,Failure,Loading,PageHeading,useOnline,useToast } from './ui';
import { useStaff } from './workspace';

const id=z.string().uuid();
type Option=readonly [string,string];
export type Field={name:string;label:string;type?:'text'|'date'|'datetime-local'|'number'|'select'|'textarea'|'checkbox';
 options?:readonly Option[];optional?:boolean;initial?:string};
const f=(name:string,label:string,type:Field['type']='text',options?:readonly Option[],optional=false):Field=>
 ({name,label,type,...(options?{options}:{}),optional});
const options=(values:readonly string[]):Option[]=>values.map(v=>[v,v.replaceAll('-',' ')]);
const units=['workshop','mobile','roadside-recovery','partner','parts','industrial','corporate'] as const;
const unitOptions=options(units);
const reason=f('reason','Reason','textarea');
const s=(d:FormData,k:string)=>String(d.get(k)??'').trim();
const n=(d:FormData,k:string)=>Number(s(d,k));
const nullable=(d:FormData,k:string)=>s(d,k)||null;
const opt=(value:string,label=value):Option=>[value,label];
function Details({value}:{value:unknown}) {
 if(Array.isArray(value))return <ul className="ml-4 list-disc">{value.map((v,i)=><li key={i}><Details value={v}/></li>)}</ul>;
 if(value!==null&&typeof value==='object')return <dl className="ml-3 grid gap-1">{Object.entries(value).map(([k,v])=><div key={k}>
  <dt className="text-xs font-medium text-zinc-600">{k.replace(/([A-Z])/g,' $1')}</dt><dd><Details value={v}/></dd></div>)}</dl>;
 return <span>{value==null?'Not recorded':String(value)}</span>;
}

function Fields({fields}:{fields:Field[]}) {
 return <div className="grid gap-4 md:grid-cols-2">{fields.map(x=><label key={x.name} className="space-y-1 text-sm font-medium">
  <span>{x.label}{x.optional?' (optional)':''}</span>
  {x.type==='select'?<select name={x.name} required={!x.optional} defaultValue={x.initial??''}>
    <option value="">{x.optional?'None':'Select an option'}</option>
    {x.options?.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>:
   x.type==='textarea'?<textarea name={x.name} required={!x.optional} maxLength={500}/>:
   <input name={x.name} type={x.type??'text'} required={!x.optional} defaultValue={x.initial??''}
    {...(x.type==='number'?{min:0,step:1}:{})} maxLength={500}/>}
 </label>)}</div>;
}
export function CommandForm({title,path,fields,build,children}:{title:string;path:string|((d:FormData)=>string);fields:Field[];
 build:(d:FormData,key:string)=>unknown;children?:React.ReactNode}) {
 const cache=useQueryClient(),notify=useToast(),online=useOnline();
 const attempt=useRef<{fingerprint:string;key:string}|null>(null);
 const formRef=useRef<HTMLFormElement>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null),[saved,setSaved]=useState<unknown>(null);
 async function submit(e:FormEvent<HTMLFormElement>) {
  e.preventDefault();if(busy||!online)return;
  const form=e.currentTarget,d=new FormData(form),fingerprint=JSON.stringify([...d.entries()]);
  if(!attempt.current||attempt.current.fingerprint!==fingerprint)attempt.current={fingerprint,key:crypto.randomUUID()};
  const key=attempt.current.key;
  setBusy(true);setError(null);
  try {
   const response=await request(typeof path==='function'?path(d):path,z.record(z.string(),z.unknown()),{method:'POST',commandId:key,body:build(d,key)});
   setSaved(response);
   attempt.current=null;form.reset();notify('Record saved.');void cache.invalidateQueries();
  } catch(err){setError(err);} finally {setBusy(false);}
 }
 return <form ref={formRef} className="panel mt-4 space-y-4 p-5" onSubmit={submit}>
  <h2 className="section-title">{title}</h2><Fields fields={fields}/>{children}
  {error!=null&&<Failure error={error} retry={()=>formRef.current?.requestSubmit()}/>}
  {saved!=null&&<pre role="status" className="overflow-auto text-sm">{JSON.stringify(saved,null,2)}</pre>}
  <Button disabled={busy||!online} type="submit">{busy?'Saving…':'Save'}</Button>
 </form>;
}
function Choice({label,values,value,onChange}:{label:string;values:Option[];value:string;onChange:(v:string)=>void}) {
 return <label className="block space-y-1 text-sm font-medium"><span>{label}</span>
  <select value={value} onChange={e=>onChange(e.target.value)}><option value="">Select an action</option>
   {values.map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>;
}
function useSitePath(){const {site,session}=useStaff();return {site,session,path:sitePath(site.id)};}
const hrSchema=z.object({
 requests:z.array(z.object({id,subjectId:id,kind:z.string(),payload:z.object({content:z.record(z.string(),z.unknown()),reason:z.string()}),
  decision:z.enum(['approved','declined']).nullable()})),
 profiles:z.array(z.object({subjectId:id,employmentClass:z.string(),employmentStart:z.string(),employmentEnd:z.string().nullable(),
  payrollStart:z.string().nullable(),displayJobTitle:z.string().nullable(),revision:z.number()})),
 attendance:z.array(z.object({id,kind:z.enum(['in','out']),occurred_at:z.string()})),actions:z.array(z.string()),
});
export function VehicleHr() {
 const {site,path,session}=useSitePath(),[subject,setSubject]=useState(''),[selected,setSelected]=useState('');
 const base=path+'/vehicle-hr';
 const data=useQuery({queryKey:['vehicle-hr',site.id,subject],queryFn:()=>request(base+(subject?'?subjectId='+encodeURIComponent(subject):''),hrSchema),retry:false});
 const [mode,setMode]=useState('leave');
 const actions=data.data?.actions??[];
 const can=(cap:string)=>actions.includes(cap);
 const fields:Record<string,Field[]>={
  profile:[f('subjectId','Employee ID'),f('employmentClass','Employment class','select',options(['permanent','casual','partner-affiliated','independent'])),
   f('employmentStart','Employment start','date'),f('employmentEnd','Employment end','date',undefined,true),
   f('payrollStart','Payroll commencement','date',undefined,true),f('displayJobTitle','Job title','text',undefined,true),
   f('expectedRevision','Current profile revision, or 0 for new','number'),reason],
  entitlement:[f('subjectId','Employee ID'),f('leaveType','Leave type','select',options(['annual','sick','unpaid','other'])),
   f('startsOn','Period start','date'),f('endsOn','Period end','date'),f('halfDays','Entitlement in half-days','number'),
   f('policyReference','Approved policy reference'),reason],
  leave:[f('subjectId','Employee ID, leave blank for yourself','text',undefined,true),f('leaveType','Leave type','select',options(['annual','sick','unpaid','other'])),
   f('startsOn','First day','date'),f('endsOn','Last day','date'),f('halfDays','Requested half-days','number'),reason],
  'attendance-correction':[f('subjectId','Employee ID, leave blank for yourself','text',undefined,true),f('eventId','Attendance event ID'),
   f('correctedAt','Corrected time with timezone'),reason],
 };
 const modes=[opt('leave','Request leave'),opt('attendance-correction','Request attendance correction'),
  ...(can('hr.record.prepare')?[opt('profile','Propose employment profile'),opt('entitlement','Propose leave entitlement')]:[])];
 const current=data.data?.requests.find(r=>r.id===selected);
 return <><PageHeading eyebrow="Private vehicle HR" title="Employment and attendance">Manage your attendance and leave. Authorised reviewers can approve employment records and corrections.</PageHeading>
  {data.isPending?<Loading label="Loading HR records"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   <section className="panel p-5"><h2 className="section-title">Employment profiles</h2>
    {data.data.profiles.length?data.data.profiles.map(p=><p className="mt-2" key={p.subjectId}>{p.subjectId} · {p.employmentClass} · revision {p.revision}</p>):<Empty title="No profiles">An authorised HR reviewer must approve a profile.</Empty>}
   </section>
   {can('hr.attendance.review')&&<form className="panel mt-4 space-y-3 p-5" onSubmit={e=>{e.preventDefault();setSubject(s(new FormData(e.currentTarget),'subjectId'));}}>
    <h2 className="section-title">Review attendance</h2><Fields fields={[f('subjectId','Employee ID')]}/><Button>Load attendance</Button>
    <Button type="button" variant="secondary" onClick={()=>setSubject('')}>Return to my attendance</Button>
   </form>}
   <section className="panel mt-4 p-5"><h2 className="section-title">Attendance history</h2>
    {data.data.attendance.length?data.data.attendance.map(e=><p className="mt-2" key={e.id}>{e.kind} · {new Date(e.occurred_at).toLocaleString()} · {e.id}</p>):<Empty title="No attendance events">Clock events appear here.</Empty>}
   </section>
   {!subject&&<CommandForm title="Record attendance" path={base+'/attendance'} fields={[f('kind','Event','select',options(['in','out']))]} build={d=>({kind:s(d,'kind')})}/>}
   <section className="panel mt-4 space-y-3 p-5"><h2 className="section-title">HR request</h2>
    <Choice label="Request type" values={modes} value={mode} onChange={setMode}/></section>
   <CommandForm key={mode} title="Prepare request" path={base+'/requests'} fields={fields[mode]!} build={d=>{
    const content=mode==='profile'?{employmentClass:s(d,'employmentClass'),employmentStart:s(d,'employmentStart'),
     employmentEnd:nullable(d,'employmentEnd'),payrollStart:nullable(d,'payrollStart'),displayJobTitle:nullable(d,'displayJobTitle'),expectedRevision:n(d,'expectedRevision')}:
     mode==='entitlement'?{leaveType:s(d,'leaveType'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),halfDays:n(d,'halfDays'),policyReference:s(d,'policyReference')}:
     mode==='leave'?{leaveType:s(d,'leaveType'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),halfDays:n(d,'halfDays')}:
     {eventId:s(d,'eventId'),correctedAt:s(d,'correctedAt')};
    return {kind:mode,subjectId:s(d,'subjectId')||session.user.id,content,reason:s(d,'reason')};
   }}/>
   <section className="panel mt-4 p-5"><h2 className="section-title">Requests</h2>
    {data.data.requests.length?data.data.requests.map(r=><article key={r.id} className="border-t py-3">
     <strong>{r.kind}</strong><p>{r.subjectId} · {r.decision??'Awaiting review'}</p>
     <p className="text-sm">{r.payload.reason}</p>
     <details className="mt-2"><summary className="cursor-pointer">Review request details</summary><Details value={r.payload.content}/></details>
     {!r.decision&&can(r.kind==='leave'?'hr.leave.review':r.kind==='attendance-correction'?'hr.attendance.review':'hr.record.approve')&&
      <Button variant="secondary" onClick={()=>setSelected(r.id)}>Review</Button>}
    </article>):<Empty title="No requests">Requests will appear here.</Empty>}
   </section>
   {current&&!current.decision&&<CommandForm key={current.id} title="Review request" path={base+'/requests/'+current.id+'/decision'}
    fields={[f('decision','Decision','select',options(['approved','declined'])),reason]} build={d=>({decision:s(d,'decision'),reason:s(d,'reason')})}/>}
   {can('hr.document.manage')&&<CommandForm title="Record restricted document reference" path={base+'/documents'}
    fields={[f('subjectId','Employee ID'),f('category','Category','select',options(['employment','qualification','leave','other'])),f('restrictedReference','Restricted repository reference')]}
    build={d=>({subjectId:s(d,'subjectId'),category:s(d,'category'),restrictedReference:s(d,'restrictedReference')})}/>}
   {can('hr.document.read')&&<HrDocuments base={base}/>}
  </>}
 </>;
}
function HrDocuments({base}:{base:string}) {
 const [subject,setSubject]=useState('');
 const q=useQuery({queryKey:['hr-documents',base,subject],enabled:!!subject,
  queryFn:()=>request(base+'/documents?subjectId='+encodeURIComponent(subject),z.object({items:z.array(z.object({id,category:z.string(),restrictedReference:z.string()}))})),retry:false});
 return <section className="panel mt-4 space-y-3 p-5"><h2 className="section-title">Restricted references</h2>
  <form onSubmit={e=>{e.preventDefault();setSubject(s(new FormData(e.currentTarget),'subjectId'));}}>
   <Fields fields={[f('subjectId','Employee ID')]}/><Button>Load references</Button></form>
  {q.isFetching?<Loading label="Loading references"/>:q.isError?<Failure error={q.error} retry={()=>void q.refetch()}/>:q.data?.items.map(r=><p key={r.id}>{r.category} · {r.restrictedReference}</p>)}
 </section>;
}
const refundSchema=z.object({
 items:z.array(z.object({id,paymentId:id,allocationId:id.nullable(),amountMinor:z.string(),currency:z.string(),
  reasonKind:z.string(),accountingDate:z.string(),state:z.enum(['proposed','approved','verified'])})),
 policies:z.array(z.object({id,currency:z.string(),maxMinor:z.string(),allowedReasons:z.array(z.string()),
  effectiveFrom:z.string(),effectiveUntil:z.string().nullable(),approved:z.boolean()})),actions:z.array(z.string()),
});
const refundKinds=['full-reversal','partial-refund','overpayment','duplicate-payment','cancelled-service','dispute-correction'];
export function VehicleFinanceWorkflowsNav({siteId}:{siteId:string}) {
 const base=sitePath(siteId);
 const refunds=useQuery({queryKey:['vehicle-refunds',siteId],queryFn:()=>request(base+'/vehicle-billing/refunds',refundSchema),retry:false});
 const ledger=useQuery({queryKey:['vehicle-ledger',siteId],queryFn:()=>request(base+'/vehicle-management-ledger',ledgerSchema),retry:false});
 return <>{refunds.isSuccess&&<NavLink className="nav-link" to={'/sites/'+siteId+'/vehicle-refunds'}>Refunds and corrections</NavLink>}
  {ledger.isSuccess&&<NavLink className="nav-link" to={'/sites/'+siteId+'/management-ledger'}>Management ledger</NavLink>}</>;
}
export function VehicleRefunds() {
 const {site,path}=useSitePath(),base=path+'/vehicle-billing';
 const data=useQuery({queryKey:['vehicle-refunds',site.id],queryFn:()=>request(base+'/refunds',refundSchema),retry:false});
 const [mode,setMode]=useState(''),[selected,setSelected]=useState('');
 const actions=data.data?.actions??[],can=(cap:string)=>actions.includes(cap);
 const modes:Option[]=[
  ...(can('refund.policy.propose')?[opt('policy','Propose refund policy')]:[]),
  ...(can('refund.policy.approve')?[opt('policy-approve','Approve policy')]:[]),
  ...(can('finance.period.close')?[opt('close','Close accounting period')]:[]),
  ...(can('refund.propose')?[opt('propose','Propose refund')]:[]),
  ...(can('refund.approve')?[opt('approve','Approve refund')]:[]),
  ...(can('refund.verify')?[opt('verify','Verify external refund')]:[]),
 ];
 const policies=data.data?.policies??[],items=data.data?.items??[];
 const selectedItem=items.find(r=>r.id===selected);
 const policyChoices=policies.filter(p=>mode==='policy-approve'?!p.approved:p.approved).map(p=>opt(p.id,p.currency+' · '+p.id));
 const refundChoices=items.filter(r=>r.state===(mode==='approve'?'proposed':'approved')).map(r=>opt(r.id,r.currency+' '+r.amountMinor+' · '+r.id));
 const modeFields:Record<string,Field[]>={
  policy:[f('currency','Currency'),f('maxMinor','Maximum refund in minor units','number'),
   ...refundKinds.map(k=>f(k,k,'checkbox',undefined,true)),f('taxReference','Approved tax treatment reference'),
   f('recipientRuleReference','Recipient verification rule'),f('effectiveFrom','Effective from','date'),
   f('effectiveUntil','Effective until','date',undefined,true),reason],
  'policy-approve':[f('target','Policy','select',policyChoices),f('reference','Approval reference')],
  close:[f('startsOn','Period start','date'),f('endsOn','Period end','date'),reason],
  propose:[f('policyId','Approved policy','select',policyChoices),f('paymentId','Verified payment ID'),
   f('allocationId','Allocation ID for an invoice refund','text',undefined,true),f('amountMinor','Amount in minor units','number'),
   f('currency','Currency'),f('reasonKind','Correction type','select',options(refundKinds)),f('accountingDate','Accounting date','date'),
   f('recipientPartyId','Original payer ID'),f('recipientEvidenceId','Accepted recipient evidence ID'),reason],
  approve:[f('target','Refund','select',refundChoices),f('evidenceId','Accepted approval evidence ID'),reason],
  verify:[f('target','Refund','select',refundChoices),f('externalReference','External refund reference'),
   f('evidenceId','Accepted payment verification evidence ID'),
   f('originalRouteVerified','Original payment route verified','checkbox'),f('creditReference','Credit note reference for allocated refund','text',undefined,true),
   f('creditEvidence','Separate accepted credit note evidence ID','text',undefined,true),reason],
 };
 const endpoints:Record<string,string>={policy:'/refund-policy-proposals',close:'/closed-periods',propose:'/refund-proposals'};
 // Approval and verification select their target in a separate control so the path remains fixed for retries.
 return <><PageHeading eyebrow="Vehicle finance" title="Refunds and corrections">Record approved external corrections and credit notes. These actions do not move money.</PageHeading>
  {data.isPending?<Loading label="Loading corrections"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   <section className="panel p-5"><h2 className="section-title">Refund policies</h2>
    {policies.length?policies.map(p=><p key={p.id} className="mt-2">{p.currency} · {p.maxMinor} minor units · {p.approved?'Approved':'Awaiting approval'} · {p.id}</p>):
     <Empty title="No policies">An independently approved policy is required.</Empty>}</section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Corrections</h2>
    {items.length?items.map(r=><p className="mt-2" key={r.id}>{r.reasonKind} · {r.currency} {r.amountMinor} · {r.state} · {r.id}</p>):
     <Empty title="No corrections">Proposed corrections will appear here.</Empty>}</section>
   {modes.length>0&&<section className="panel mt-4 p-5"><Choice label="Correction action" values={modes} value={mode} onChange={v=>{setMode(v);setSelected('');}}/></section>}
   {['policy-approve','approve','verify'].includes(mode)&&<section className="panel mt-4 p-5">
    <Choice label="Record to review" values={mode==='policy-approve'?policyChoices:refundChoices} value={selected} onChange={setSelected}/></section>}
   {mode&&modeFields[mode]&&(!['policy-approve','approve','verify'].includes(mode)||selected)&&
    <CommandForm key={mode+selected} title="Complete selected action" path={base+(endpoints[mode]??(
     mode==='policy-approve'?'/refund-policy-proposals/'+selected+'/approval':'/refund-proposals/'+selected+(mode==='approve'?'/approval':'/verification')))}
     fields={modeFields[mode]!.filter(x=>x.name!=='target')} build={(d,key)=>{
      if(mode==='policy')return {id:key,currency:s(d,'currency'),maxMinor:s(d,'maxMinor'),allowedReasons:refundKinds.filter(k=>d.has(k)),
       taxReference:s(d,'taxReference'),recipientRuleReference:s(d,'recipientRuleReference'),effectiveFrom:s(d,'effectiveFrom'),
       effectiveUntil:nullable(d,'effectiveUntil'),reason:s(d,'reason')};
      if(mode==='policy-approve')return {reference:s(d,'reference')};
      if(mode==='close')return {id:key,startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),reason:s(d,'reason')};
      if(mode==='propose')return {id:key,policyId:s(d,'policyId'),paymentId:s(d,'paymentId'),allocationId:nullable(d,'allocationId'),
       amountMinor:s(d,'amountMinor'),currency:s(d,'currency'),reasonKind:s(d,'reasonKind'),accountingDate:s(d,'accountingDate'),
       recipientPartyId:s(d,'recipientPartyId'),recipientEvidenceId:s(d,'recipientEvidenceId'),reason:s(d,'reason')};
      if(mode==='approve')return {evidenceId:s(d,'evidenceId'),reason:s(d,'reason')};
      return {id:key,externalReference:s(d,'externalReference'),evidenceId:s(d,'evidenceId'),originalRouteVerified:d.has('originalRouteVerified'),
       creditNote:selectedItem?.allocationId?{id:key,reference:s(d,'creditReference'),evidenceId:s(d,'creditEvidence')}:null,reason:s(d,'reason')};
     }}/>}
  </>}
 </>;
}
const ledgerSchema=z.object({
 requests:z.array(z.object({id,kind:z.enum(['account','journal','allocation','budget']),
  payload:z.object({content:z.record(z.string(),z.unknown()),reason:z.string()}),approved:z.boolean().nullable()})),
 accounts:z.array(z.object({id,code:z.string(),class:z.string(),costBehavior:z.string().nullable()})),actions:z.array(z.string()),
});
const summaryFields=['revenueMinor','expenseMinor','grossProfitMinor','operatingResultMinor','marginBasisPoints',
 'breakEvenRevenueMinor','assetMovementMinor','liabilityMovementMinor','budgetRevenueMinor','budgetExpenseMinor',
 'revenueVarianceMinor','expenseVarianceMinor','capitalBudgetMinor','preOpeningBudgetMinor'] as const;
const summary=z.object({currency:z.string(),unit:z.string()}).catchall(z.string().nullable());
const reportSchema=z.object({items:z.array(summary),totals:z.array(summary)});
function JournalLines({accounts}:{accounts:Option[]}) {
 const [count,setCount]=useState(2);
 return <fieldset className="space-y-4"><legend className="font-semibold">Journal lines</legend>
  {Array.from({length:count},(_,i)=><div className="rounded border p-3" key={i}>
   <h3 className="mb-2 font-medium">Line {i+1}</h3>
   <Fields fields={[f('account'+i,'Account','select',accounts),f('unit'+i,'Unit','select',unitOptions),
    f('debit'+i,'Debit in minor units','number',undefined,true),f('credit'+i,'Credit in minor units','number',undefined,true)]}/>
  </div>)}
  <div className="flex gap-2"><Button type="button" variant="secondary" disabled={count>=100} onClick={()=>setCount(v=>v+1)}>Add line</Button>
   <Button type="button" variant="secondary" disabled={count<=2} onClick={()=>setCount(v=>v-1)}>Remove last line</Button></div>
 </fieldset>;
}
export function VehicleManagementLedger() {
 const {site,path}=useSitePath(),base=path+'/vehicle-management-ledger';
 const data=useQuery({queryKey:['vehicle-ledger',site.id],queryFn:()=>request(base,ledgerSchema),retry:false});
 const [mode,setMode]=useState(''),[selected,setSelected]=useState(''),[lineCount,setLineCount]=useState(2);
 const [reportQuery,setReportQuery]=useState('');
 const report=useQuery({queryKey:['vehicle-ledger-report',site.id,reportQuery],enabled:!!reportQuery,
  queryFn:()=>request(base+'/report?'+reportQuery,reportSchema),retry:false});
 const actions=data.data?.actions??[],accounts=data.data?.accounts??[];
 const accountOptions=accounts.map(a=>opt(a.id,a.code+' · '+a.class));
 const modes:Option[]=[opt('account','Propose account'),opt('journal','Propose journal'),opt('allocation','Allocate shared expense'),opt('budget','Propose budget')];
 const fields:Record<string,Field[]>={
  account:[f('code','Account code'),f('class','Account class','select',options(['asset','liability','equity','revenue','expense'])),
   f('costBehavior','Expense behaviour','select',options(['fixed','variable','direct']),true),reason],
  journal:[f('postingDate','Posting date','date'),f('currency','Currency'),
   f('sourceKind','Source type','select',options(['invoice','payment','external-expense','credit-note','refund-payment'])),
   f('sourceId','Source record ID'),reason],
  allocation:[f('postingDate','Posting date','date'),f('sourceJournalId','Corporate expense journal ID'),
   ...units.filter(u=>u!=='corporate').map(u=>f('weight-'+u,u+' allocation weight in basis points','number',undefined,true)),reason],
  budget:[f('unit','Unit','select',unitOptions),f('accountId','Account','select',accountOptions),
   f('startsOn','Period start','date'),f('endsOn','Period end','date'),f('currency','Currency'),
   f('amountMinor','Budget in minor units','number'),f('budgetClass','Budget class','select',options(['capital','pre-opening','fixed','variable'])),reason],
 };
 const pending=(data.data?.requests??[]).filter(r=>r.approved===null);
 return <><PageHeading eyebrow="Vehicle finance" title="Management ledger">Review source-linked journals, allocate shared costs once and report by unit.</PageHeading>
  {data.isPending?<Loading label="Loading ledger"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   <section className="panel space-y-4 p-5"><h2 className="section-title">Period report</h2>
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget),q=new URLSearchParams();
     for(const k of ['startsOn','endsOn','unit'])if(s(d,k))q.set(k,s(d,k));setReportQuery(q.toString());}}>
     <Fields fields={[f('startsOn','Start date','date'),f('endsOn','End date','date'),f('unit','Unit','select',unitOptions,true)]}/>
     <Button>Run report</Button></form>
    {report.isFetching?<Loading label="Preparing report"/>:report.isError?<Failure error={report.error} retry={()=>void report.refetch()}/>:report.data&&<>
     <a className="button button-secondary" href={'/api/v1'+base+'/export?'+reportQuery}>Export CSV</a>
     {[...report.data.items,...report.data.totals].map((r,i)=><article className="border-t pt-3" key={r.currency+r.unit+i}>
      <h3 className="font-semibold">{r.unit} · {r.currency}</h3>
      <dl className="grid gap-2 sm:grid-cols-2">{summaryFields.map(k=><div key={k}><dt className="text-sm">{k.replace(/([A-Z])/g,' $1')}</dt>
       <dd>{r[k]??'Unavailable'}</dd></div>)}</dl></article>)}
     <p className="text-sm">Amounts are in minor units. Break-even requires classified fixed and variable costs.</p>
    </>}
   </section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Approved accounts</h2>
    {accounts.length?accounts.map(a=><p key={a.id}>{a.code} · {a.class} · {a.id}</p>):<Empty title="No accounts">Propose and independently approve accounts first.</Empty>}</section>
   {actions.includes('finance.management.prepare')&&<>
    <section className="panel mt-4 p-5"><Choice label="Proposal type" values={modes} value={mode} onChange={v=>{setMode(v);setLineCount(2);}}/></section>
    {mode&&fields[mode]&&<CommandForm key={mode} title="Prepare ledger proposal" path={base+'/requests'} fields={fields[mode]!}
     build={d=>{
      const common={reason:s(d,'reason')};
      const content=mode==='account'?{code:s(d,'code'),class:s(d,'class'),costBehavior:nullable(d,'costBehavior')}:
       mode==='journal'?{postingDate:s(d,'postingDate'),currency:s(d,'currency'),sourceKind:s(d,'sourceKind'),sourceId:s(d,'sourceId'),
        lines:Array.from({length:100},(_,i)=>i).filter(i=>d.has('account'+i)).map(i=>({accountId:s(d,'account'+i),unit:s(d,'unit'+i),
         debitMinor:s(d,'debit'+i)||'0',creditMinor:s(d,'credit'+i)||'0'}))}:
       mode==='allocation'?{postingDate:s(d,'postingDate'),sourceJournalId:s(d,'sourceJournalId'),
        targets:units.filter(u=>u!=='corporate'&&n(d,'weight-'+u)>0).map(u=>({unit:u,weight:n(d,'weight-'+u)}))}:
       {unit:s(d,'unit'),accountId:s(d,'accountId'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),
        currency:s(d,'currency'),amountMinor:s(d,'amountMinor'),budgetClass:s(d,'budgetClass')};
      return {kind:mode,content,...common};
     }}>
      {mode==='journal'&&<JournalLines key={lineCount} accounts={accountOptions}/>}
    </CommandForm>}
   </>}
   <section className="panel mt-4 p-5"><h2 className="section-title">Proposals</h2>
    {data.data.requests.length?data.data.requests.map(r=><article className="border-t py-3" key={r.id}>
     <strong>{r.kind}</strong> · {r.approved===null?'Awaiting review':r.approved?'Approved':'Declined'}
     <p>{r.payload.reason} · {r.id}</p>
     <details className="mt-2"><summary className="cursor-pointer">Review proposal details</summary><Details value={r.payload.content}/></details>
     {r.approved===null&&actions.includes('finance.management.approve')&&<Button variant="secondary" onClick={()=>setSelected(r.id)}>Review</Button>}
    </article>):<Empty title="No proposals">Ledger proposals appear here.</Empty>}</section>
   {selected&&pending.some(r=>r.id===selected)&&<CommandForm key={selected} title="Decide ledger proposal"
    path={base+'/requests/'+selected+'/decision'} fields={[f('decision','Decision','select',options(['approve','decline'])),reason]}
    build={d=>({approved:s(d,'decision')==='approve',reason:s(d,'reason')})}/>}
  </>}
 </>;
}
const documentsSchema=z.object({
 requests:z.array(z.object({id,kind:z.enum(['profile','contact','document']),payload:z.object({kind:z.string(),
  content:z.record(z.string(),z.unknown()).optional(),reason:z.string()}),approved:z.boolean().nullable()})),
 artifacts:z.array(z.object({id,sourceKind:z.enum(['invoice','receipt']),sha256:z.string()})),
 intents:z.array(z.object({id,artifactId:id,state:z.string()})),actions:z.array(z.string()),
});
function DocumentLines() {
 const [lines,setLines]=useState(1),[taxes,setTaxes]=useState(0);
 return <><fieldset className="space-y-3"><legend className="font-semibold">Invoice source descriptions</legend>
  <p className="text-sm">Describe every approved source line. Receipts require no lines or taxes.</p>
  {Array.from({length:lines},(_,i)=><Fields key={i} fields={[f('source'+i,'Approved source ID','text',undefined,true),f('description'+i,'Customer-facing description','text',undefined,true)]}/>)}
  <div className="flex gap-2"><Button type="button" variant="secondary" onClick={()=>setLines(v=>Math.min(100,v+1))}>Add source</Button>
   <Button type="button" variant="secondary" onClick={()=>setLines(v=>Math.max(1,v-1))}>Remove source</Button></div></fieldset>
  <fieldset className="space-y-3"><legend className="font-semibold">Approved tax amounts</legend>
   {Array.from({length:taxes},(_,i)=><Fields key={i} fields={[f('taxLabel'+i,'Tax label'),f('taxAmount'+i,'Amount in minor units','number')]}/>)}
   <div className="flex gap-2"><Button type="button" variant="secondary" onClick={()=>setTaxes(v=>Math.min(10,v+1))}>Add tax</Button>
    <Button type="button" variant="secondary" onClick={()=>setTaxes(v=>Math.max(0,v-1))}>Remove tax</Button></div></fieldset></>;
}
export function VehicleFinancialDocuments() {
 const {site,path}=useSitePath(),base=path+'/vehicle-financial-documents';
 const data=useQuery({queryKey:['vehicle-documents',site.id],queryFn:()=>request(base,documentsSchema),retry:false});
 const [mode,setMode]=useState(''),[selected,setSelected]=useState('');
 const actions=data.data?.actions??[],requests=data.data?.requests??[],artifacts=data.data?.artifacts??[];
 const current=requests.find(r=>r.id===selected);
 const modes:Option[]=[
  ...(actions.includes('finance.document.prepare')?[opt('profile','Propose legal document profile'),opt('contact','Propose verified billing contact'),opt('document','Prepare invoice or receipt document')]:[]),
  ...(actions.includes('finance.document.approve')||actions.includes('finance.contact.verify')?[opt('decision','Review document request')]:[]),
  ...(actions.includes('finance.document-send')?[opt('delivery','Request approved document delivery')]:[]),
 ];
 const fields:Record<string,Field[]>={
  profile:[f('legalName','Legal entity name'),f('legalAddress','Legal address'),f('registrationReference','Registration reference'),
   f('currency','Currency'),f('precision','Currency decimal places','number'),f('taxPolicyReference','Approved tax policy reference'),
   f('terms','Payment terms','textarea'),f('senderReference','Approved sender reference','text',undefined,true),reason],
  contact:[f('payerId','Paying party ID'),f('billingName','Billing name'),f('billingAddress','Billing address'),
   f('email','Verified billing email'),f('verificationEvidenceId','Accepted verification evidence ID'),
   f('consentReference','Contact and privacy approval reference'),f('validUntil','Valid until','date'),reason],
  document:[f('sourceKind','Document type','select',options(['invoice','receipt'])),f('sourceId','Issued invoice revision or receipt ID'),
   f('profileId','Approved legal profile','select',requests.filter(r=>r.kind==='profile'&&r.approved).map(r=>opt(r.id))),
   f('contactId','Approved billing contact','select',requests.filter(r=>r.kind==='contact'&&r.approved).map(r=>opt(r.id))),
   f('netMinor','Net amount in minor units','number'),reason],
  decision:[f('approved','Decision','select',options(['approve','decline'])),reason],
  delivery:[f('artifactId','Issued document','select',artifacts.map(a=>opt(a.id,a.sourceKind+' · '+a.id))),reason],
 };
 return <><PageHeading eyebrow="Vehicle finance" title="Financial documents">Prepare reviewed, immutable invoice and receipt documents and request delivery to verified contacts.</PageHeading>
  {data.isPending?<Loading label="Loading financial documents"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   <section className="panel p-5"><h2 className="section-title">Issued documents</h2>
    {artifacts.length?artifacts.map(a=><p key={a.id} className="mt-3">{a.sourceKind} · {a.id} <a className="button button-secondary"
     href={'/api/v1'+base+'/'+a.id+'/pdf'}>Download PDF</a></p>):<Empty title="No issued documents">Approve a document request first.</Empty>}</section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Delivery status</h2>
    {data.data.intents.length?data.data.intents.map(i=><p key={i.id}>{i.artifactId} · {i.state}</p>):
     <Empty title="No delivery requests">Delivery requires an approved sender and verified billing contact.</Empty>}
    <p className="mt-3 text-sm">Queued delivery requires an approved transport. No message is sent from this screen.</p></section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Document requests</h2>
    {requests.map(r=><article key={r.id} className="border-t py-3"><strong>{r.kind}</strong> · {r.approved===null?'Awaiting review':r.approved?'Approved':'Declined'} · {r.id}
     <details><summary className="cursor-pointer">Review details</summary><Details value={r.payload}/></details></article>)}</section>
   {modes.length>0&&<section className="panel mt-4 p-5"><Choice label="Document action" values={modes} value={mode}
    onChange={v=>{setMode(v);setSelected('');}}/></section>}
   {mode==='decision'&&<section className="panel mt-4 p-5"><Choice label="Request to review"
    values={requests.filter(r=>r.approved===null&&actions.includes(r.kind==='contact'?'finance.contact.verify':'finance.document.approve')).map(r=>opt(r.id,r.kind+' · '+r.id))}
    value={selected} onChange={setSelected}/></section>}
   {mode&&fields[mode]&&(mode!=='decision'||current)&&<CommandForm key={mode+selected} title="Complete document action"
    path={base+(mode==='decision'?'/requests/'+selected+'/decision':mode==='delivery'?'/delivery-intents':'/requests')}
    fields={fields[mode]!} build={d=>{
     if(mode==='decision')return {approved:s(d,'approved')==='approve',reason:s(d,'reason')};
     if(mode==='delivery')return {artifactId:s(d,'artifactId'),reason:s(d,'reason')};
     const content=mode==='profile'?{legalName:s(d,'legalName'),legalAddress:s(d,'legalAddress'),registrationReference:s(d,'registrationReference'),
      currency:s(d,'currency'),precision:n(d,'precision'),taxPolicyReference:s(d,'taxPolicyReference'),terms:s(d,'terms'),senderReference:nullable(d,'senderReference')}:
      mode==='contact'?{payerId:s(d,'payerId'),billingName:s(d,'billingName'),billingAddress:s(d,'billingAddress'),email:s(d,'email'),
       verificationEvidenceId:s(d,'verificationEvidenceId'),consentReference:s(d,'consentReference'),validUntil:s(d,'validUntil')}:
      {sourceKind:s(d,'sourceKind'),sourceId:s(d,'sourceId'),profileId:s(d,'profileId'),contactId:s(d,'contactId'),netMinor:s(d,'netMinor'),
       lines:Array.from({length:100},(_,i)=>i).filter(i=>s(d,'source'+i)).map(i=>({sourceId:s(d,'source'+i),description:s(d,'description'+i)})),
       taxes:Array.from({length:10},(_,i)=>i).filter(i=>d.has('taxLabel'+i)).map(i=>({label:s(d,'taxLabel'+i),amountMinor:s(d,'taxAmount'+i)}))};
     return {kind:mode,content,reason:s(d,'reason')};
    }}>{mode==='document'&&<DocumentLines/>}</CommandForm>}
  </>}
 </>;
}
export function VehicleDocumentsNav({siteId}:{siteId:string}) {
 const base=sitePath(siteId);
 const q=useQuery({queryKey:['vehicle-documents',siteId],queryFn:()=>request(base+'/vehicle-financial-documents',documentsSchema),retry:false});
 return q.isSuccess?<NavLink className="nav-link" to={'/sites/'+siteId+'/financial-documents'}>Financial documents</NavLink>:null;
}
const ratesSchema=z.object({items:z.array(z.object({id,payload:z.object({service:z.string(),currency:z.string(),
 effectiveFrom:z.string(),effectiveUntil:z.string().nullable(),attendanceMinor:z.string(),includedMinutes:z.number(),
 hourlyMinor:z.string(),diagnosticMinor:z.string(),approvalSourceReference:z.string()}),approved:z.boolean().nullable(),publicVisible:z.boolean().nullable()})),
 actions:z.array(z.string())});
export function VehicleRatesNav({siteId}:{siteId:string}) {
 const q=useQuery({queryKey:['vehicle-rates',siteId],queryFn:()=>request(sitePath(siteId)+'/vehicle-rates',ratesSchema),retry:false});
 return q.isSuccess?<NavLink className="nav-link" to={'/sites/'+siteId+'/service-rates'}>Service rates</NavLink>:null;
}
export function VehicleRates() {
 const {site,path}=useSitePath(),base=path+'/vehicle-rates';
 const q=useQuery({queryKey:['vehicle-rates',site.id],queryFn:()=>request(base,ratesSchema),retry:false});
 const [selected,setSelected]=useState('');
 const actions=q.data?.actions??[];
 return <><PageHeading eyebrow="Vehicle finance" title="Service rates">Approve effective tariffs and explicitly select which rates may be published.</PageHeading>
  {q.isPending?<Loading label="Loading rates"/>:q.isError?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
   <section className="panel p-5"><h2 className="section-title">Rate proposals</h2>
    {q.data.items.length?q.data.items.map(r=><article key={r.id} className="border-t py-3">
     <strong>{r.payload.service} · {r.payload.currency}</strong><p>{r.approved===null?'Awaiting approval':r.approved?'Approved':'Declined'} · {r.publicVisible?'Published':'Private'}</p>
     <Details value={r.payload}/></article>):<Empty title="No rates">No tariffs are active until independently approved.</Empty>}</section>
   {actions.includes('finance.rate-card.prepare')&&<CommandForm title="Propose tariff" path={base+'/proposals'}
    fields={[f('service','Service','select',options(['routine-service','repair-callout','roadside-callout'])),f('currency','Currency'),
     f('effectiveFrom','Effective from','datetime-local'),f('effectiveUntil','Effective until','datetime-local',undefined,true),
     f('attendanceMinor','Attendance fee in minor units','number'),f('includedMinutes','Included minutes','number'),
     f('hourlyMinor','Additional hourly fee in minor units','number'),f('diagnosticMinor','Diagnostic fee in minor units','number'),
     f('approvalSourceReference','Approved tariff source reference')]}
    build={d=>({service:s(d,'service'),currency:s(d,'currency'),effectiveFrom:new Date(s(d,'effectiveFrom')).toISOString(),
     effectiveUntil:s(d,'effectiveUntil')?new Date(s(d,'effectiveUntil')).toISOString():null,attendanceMinor:s(d,'attendanceMinor'),
     includedMinutes:n(d,'includedMinutes'),hourlyMinor:s(d,'hourlyMinor'),diagnosticMinor:s(d,'diagnosticMinor'),
     approvalSourceReference:s(d,'approvalSourceReference')})}/>}
   {actions.includes('finance.rate-card.approve')&&<section className="panel mt-4 p-5"><Choice label="Proposal to review"
    values={q.data.items.filter(r=>r.approved===null).map(r=>opt(r.id,r.payload.service+' · '+r.id))} value={selected} onChange={setSelected}/></section>}
   {selected&&<CommandForm key={selected} title="Decide tariff" path={base+'/proposals/'+selected+'/decision'}
    fields={[f('approved','Decision','select',options(['approve','decline'])),f('publicVisible','Publish publicly','checkbox',undefined,true),reason]}
    build={d=>({approved:s(d,'approved')==='approve',publicVisible:d.has('publicVisible'),reason:s(d,'reason')})}/>}
  </>}
 </>;
}
