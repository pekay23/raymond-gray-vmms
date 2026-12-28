import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError,request,sitePath } from './api';
import { Button,Empty,Failure,Loading,dateTime } from './ui';
import { useStaff } from './workspace';

const schema=z.object({items:z.array(z.object({bookingReference:z.string(),revision:z.number().int().positive(),
 deliveryState:z.enum(['REVIEW','RETRY','UNMATCHED','PENDING','DELIVERED']),lastAttemptAt:z.string().nullable(),failureCategory:z.string().nullable(),duplicateAttempts:z.number().int().nonnegative()})),
 nextCursor:z.string().nullable()});
export function PlatformFailedTransfers() {
 const {site}=useStaff(),[cursors,setCursors]=useState<(string|undefined)[]>([undefined]);
 const cursor=cursors[cursors.length-1];
 const [view,setView]=useState<'failed'|'all'>('failed');
 const data=useQuery({queryKey:['platform-failed-transfers',site.id,cursor,view],
  queryFn:()=>request(`${sitePath(site.id)}/platform-failed-transfers?view=${view}${cursor?'&cursor='+encodeURIComponent(cursor):''}`,schema),retry:false});
 if(data.error instanceof ApiError && [403,404].includes(data.error.status))return null;
 const content=<section className="panel mb-6 p-5"><h2 className="section-title">Platform delivery failures</h2>
  <Button variant="secondary" onClick={()=>{setView(view==='failed'?'all':'failed');setCursors([undefined]);}}>{view==='failed'?'Show all transfers':'Show failures'}</Button>
  <p className="mt-1 text-sm text-zinc-600">Website transfers awaiting review or retry. Delivery changes are managed on the platform.</p>
  {data.isPending?<Loading label="Loading platform transfers"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:
   data.data.items.length===0?<Empty title="No failed transfers">No transfers currently need review.</Empty>:
   <ul className="divide-y divide-zinc-200">{data.data.items.map(item=><li key={item.bookingReference+':'+item.revision} className="py-3">
    <strong>{item.bookingReference}</strong><p className="text-sm">Revision {item.revision} · {item.deliveryState} {item.failureCategory&&'· '+item.failureCategory.replaceAll('_',' ')} · {item.duplicateAttempts} duplicate attempts</p>
    {item.lastAttemptAt&&<p className="text-xs text-zinc-600">Last attempt {dateTime(item.lastAttemptAt,site.timeZone)}</p>}
   </li>)}</ul>}
  <div className="mt-3 flex gap-3"><Button variant="secondary" disabled={cursors.length===1} onClick={()=>setCursors(cursors.slice(0,-1))}>Previous</Button>
   <Button variant="secondary" disabled={!data.data?.nextCursor} onClick={()=>{if(data.data?.nextCursor)setCursors([...cursors,data.data.nextCursor]);}}>Next</Button></div>
 </section>;
 return data.isSuccess && data.data.items.length===0 && view==='failed'
  ? <details className="mb-4 rounded-lg border border-zinc-200"><summary className="cursor-pointer px-4 py-3 text-sm font-medium text-zinc-700">Platform delivery failures · None to review</summary>{content}</details>
  : content;
}
