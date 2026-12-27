import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request,sitePath } from './api';
import { useStaff } from './workspace';
import { Empty,Failure,Loading,PageHeading,dateTime } from './ui';

const schema=z.object({items:z.array(z.object({
  id:z.string().uuid(),workOrderId:z.string().uuid(),startsAt:z.iso.datetime({offset:true}),
  endsAt:z.iso.datetime({offset:true}),state:z.enum(['confirmed','released','cancelled']),
}))});

export function PartnerTasks() {
  const {site}=useStaff();
  const tasks=useQuery({queryKey:['partner-tasks',site.id],queryFn:()=>request(sitePath(site.id)+'/partner-tasks',schema),retry:false});
  if(tasks.isPending) return <Loading label="Loading partner assignments"/>;
  if(tasks.isError) return <Failure error={tasks.error} retry={()=>void tasks.refetch()}/>;
  return <>
    <PageHeading eyebrow="Partner access" title="My partner assignments">
      Reservations for your approved partner affiliation at this site.
    </PageHeading>
    {!tasks.data.items.length?<Empty title="No assignments">There are no current reservations available to this account.</Empty>:
      <ul className="grid gap-3">{tasks.data.items.map(item=><li className="panel p-5" key={item.id}>
        <h2 className="section-title">Work order {item.workOrderId}</h2>
        <p className="mt-2 text-sm text-zinc-700">{dateTime(item.startsAt,site.timeZone)} to {dateTime(item.endsAt,site.timeZone)}</p>
        <p className="mt-2 text-sm text-zinc-700">Reservation {item.state}</p>
      </li>)}</ul>}
  </>;
}
