import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request,sitePath } from './api';
import { AttendanceClock } from './vehicle-admin-workflows';
import { useStaff } from './workspace';
import { Empty,Failure,Loading,PageHeading } from './ui';

const schema=z.object({
 profiles:z.array(z.object({subjectId:z.string().uuid()})),
 attendance:z.array(z.object({id:z.string().uuid(),kind:z.enum(['in','out']),occurred_at:z.string()})),
});

export function MyAttendance() {
 const {site,session}=useStaff();
 const base=sitePath(site.id)+'/vehicle-hr';
 const data=useQuery({queryKey:['my-attendance',site.id],queryFn:()=>request(base,schema),retry:false});
 return <>
  <PageHeading eyebrow="Staff attendance" title="Clock in and out">Record your attendance and review your dated entries.</PageHeading>
  {data.isPending?<Loading label="Loading your attendance"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {!data.data.profiles.some(p=>p.subjectId===session.user.id)
    ?<Empty title="Employment profile required">Ask your authorised HR contact to record your employment profile before clocking in.</Empty>
    :!site.canWrite?<Empty title="Read-only access">Your site membership does not permit clocking in or out.</Empty>
    :<AttendanceClock path={base+'/attendance'} lastKind={data.data.attendance.at(-1)?.kind}/>}
   <section className="panel mt-5 p-5">
    <h2 className="section-title">My attendance history</h2>
    <p className="mt-1 text-sm text-zinc-600">Times are shown in {site.timeZone}.</p>
    {data.data.attendance.length?<ul className="mt-3 divide-y divide-zinc-200">
     {[...data.data.attendance].reverse().map(e=><li key={e.id} className="py-3">
      <strong>{e.kind==='in'?'Clocked in':'Clocked out'}</strong> · {new Intl.DateTimeFormat(undefined,{timeZone:site.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(e.occurred_at))}
     </li>)}
    </ul>:<Empty title="No attendance yet">Your clock entries will appear here.</Empty>}
   </section>
  </>}
 </>;
}
