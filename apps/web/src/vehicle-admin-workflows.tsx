import { useRef,useState,type FormEvent } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { Link, NavLink } from "./site-links";
import { currencyMinorUnitDigits,formatCurrencyMinorUnits,parseCurrencyAmountToMinorUnits,formatDateTime,siteDateTimeInputToInstant } from './formatting';
import { currencyAmount } from './finance-form-amount';
import { z } from 'zod';
import { request,sitePath } from './api';
import { Button,Empty,Failure,Loading,PageHeading,useOnline,useToast } from './ui';
import { useStaff } from './workspace';
import { RecordSummary,recordedMoney,isInternalId } from './record-presentation';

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
 return <RecordSummary value={value}/>;
}

function Fields({fields}:{fields:Field[]}) {
 return <div className="grid gap-4 md:grid-cols-2">{fields.map(x=><label key={x.name} className="space-y-1 text-sm font-medium">
  <span>{x.label}{x.optional?' (optional)':''}</span>
  {x.type==='select'?<select name={x.name} required={!x.optional} defaultValue={x.initial??''}>
    <option value="">{x.optional?'None':'Select an option'}</option>
    {x.options?.map(([v,label],i)=><option key={v} value={v}>{isInternalId(label)?'Record '+(i+1):label}</option>)}</select>:
   x.type==='textarea'?<textarea name={x.name} required={!x.optional} maxLength={500}/>:
   <input name={x.name} type={x.type??'text'} required={!x.optional} defaultValue={x.initial??''}
    {...(x.type==='number'?{min:0,step:1}:{})} maxLength={500}/>}
 </label>)}</div>;
}
export function CommandForm({title,path,fields,build,children,collapsible=false,submitLabel="Save",onSaved,submitDisabled=false,compact=false}:{title:string;path:string|((d:FormData)=>string);fields:Field[];
 build:(d:FormData,key:string)=>unknown;children?:React.ReactNode;collapsible?:boolean;submitLabel?:string;onSaved?:()=>void;submitDisabled?:boolean;compact?:boolean}) {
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
   attempt.current=null;form.reset();onSaved?.();notify('Record saved.');void cache.invalidateQueries();
  } catch(err){setError(err);} finally {setBusy(false);}
 }
 const form=<form ref={formRef} className={compact?"space-y-3":collapsible?"space-y-4 p-5":"panel mt-4 space-y-4 p-5"} onSubmit={submit}>
  {!collapsible&&!compact&&<h2 className="section-title">{title}</h2>}<Fields fields={fields}/>{children}
  {error!=null&&<Failure error={error} retry={()=>formRef.current?.requestSubmit()}/>}
  {saved!=null&&<div role="status" className="text-sm">Record saved.</div>}
  <Button disabled={busy||!online||submitDisabled} type="submit">{busy?'Saving…':submitLabel}</Button>
 </form>;
 return collapsible?<details className="panel mt-4"><summary className="cursor-pointer px-5 py-4 font-semibold text-zinc-800">{title}</summary>{form}</details>:form;
}
function Choice({label,values,value,onChange}:{label:string;values:Option[];value:string;onChange:(v:string)=>void}) {
 return <label className="block space-y-1 text-sm font-medium"><span>{label}</span>
  <select value={value} onChange={e=>onChange(e.target.value)}><option value="">Select an action</option>
   {values.map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>;
}
function useSitePath(){const {site,session}=useStaff();return {site,session,path:sitePath(site.id)};}
const hrSchema=z.object({
 canReviewSiteAttendance:z.boolean().default(false),originalTimesOnly:z.boolean().default(false),
 requests:z.array(z.object({id,subjectId:id,subjectName:z.string().nullable().optional(),
  requestedByName:z.string().nullable().optional(),decidedByName:z.string().nullable().optional(),kind:z.string(),payload:z.object({content:z.record(z.string(),z.unknown()),reason:z.string()}),
  decision:z.enum(['approved','declined']).nullable()})),
 profiles:z.array(z.object({subjectId:id,displayName:z.string().optional(),employmentClass:z.string(),employmentStart:z.string(),employmentEnd:z.string().nullable(),
  payrollStart:z.string().nullable(),displayJobTitle:z.string().nullable(),revision:z.number()})),
 attendance:z.array(z.object({id,kind:z.enum(['in','out']),occurred_at:z.string()})),
 locationReviews:z.array(z.object({attendanceId:id,occurredAt:z.string(),latitude:z.number(),longitude:z.number(),
  accuracyMetres:z.number(),workContext:z.string().nullable(),workReference:z.string().nullable(),
  decision:z.enum(['verified','unverified']).nullable(),reason:z.string().nullable(),reviewerName:z.string().nullable()})).optional(),
 actions:z.array(z.string()),
});
type AttendanceLocation={latitude:number;longitude:number;accuracyMetres:number;receivedAt:number};
export function AttendanceClock({path,lastKind}:{path:string;lastKind:'in'|'out'|undefined}) {
 const [consent,setConsent]=useState(false),[loc,setLoc]=useState<AttendanceLocation|null>(null);
 const [message,setMessage]=useState(''),[locating,setLocating]=useState(false);
 const [locationKey,setLocationKey]=useState(0);
 const locationAttempt=useRef(0);
 const [workContext,setWorkContext]=useState(''),[workReference,setWorkReference]=useState('');
 const online=useOnline();
 function locate() {
  if(!consent||locating)return;
  if(!window.isSecureContext){setConsent(false);setLoc(null);setMessage('Location requires HTTPS or localhost. Open the secure site in your browser.');return;}
  if(!navigator.geolocation){setConsent(false);setLoc(null);setMessage('This browser does not support location. Try Chrome or Safari.');return;}
  const attempt=++locationAttempt.current;
  setLocating(true);setLoc(null);setMessage('Requesting a precise device location…');setLocationKey(k=>k+1);
  const success=(position:GeolocationPosition)=>{
   if(attempt!==locationAttempt.current)return;
   setLoc({latitude:position.coords.latitude,longitude:position.coords.longitude,
    accuracyMetres:Math.max(1,position.coords.accuracy),receivedAt:Date.now()});
   setLocating(false);setMessage(`Location ready. Device accuracy is about ${Math.round(position.coords.accuracy)} m.`);
   setLocationKey(k=>k+1);
  };
  const failure=(error:GeolocationPositionError)=>{
   if(attempt!==locationAttempt.current)return;
   setLocating(false);setConsent(false);setLoc(null);setLocationKey(k=>k+1);
   const guidance=error.code===1
    ?'Location permission was denied. Allow location for this site in your browser.'
    :error.code===3
     ?'Location timed out. Check Location Services and your Wi-Fi connection, then retry.'
     :'The device location provider is unavailable. Check Wi-Fi and Location Services, then retry.';
   setMessage(guidance+(error.message?` Browser detail: ${error.message.slice(0,180)}`:''));
  };
  navigator.geolocation.getCurrentPosition(success,error=>{
   if(attempt!==locationAttempt.current)return;
   if(error.code===2||error.code===3) {
    setMessage('Precise location was unavailable. Trying an approximate device reading…');
    navigator.geolocation.getCurrentPosition(success,failure,{enableHighAccuracy:false,timeout:15000,maximumAge:0});
   } else failure(error);
  },{enableHighAccuracy:true,timeout:10000,maximumAge:0});
 }
 return <section className="panel mb-4 space-y-3 p-5">
  <h2 className="section-title">My attendance</h2>
  <p className="text-sm">Clock in or out here. The server records the time and your staff account.</p>
  {lastKind!=='in'&&<div className="space-y-2">
   <label className="block text-sm font-medium">Where are you working?
    <select className="mt-1 block w-full" value={workContext} onChange={e=>setWorkContext(e.target.value)}>
     <option value="">Choose a location type</option>
     {['office','workshop','client','pickup','roadside','other'].map(v=><option key={v} value={v}>{v==='pickup'?'Pickup point':v==='roadside'?'Roadside assistance':v==='client'?'Client location':v[0]!.toUpperCase()+v.slice(1)}</option>)}
    </select>
   </label>
   <label className="block text-sm font-medium">Job or visit reference (optional)
    <input className="mt-1 block w-full" value={workReference} maxLength={200} onChange={e=>setWorkReference(e.target.value)}/>
   </label>
  </div>}
  <label className="flex items-start gap-2 text-sm">
   <input type="checkbox" checked={consent} onChange={e=>{setConsent(e.target.checked);if(!e.target.checked){locationAttempt.current++;setLocating(false);setLoc(null);setMessage('Location consent removed.');setLocationKey(k=>k+1);}}}/>
   <span>I agree to share this device’s location for this attendance entry.</span>
  </label>
  <p className="text-sm text-zinc-600">{lastKind==='in'?'Location is optional when clocking out.':'Clocking in requires your location and work context for independent review. Your browser may ask for permission.'}</p>
  <Button type="button" variant="secondary" disabled={!consent||locating||!online} onClick={locate}>
   {locating?'Getting location…':'Request device location'}
  </Button>
  {message&&<p role="status" className="text-sm">{message}</p>}
  <CommandForm key={String(lastKind??'none')+':'+locationKey} title="Attendance clock" path={path} fields={[]}
   compact submitDisabled={locating||(lastKind!=='in'&&(!consent||!loc||!workContext))||(consent&&!loc)}
   submitLabel={lastKind==='in'?'Clock out':'Clock in'}
   onSaved={()=>{setConsent(false);setLoc(null);setWorkContext('');setWorkReference('');setMessage('Attendance recorded.');setLocationKey(k=>k+1);}} build={()=>{
    if(lastKind!=='in'&&(!consent||!loc))throw Error('Share your device location to clock in.');
    if(consent&&!loc)throw Error('Request device location first, or remove consent to clock out without it.');
    const fresh=consent&&loc&&Date.now()-loc.receivedAt<60000;
    if(consent&&loc&&!fresh)throw Error('Location expired. Request it again before clocking.');
    const {latitude,longitude,accuracyMetres}=fresh?loc:{latitude:0,longitude:0,accuracyMetres:0};
    return {kind:lastKind==='in'?'out':'in',...(fresh?{location:{consent:true,latitude,longitude,accuracyMetres}}:{}),
     ...(lastKind!=='in'&&workContext?{workContext:{kind:workContext,...(workReference.trim()?{reference:workReference.trim()}:{})}}:{})};
   }}/>
 </section>;
}
export function VehicleHr() {
 const {site,path,session}=useSitePath(),[subject,setSubject]=useState(''),[selected,setSelected]=useState('');
 const [reviewLocation,setReviewLocation]=useState('');
 const [reviewMonth,setReviewMonth]=useState(()=>new Intl.DateTimeFormat('sv-SE',{timeZone:site.timeZone,year:'numeric',month:'2-digit'}).format(new Date()));
 const base=path+'/vehicle-hr';
 const data=useQuery({queryKey:['vehicle-hr',site.id,subject,reviewMonth],queryFn:()=>request(base+(subject?'?subjectId='+encodeURIComponent(subject)+'&month='+encodeURIComponent(reviewMonth):''),hrSchema),retry:false});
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
 return <><PageHeading eyebrow="Staff records" title={data.data?.canReviewSiteAttendance?"Employment and attendance":"My leave and corrections"}>{data.data?.canReviewSiteAttendance?"Review permitted employment and attendance records.":"Request leave or a correction to an attendance entry."}</PageHeading>
  {data.isPending?<Loading label="Loading HR records"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {!subject&&<Link className="button button-secondary" to={`/sites/${site.id}/attendance-clock`}>Open attendance clock</Link>}
   {data.data.canReviewSiteAttendance&&<details className="panel mt-4">
    <summary className="cursor-pointer px-5 py-4 font-semibold text-zinc-800">Employment profiles ({data.data.profiles.length})</summary>
    <div className="px-5 pb-5">
     {data.data.profiles.length?<ul className="divide-y divide-zinc-200">{data.data.profiles.map(p=><li className="py-3" key={p.subjectId}>
      <p className="font-semibold">{p.displayName??'Staff name unavailable'}</p>
      <p className="text-sm text-zinc-600">{p.displayJobTitle??p.employmentClass} · {p.employmentClass} · Started {p.employmentStart}</p>
     </li>)}</ul>:<Empty title="No profiles">No employment profiles are available to this account.</Empty>}
    </div>
   </details>}
   {data.data.canReviewSiteAttendance&&<form className="panel mt-4 space-y-3 p-5" onSubmit={e=>{e.preventDefault();setSubject(s(new FormData(e.currentTarget),'subjectId'));}}>
    <h2 className="section-title">Review staff attendance</h2>
    <label className="block text-sm font-medium">Employee
      <select key={subject} className="mt-1 block w-full" name="subjectId" defaultValue={subject} required>
        <option value="">Choose an employee</option>
        {data.data.profiles.map(p=><option key={p.subjectId} value={p.subjectId}>{p.displayName??'Staff name unavailable'}</option>)}
      </select>
    </label>
    {!data.data.profiles.length&&<p className="text-sm text-zinc-600">No employment profiles are available to select.</p>}
    <Button disabled={!data.data.profiles.length}>Load attendance</Button>
    <Button type="button" variant="secondary" onClick={()=>setSubject('')}>Return to my attendance</Button>
   </form>}
   <section className="panel mt-4 p-5"><h2 className="section-title">Attendance history</h2>
    <p className="mt-1 text-sm text-zinc-600">{subject
      ? data.data.profiles.find(p=>p.subjectId===subject)?.displayName??'Selected employee'
      : 'Your attendance'} · Times shown in {site.timeZone}</p>
    {data.data.originalTimesOnly&&<p className="mt-2 text-sm text-zinc-600">Original clock times are shown. Authorised HR reviewers can check approved corrections and location evidence.</p>}
    {data.data.attendance.length?data.data.attendance.map(e=><p className="mt-2" key={e.id}>{e.kind} · {new Date(e.occurred_at).toLocaleString('en-GH',{timeZone:site.timeZone})}</p>):<Empty title="No attendance events">Clock events appear here.</Empty>}
   </section>
   {can('hr.attendance.review')&&subject&&subject!==session.user.id&&<section className="panel mt-4 space-y-3 p-5">
    <h2 className="section-title">Location verification</h2>
    <p className="text-sm">Independently check the location against the job, pickup or roadside records before recording a decision. Up to 100 entries are shown per month.</p>
    <label className="block text-sm font-medium">Review month
     <input type="month" className="mt-1 block" value={reviewMonth} onChange={e=>{if(e.target.value){setReviewMonth(e.target.value);setReviewLocation('');}}}/>
    </label>
    {!data.data.locationReviews?.length?<Empty title="No location evidence">No clock-in location evidence is available for this employee.</Empty>:
     data.data.locationReviews.map(entry=><article key={entry.attendanceId} className="border-t py-3">
      <p>{new Date(entry.occurredAt).toLocaleString(undefined,{timeZone:site.timeZone})} · {entry.workContext??'Context not recorded'}</p>
      <p className="text-sm">Location {entry.latitude}, {entry.longitude} · accuracy ±{Math.round(entry.accuracyMetres)} m</p>
      {entry.workReference&&<p className="text-sm">Reference {entry.workReference}</p>}
      {entry.decision?<p className="text-sm">Reviewed by {entry.reviewerName??'Staff name unavailable'} · {entry.decision} · {entry.reason}</p>:
       <Button variant="secondary" onClick={()=>setReviewLocation(entry.attendanceId)}>Review location</Button>}
     </article>)}
    {reviewLocation&&data.data.locationReviews?.some(e=>e.attendanceId===reviewLocation&&!e.decision)&&
     <CommandForm key={reviewLocation} title="Record independent review" path={base+'/attendance/'+reviewLocation+'/location-review'}
      fields={[f('decision','Decision','select',options(['verified','unverified'])),reason]}
      build={d=>({decision:s(d,'decision'),reason:s(d,'reason')})} onSaved={()=>setReviewLocation('')}/>}
   </section>}
   <details className="panel mt-4"><summary className="cursor-pointer px-5 py-4 font-semibold text-zinc-800">HR request</summary><div className="space-y-3 px-5 pb-5">
    <Choice label="Request type" values={modes} value={mode} onChange={setMode}/>
   <CommandForm key={mode} title="Prepare request" path={base+'/requests'} fields={fields[mode]!} build={d=>{
    const content=mode==='profile'?{employmentClass:s(d,'employmentClass'),employmentStart:s(d,'employmentStart'),
     employmentEnd:nullable(d,'employmentEnd'),payrollStart:nullable(d,'payrollStart'),displayJobTitle:nullable(d,'displayJobTitle'),expectedRevision:n(d,'expectedRevision')}:
     mode==='entitlement'?{leaveType:s(d,'leaveType'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),halfDays:n(d,'halfDays'),policyReference:s(d,'policyReference')}:
     mode==='leave'?{leaveType:s(d,'leaveType'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),halfDays:n(d,'halfDays')}:
     {eventId:s(d,'eventId'),correctedAt:s(d,'correctedAt')};
    return {kind:mode,subjectId:s(d,'subjectId')||session.user.id,content,reason:s(d,'reason')};
   }}/>
   </div></details>
   <section className="panel mt-4 p-5"><h2 className="section-title">Requests</h2>
    {data.data.requests.length?data.data.requests.map(r=><article key={r.id} className="border-t py-3">
     <strong>{r.kind}</strong><p>{r.subjectName??'Staff name unavailable'} · {r.decision??'Awaiting review'}</p>
     <p className="text-sm">Requested by {r.requestedByName??'Staff name unavailable'}</p>
     {r.decision&&<p className="text-sm">Reviewed by {r.decidedByName??'Staff name unavailable'}</p>}
     <p className="text-sm">{r.payload.reason}</p>
     <details className="mt-2"><summary className="cursor-pointer">Review request details</summary><Details value={r.payload.content}/></details>
     {!r.decision&&can(r.kind==='leave'?'hr.leave.review':r.kind==='attendance-correction'?'hr.attendance.review':'hr.record.approve')&&
      <Button variant="secondary" onClick={()=>setSelected(r.id)}>Review</Button>}
    </article>):<Empty title="No requests">Requests will appear here.</Empty>}
   </section>
   {current&&!current.decision&&<CommandForm key={current.id} title="Review request" path={base+'/requests/'+current.id+'/decision'}
    fields={[f('decision','Decision','select',options(['approved','declined'])),reason]} build={d=>({decision:s(d,'decision'),reason:s(d,'reason')})}/>}
   {can('hr.document.manage')&&<CommandForm collapsible title="Record restricted document reference" path={base+'/documents'}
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
 const policyChoices=policies.filter(p=>mode==='policy-approve'?!p.approved:p.approved).map(p=>opt(p.id,p.currency+' · '+recordedMoney(p.maxMinor,p.currency)));
 const refundChoices=items.filter(r=>r.state===(mode==='approve'?'proposed':'approved')).map(r=>opt(r.id,recordedMoney(r.amountMinor,r.currency)+' · '+r.reasonKind));
 const modeFields:Record<string,Field[]>={
  policy:[f('currency','Currency'),f('maxMinor','Maximum refund in selected currency'),
   ...refundKinds.map(k=>f(k,k,'checkbox',undefined,true)),f('taxReference','Approved tax treatment reference'),
   f('recipientRuleReference','Recipient verification rule'),f('effectiveFrom','Effective from','date'),
   f('effectiveUntil','Effective until','date',undefined,true),reason],
  'policy-approve':[f('target','Policy','select',policyChoices),f('reference','Approval reference')],
  close:[f('startsOn','Period start','date'),f('endsOn','Period end','date'),reason],
  propose:[f('policyId','Approved policy','select',policyChoices),f('paymentId','Verified payment ID'),
   f('allocationId','Allocation ID for an invoice refund','text',undefined,true),f('amountMinor','Amount in selected currency'),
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
    {policies.length?policies.map(p=><p key={p.id} className="mt-2">{recordedMoney(p.maxMinor,p.currency)} · {p.approved?'Approved':'Awaiting approval'}</p>):
     <Empty title="No policies">An independently approved policy is required.</Empty>}</section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Corrections</h2>
    {items.length?items.map(r=><p className="mt-2" key={r.id}>{r.reasonKind} · {recordedMoney(r.amountMinor,r.currency)} · {r.state}</p>):
     <Empty title="No corrections">Proposed corrections will appear here.</Empty>}</section>
   {modes.length>0&&<section className="panel mt-4 p-5"><Choice label="Correction action" values={modes} value={mode} onChange={v=>{setMode(v);setSelected('');}}/></section>}
   {['policy-approve','approve','verify'].includes(mode)&&<section className="panel mt-4 p-5">
    <Choice label="Record to review" values={mode==='policy-approve'?policyChoices:refundChoices} value={selected} onChange={setSelected}/></section>}
   {mode&&modeFields[mode]&&(!['policy-approve','approve','verify'].includes(mode)||selected)&&
    <CommandForm key={mode+selected} title="Complete selected action" path={base+(endpoints[mode]??(
     mode==='policy-approve'?'/refund-policy-proposals/'+selected+'/approval':'/refund-proposals/'+selected+(mode==='approve'?'/approval':'/verification')))}
     fields={modeFields[mode]!.filter(x=>x.name!=='target')} build={(d,key)=>{
      if(mode==='policy')return {id:key,currency:s(d,'currency'),maxMinor:currencyAmount(d,'maxMinor'),allowedReasons:refundKinds.filter(k=>d.has(k)),
       taxReference:s(d,'taxReference'),recipientRuleReference:s(d,'recipientRuleReference'),effectiveFrom:s(d,'effectiveFrom'),
       effectiveUntil:nullable(d,'effectiveUntil'),reason:s(d,'reason')};
      if(mode==='policy-approve')return {reference:s(d,'reference')};
      if(mode==='close')return {id:key,startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),reason:s(d,'reason')};
      if(mode==='propose')return {id:key,policyId:s(d,'policyId'),paymentId:s(d,'paymentId'),allocationId:nullable(d,'allocationId'),
       amountMinor:currencyAmount(d,'amountMinor'),currency:s(d,'currency'),reasonKind:s(d,'reasonKind'),accountingDate:s(d,'accountingDate'),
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
    f('debit'+i,'Debit in selected currency','text',undefined,true),f('credit'+i,'Credit in selected currency','text',undefined,true)]}/>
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
   f('amountMinor','Budget in selected currency'),f('budgetClass','Budget class','select',options(['capital','pre-opening','fixed','variable'])),reason],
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
       <dd>{k.endsWith('Minor')?recordedMoney(r[k],r.currency):r[k]??'Unavailable'}</dd></div>)}</dl></article>)}
     <p className="text-sm">Break-even requires classified fixed and variable costs.</p>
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
         debitMinor:currencyAmount(d,'debit'+i,true),creditMinor:currencyAmount(d,'credit'+i,true)}))}:
       mode==='allocation'?{postingDate:s(d,'postingDate'),sourceJournalId:s(d,'sourceJournalId'),
        targets:units.filter(u=>u!=='corporate'&&n(d,'weight-'+u)>0).map(u=>({unit:u,weight:n(d,'weight-'+u)}))}:
       {unit:s(d,'unit'),accountId:s(d,'accountId'),startsOn:s(d,'startsOn'),endsOn:s(d,'endsOn'),
        currency:s(d,'currency'),amountMinor:currencyAmount(d,'amountMinor'),budgetClass:s(d,'budgetClass')};
      return {kind:mode,content,...common};
     }}>
      {mode==='journal'&&<JournalLines key={lineCount} accounts={accountOptions}/>}
    </CommandForm>}
   </>}
   <section className="panel mt-4 p-5"><h2 className="section-title">Proposals</h2>
    {data.data.requests.length?data.data.requests.map(r=><article className="border-t py-3" key={r.id}>
     <strong>{r.kind}</strong> · {r.approved===null?'Awaiting review':r.approved?'Approved':'Declined'}
     <p>{r.payload.reason}</p>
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
function DocumentLines({sources}:{sources:Option[]}) {
 const [lines,setLines]=useState(1),[taxes,setTaxes]=useState(0);
 return <><fieldset className="space-y-3"><legend className="font-semibold">Invoice source descriptions</legend>
  <p className="text-sm">Describe every approved source line. Receipts require no lines or taxes.</p>
  {Array.from({length:lines},(_,i)=><Fields key={i} fields={[f('source'+i,'Approved charge',sources.length?'select':'text',sources.length?sources:undefined,true),f('description'+i,'Customer-facing description','text',undefined,true)]}/>)}
  <div className="flex gap-2"><Button type="button" variant="secondary" onClick={()=>setLines(v=>Math.min(100,v+1))}>Add source</Button>
   <Button type="button" variant="secondary" onClick={()=>setLines(v=>Math.max(1,v-1))}>Remove source</Button></div></fieldset>
  <fieldset className="space-y-3"><legend className="font-semibold">Approved tax amounts</legend>
   {Array.from({length:taxes},(_,i)=><Fields key={i} fields={[f('taxLabel'+i,'Tax label'),f('taxAmount'+i,'Tax amount in document currency')]}/>)}
   <div className="flex gap-2"><Button type="button" variant="secondary" onClick={()=>setTaxes(v=>Math.min(10,v+1))}>Add tax</Button>
    <Button type="button" variant="secondary" onClick={()=>setTaxes(v=>Math.max(0,v-1))}>Remove tax</Button></div></fieldset></>;
}
type DocumentRequest=z.infer<typeof documentsSchema>['requests'][number];
function documentCurrency(requests:DocumentRequest[],profileId:unknown) {
 const profile=requests.find(r=>r.id===profileId&&r.kind==='profile'&&r.approved)?.payload.content;
 if(typeof profile?.currency!=='string'||typeof profile.precision!=='number'||
    !Number.isInteger(profile.precision)||profile.precision<0||profile.precision>4)return undefined;
 return {currency:profile.currency,precision:profile.precision};
}
function documentAmount(value:unknown,profile:ReturnType<typeof documentCurrency>) {
 if(!profile||typeof value!=='string'||!/^(0|[1-9][0-9]*)$/.test(value))return 'Amount unavailable';
 const {currency,precision}=profile;
 try {
  if(currencyMinorUnitDigits(currency)===precision)return formatCurrencyMinorUnits(value,currency);
  const scale=10n**BigInt(precision),amount=BigInt(value);
  return currency+' '+(amount/scale).toString()+(precision?'.'+(amount%scale).toString().padStart(precision,'0'):'');
 } catch {return 'Amount unavailable';}
}
function documentUnits(value:string,profile:ReturnType<typeof documentCurrency>) {
 if(!profile)throw new Error('Select an approved legal profile with a currency and precision.');
 const {currency,precision}=profile;
 if(currencyMinorUnitDigits(currency)===precision)return parseCurrencyAmountToMinorUnits(value,currency);
 const match=/^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value.trim());
 if(!match||(match[2]?.length??0)>precision)throw new Error('Enter an amount using the approved currency precision.');
 const result=BigInt(match[1]!)*10n**BigInt(precision)+BigInt((match[2]??'').padEnd(precision,'0')||'0');
 if(result.toString().length>18)throw new Error('Amount is too large.');
 return result.toString();
}
function documentLabel(r:DocumentRequest) {
 const c=r.payload.content??{};
 if(r.kind==='document') {
  const source=c.sourceKind==='receipt'?'Payment receipt':c.sourceKind==='invoice'?'Invoice document':'Financial document';
  return source;
 }
 if(r.kind==='profile')return typeof c.legalName==='string'?c.legalName:'Legal profile';
 return typeof c.billingName==='string'?c.billingName:'Restricted billing contact';
}
function DocumentReview({record,requests,siteId}:{record:DocumentRequest;requests:DocumentRequest[];siteId:string}) {
 const c=record.payload.content??{},profile=documentCurrency(requests,c.profileId);
 const nameFor=(id:unknown,kind:DocumentRequest['kind'])=>{
  const item=requests.find(r=>r.id===id&&r.kind===kind);
  return item?documentLabel(item):'Restricted or unavailable';
 };
 const lines=Array.isArray(c.lines)?c.lines as Record<string,unknown>[]:[];
 const taxes=Array.isArray(c.taxes)?c.taxes as Record<string,unknown>[]:[];
 const text=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v):'Not recorded';
 const profileFields:Record<string,string>={legalName:'Legal entity',legalAddress:'Legal address',registrationReference:'Registration reference',
  currency:'Currency',precision:'Decimal places',taxPolicyReference:'Tax policy reference',terms:'Payment terms',senderReference:'Sender reference'};
 const contactFields:Record<string,string>={billingName:'Billing name',billingAddress:'Billing address',email:'Verified email',
  consentReference:'Consent reference',validUntil:'Valid until'};
 return <div className="mt-3 space-y-3 rounded-lg bg-zinc-50 p-4">
  {record.kind==='document'?<>
   <dl className="grid gap-3 sm:grid-cols-2">
    <div><dt className="text-sm text-zinc-600">Document type</dt><dd>{c.sourceKind==='receipt'?'Payment receipt':'Invoice'}</dd></div>
    <div><dt className="text-sm text-zinc-600">Net amount</dt><dd className="font-semibold">{documentAmount(c.netMinor,profile)}</dd></div>
    <div><dt className="text-sm text-zinc-600">Legal profile</dt><dd>{nameFor(c.profileId,'profile')}</dd></div>
    <div><dt className="text-sm text-zinc-600">Billing contact</dt><dd>{nameFor(c.contactId,'contact')}</dd></div>
   </dl>
   {typeof c.sourceId==='string'&&id.safeParse(c.sourceId).success&&['invoice','receipt'].includes(String(c.sourceKind))&&
    <Link className="font-medium text-emerald-800 underline" to={`/sites/${siteId}/vehicle-billing/${String(c.sourceKind)}/${c.sourceId}`}>View {c.sourceKind==='receipt'?'receipt':'issued invoice'}</Link>}
   {!!lines.length&&<section><h3 className="font-semibold">Invoice charges</h3>
    {lines.map((line,i)=><p key={i} className="border-t py-2">{text(line.description)}</p>)}</section>}
   {!!taxes.length&&<section><h3 className="font-semibold">Approved taxes</h3>{taxes.map((tax,i)=>
    <p key={i}>{text(tax.label)} · {documentAmount(tax.amountMinor,profile)}</p>)}</section>}
  </>:<dl className="grid gap-3 sm:grid-cols-2">{Object.entries(record.kind==='profile'?profileFields:contactFields)
    .filter(([key])=>c[key]!=null).map(([key,label])=><div key={key}><dt className="text-sm text-zinc-600">{label}</dt><dd className="break-words">{text(c[key])}</dd></div>)}
    {!Object.keys(c).length&&<p>Details are restricted or unavailable.</p>}</dl>}
  <p className="text-sm"><span className="font-medium">Reason</span> · {record.payload.reason}</p>
 </div>;
}
export function VehicleFinancialDocuments() {
 const {site,path}=useSitePath(),base=path+'/vehicle-financial-documents';
 const data=useQuery({queryKey:['vehicle-documents',site.id],queryFn:()=>request(base,documentsSchema),retry:false});
 const [mode,setMode]=useState(''),[selected,setSelected]=useState('');
 const actions=data.data?.actions??[],requests=data.data?.requests??[],artifacts=data.data?.artifacts??[];
 const current=requests.find(r=>r.id===selected);
 const billing=useQuery({queryKey:['vehicle-document-billing-options',site.id],enabled:data.isSuccess,
  queryFn:()=>request(path+'/vehicle-billing/workspace',z.object({
   invoices:z.array(z.object({revisionId:id,number:z.string().nullable(),currency:z.string(),amountMinor:z.string()})),
   sources:z.array(z.object({id,kind:z.string(),currency:z.string(),amountMinor:z.string()})),
   allocations:z.array(z.object({receiptId:id.nullable(),receiptNumber:z.string().nullable()})).optional(),
  })),retry:false});
 const sourceOptions=(billing.data?.sources??[]).map(x=>opt(x.id,x.kind.replaceAll('-',' ')+' · '+formatCurrencyMinorUnits(x.amountMinor,x.currency)));
 const documentOptions=(billing.data?.invoices??[]).filter(x=>x.number).map(x=>opt(x.revisionId,'Invoice '+x.number+' · '+formatCurrencyMinorUnits(x.amountMinor,x.currency)))
  .concat((billing.data?.allocations??[]).filter(x=>x.receiptId).map(x=>opt(x.receiptId!,'Receipt '+(x.receiptNumber??''))));
 const sourceLabel=(r:DocumentRequest)=>{
  const c=r.payload.content??{};
  const option=documentOptions.find(o=>o[0]===c.sourceId);
  return option?.[1]??documentLabel(r);
 };
 const artifactLabel=(artifactId:string)=>{
  const artifact=artifacts.find(a=>a.id===artifactId);
  return artifact?.sourceKind==='receipt'?'Payment receipt PDF':'Invoice PDF';
 };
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
  document:[f('sourceKind','Document type','select',options(['invoice','receipt'])),f('sourceId','Issued invoice or receipt',documentOptions.length?'select':'text',documentOptions.length?documentOptions:undefined),
   f('profileId','Approved legal profile','select',requests.filter(r=>r.kind==='profile'&&r.approved).map(r=>opt(r.id,documentLabel(r)))),
   f('contactId','Approved billing contact','select',requests.filter(r=>r.kind==='contact'&&r.approved).map(r=>opt(r.id,documentLabel(r)))),
   f('netAmount','Net amount in document currency'),reason],
  decision:[f('approved','Decision','select',options(['approve','decline'])),reason],
  delivery:[f('artifactId','Issued document','select',artifacts.map(a=>opt(a.id,artifactLabel(a.id)))),reason],
 };
 return <><PageHeading eyebrow="Vehicle finance" title="Financial documents">Prepare reviewed, immutable invoice and receipt documents and request delivery to verified contacts.</PageHeading>
  {data.isPending?<Loading label="Loading financial documents"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   <section className="panel p-5"><h2 className="section-title">Issued documents</h2>
    {artifacts.length?artifacts.map(a=><p key={a.id} className="mt-3">{artifactLabel(a.id)} <a className="button button-secondary"
     href={'/api/v1'+base+'/'+a.id+'/pdf'}>Download PDF</a></p>):<Empty title="No issued documents">Approve a document request first.</Empty>}</section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Delivery status</h2>
    {data.data.intents.length?data.data.intents.map(i=><p key={i.id}>{artifactLabel(i.artifactId)} · {i.state}</p>):
     <Empty title="No delivery requests">Delivery requires an approved sender and verified billing contact.</Empty>}
    <p className="mt-3 text-sm">Queued delivery requires an approved transport. No message is sent from this screen.</p></section>
   <section className="panel mt-4 p-5"><h2 className="section-title">Document requests</h2>
    {requests.map(r=><article key={r.id} className="border-t py-3"><strong>{r.kind==='document'?sourceLabel(r):documentLabel(r)}</strong> · {r.approved===null?'Awaiting review':r.approved?'Approved':'Declined'}
     <details><summary className="cursor-pointer text-emerald-800">Review details</summary><DocumentReview record={r} requests={requests} siteId={site.id}/></details></article>)}</section>
   {modes.length>0&&<section className="panel mt-4 p-5"><Choice label="Document action" values={modes} value={mode}
    onChange={v=>{setMode(v);setSelected('');}}/></section>}
   {mode==='decision'&&<section className="panel mt-4 p-5"><Choice label="Request to review"
    values={requests.filter(r=>r.approved===null&&actions.includes(r.kind==='contact'?'finance.contact.verify':'finance.document.approve')).map(r=>opt(r.id,documentLabel(r)))}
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
      {sourceKind:s(d,'sourceKind'),sourceId:s(d,'sourceId'),profileId:s(d,'profileId'),contactId:s(d,'contactId'),netMinor:documentUnits(s(d,'netAmount'),documentCurrency(requests,s(d,'profileId'))),
       lines:Array.from({length:100},(_,i)=>i).filter(i=>s(d,'source'+i)).map(i=>({sourceId:s(d,'source'+i),description:s(d,'description'+i)})),
       taxes:Array.from({length:10},(_,i)=>i).filter(i=>d.has('taxLabel'+i)).map(i=>({label:s(d,'taxLabel'+i),amountMinor:documentUnits(s(d,'taxAmount'+i),documentCurrency(requests,s(d,'profileId')))}))};
     return {kind:mode,content,reason:s(d,'reason')};
    }}>{mode==='document'&&<DocumentLines sources={sourceOptions}/>}</CommandForm>}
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
     <dl className="mt-2 grid gap-2 sm:grid-cols-2">
      <div><dt>Attendance fee</dt><dd>{recordedMoney(r.payload.attendanceMinor,r.payload.currency)}</dd></div>
      <div><dt>Additional hourly fee</dt><dd>{recordedMoney(r.payload.hourlyMinor,r.payload.currency)}</dd></div>
      <div><dt>Diagnostic fee</dt><dd>{recordedMoney(r.payload.diagnosticMinor,r.payload.currency)}</dd></div>
      <div><dt>Included minutes</dt><dd>{r.payload.includedMinutes}</dd></div>
      <div><dt>Effective from</dt><dd>{formatDateTime(r.payload.effectiveFrom,site.timeZone)}</dd></div>
      <div><dt>Effective until</dt><dd>{r.payload.effectiveUntil?formatDateTime(r.payload.effectiveUntil,site.timeZone):'Open ended'}</dd></div>
      <div><dt>Approval source</dt><dd>{r.payload.approvalSourceReference}</dd></div>
     </dl></article>):<Empty title="No rates">No tariffs are active until independently approved.</Empty>}</section>
   {actions.includes('finance.rate-card.prepare')&&<CommandForm title="Propose tariff" path={base+'/proposals'}
    fields={[f('service','Service','select',options(['routine-service','repair-callout','roadside-callout'])),f('currency','Currency'),
     f('effectiveFrom','Effective from ('+site.timeZone+')','datetime-local'),f('effectiveUntil','Effective until ('+site.timeZone+')','datetime-local',undefined,true),
     f('attendanceMinor','Attendance fee in selected currency'),f('includedMinutes','Included minutes','number'),
     f('hourlyMinor','Additional hourly fee in selected currency'),f('diagnosticMinor','Diagnostic fee in selected currency'),
     f('approvalSourceReference','Approved tariff source reference')]}
    build={d=>({service:s(d,'service'),currency:s(d,'currency'),effectiveFrom:siteDateTimeInputToInstant(s(d,'effectiveFrom'),site.timeZone),
     effectiveUntil:s(d,'effectiveUntil')?siteDateTimeInputToInstant(s(d,'effectiveUntil'),site.timeZone):null,attendanceMinor:currencyAmount(d,'attendanceMinor'),
     includedMinutes:n(d,'includedMinutes'),hourlyMinor:currencyAmount(d,'hourlyMinor'),diagnosticMinor:currencyAmount(d,'diagnosticMinor'),
     approvalSourceReference:s(d,'approvalSourceReference')})}/>}
   {actions.includes('finance.rate-card.approve')&&<section className="panel mt-4 p-5"><Choice label="Proposal to review"
    values={q.data.items.filter(r=>r.approved===null).map(r=>opt(r.id,r.payload.service.replaceAll('-',' ')+' · '+r.payload.currency+' · '+formatDateTime(r.payload.effectiveFrom,site.timeZone)))} value={selected} onChange={setSelected}/></section>}
   {selected&&<CommandForm key={selected} title="Decide tariff" path={base+'/proposals/'+selected+'/decision'}
    fields={[f('approved','Decision','select',options(['approve','decline'])),f('publicVisible','Publish publicly','checkbox',undefined,true),reason]}
    build={d=>({approved:s(d,'approved')==='approve',publicVisible:d.has('publicVisible'),reason:s(d,'reason')})}/>}
  </>}
 </>;
}
