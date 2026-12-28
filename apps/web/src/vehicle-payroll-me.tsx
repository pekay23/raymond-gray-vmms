import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request,sitePath } from './api';
import { Empty,Failure,Loading,PageHeading } from './ui';
import { useStaff } from './workspace';
import { recordedMoney } from './record-presentation';
import { AttendanceClock } from './vehicle-admin-workflows';

const schema=z.object({
 profile:z.object({employmentClass:z.string(),employmentStart:z.string(),employmentEnd:z.string().nullable(),
  payrollStart:z.string().nullable(),displayJobTitle:z.string().nullable(),profileRevision:z.number().int().positive()}).nullable(),
 statements:z.array(z.object({periodId:z.string().uuid(),revision:z.number().int().positive(),currency:z.string(),
  baseMinor:z.string(),topUpMinor:z.string(),deductionsMinor:z.string(),netMinor:z.string(),approvedAt:z.string()})),
});
export function VehiclePayrollMe(){
 const {site}=useStaff();
 const data=useQuery({queryKey:['vehicle-payroll-me',site.id],queryFn:()=>request(`${sitePath(site.id)}/vehicle-payroll/me`,schema),retry:false});
 const attendance=useQuery({queryKey:['my-attendance',site.id],enabled:!!data.data?.profile,
  queryFn:()=>request(`${sitePath(site.id)}/vehicle-hr`,z.object({attendance:z.array(z.object({id:z.string().uuid(),kind:z.enum(['in','out']),occurred_at:z.string()}))})),retry:false});
 return <><PageHeading eyebrow="Private employee records" title="My employment and pay">Only your own recorded employment and approved statements are shown.</PageHeading>
  {data.isPending?<Loading label="Loading your records"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {data.data.profile&&<div className="mb-5">
    {attendance.isPending?<Loading label="Loading attendance clock"/>:attendance.isError?<Failure error={attendance.error} retry={()=>void attendance.refetch()}/>:
     <AttendanceClock path={`${sitePath(site.id)}/vehicle-hr/attendance`} lastKind={attendance.data.attendance.at(-1)?.kind}/>}
   </div>}
   {data.data.profile&&<section className="panel mb-5 p-5">
    <h2 className="section-title">My attendance history</h2>
    <p className="mt-1 text-sm text-zinc-600">Clock times shown in {site.timeZone}.</p>
    {attendance.isPending?<Loading label="Loading attendance history"/>:attendance.isError?<Failure error={attendance.error} retry={()=>void attendance.refetch()}/>:
     attendance.data.attendance.length?<ul className="mt-3 divide-y divide-zinc-200">
      {[...attendance.data.attendance].reverse().map(event=><li key={event.id} className="py-3">
       <span className="font-medium">{event.kind==='in'?'Clocked in':'Clocked out'}</span> · {new Intl.DateTimeFormat(undefined,{timeZone:site.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(event.occurred_at))}
      </li>)}
     </ul>:<Empty title="No attendance yet">Your dated clock entries will appear here.</Empty>}
   </section>}
   <section className="panel p-5"><h2 className="section-title">Employment</h2>
    {data.data.profile?<dl className="mt-3 grid gap-3 sm:grid-cols-2">
     {Object.entries({'Classification':data.data.profile.employmentClass,'Job title':data.data.profile.displayJobTitle,
      'Employment start':data.data.profile.employmentStart,'Employment end':data.data.profile.employmentEnd,
      'Payroll start':data.data.profile.payrollStart}).map(([label,value])=><div key={label}><dt className="text-sm text-zinc-600">{label}</dt><dd>{value??'Not recorded'}</dd></div>)}
    </dl>:<Empty title="No employment profile">Ask your authorised HR contact to record your profile.</Empty>}
   </section>
   <section className="panel mt-5 p-5"><h2 className="section-title">Approved statements</h2>
    {data.data.statements.length===0?<Empty title="No approved statements">Approved statements will appear here when available.</Empty>:
     data.data.statements.map(s=><article key={s.periodId} className="mt-4 border-t pt-4">
      <h3 className="font-semibold">Payroll statement · Revision {s.revision}</h3>
      <p className="text-sm">{s.currency}</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-2">{Object.entries({Base:s.baseMinor,'Top-up':s.topUpMinor,Deductions:s.deductionsMinor,Net:s.netMinor}).map(([k,v])=><div key={k}><dt>{k}</dt><dd className="font-semibold">{recordedMoney(v,s.currency)}</dd></div>)}</dl>
     </article>)}
   </section></>}
 </>;
}
