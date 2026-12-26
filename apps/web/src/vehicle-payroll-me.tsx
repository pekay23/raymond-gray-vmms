import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request,sitePath } from './api';
import { Empty,Failure,Loading,PageHeading } from './ui';
import { useStaff } from './workspace';

const schema=z.object({
 profile:z.object({employmentClass:z.string(),employmentStart:z.string(),employmentEnd:z.string().nullable(),
  payrollStart:z.string().nullable(),displayJobTitle:z.string().nullable(),profileRevision:z.number().int().positive()}).nullable(),
 statements:z.array(z.object({periodId:z.string().uuid(),revision:z.number().int().positive(),currency:z.string(),
  baseMinor:z.string(),topUpMinor:z.string(),deductionsMinor:z.string(),netMinor:z.string(),approvedAt:z.string()})),
});
export function VehiclePayrollMe(){
 const {site}=useStaff();
 const data=useQuery({queryKey:['vehicle-payroll-me',site.id],queryFn:()=>request(`${sitePath(site.id)}/vehicle-payroll/me`,schema),retry:false});
 return <><PageHeading eyebrow="Private employee records" title="My employment and pay">Only your own recorded employment and approved statements are shown.</PageHeading>
  {data.isPending?<Loading label="Loading your records"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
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
      <h3 className="font-semibold">Statement {s.periodId} · Revision {s.revision}</h3>
      <p className="text-sm">{s.currency} · amounts in minor units</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-2">{Object.entries({Base:s.baseMinor,'Top-up':s.topUpMinor,Deductions:s.deductionsMinor,Net:s.netMinor}).map(([k,v])=><div key={k}><dt>{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
     </article>)}
   </section></>}
 </>;
}
