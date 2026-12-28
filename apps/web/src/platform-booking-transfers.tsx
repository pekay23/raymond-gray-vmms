import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Link } from 'react-router-dom';
import { request, sitePath } from './api';
import { Button, Empty, Failure, Loading, dateTime } from './ui';
import { useStaff } from './workspace';

const schema=z.object({
  items:z.array(z.object({
    deliveryId:z.string().uuid(),bookingReference:z.string(),sourceRevision:z.number().int().positive(),
    outcome:z.enum(['created','already-applied','updated','needs-review','rejected']),
    failureCode:z.string().nullable(),receivedAt:z.string(),requestId:z.string().uuid().nullable(),
  })),
  totalCount:z.number().int().nonnegative(),page:z.number().int().positive(),
});

export function PlatformBookingTransfers() {
  const {site}=useStaff();
  const [page,setPage]=useState(1);
  const [filter,setFilter]=useState<'needs-review'|'all'>('needs-review');
  const allowed=site.roleCodes.some(role=>['head-service-centre','service-advisor','warranty-customer-support'].includes(role));
  const path=`${sitePath(site.id)}/platform-booking-transfers?state=${filter}&page=${page}`;
  const transfers=useQuery({queryKey:['platform-booking-transfers',site.id,filter,page],
    queryFn:()=>request(path,schema),enabled:allowed,retry:false});
  if(!allowed) return null;
  const content=<section className="panel mb-6" aria-labelledby="platform-booking-transfers-title">
    <div className="panel-heading">
      <div><h2 id="platform-booking-transfers-title" className="section-title">Website booking transfers</h2>
        <p className="mt-1 text-sm text-zinc-600">Bookings that need staff review appear here with their original reference.</p></div>
      <Button variant="secondary" onClick={()=>{setPage(1);setFilter(filter==='needs-review'?'all':'needs-review');}}>
        {filter==='needs-review'?'Show all transfers':'Show those needing review'}
      </Button>
    </div>
    <div className="p-5 sm:p-6">
      {transfers.isPending?<Loading label="Loading website booking transfers"/>:
        transfers.isError?<Failure error={transfers.error} retry={()=>void transfers.refetch()}/>:
        transfers.data.items.length===0?<Empty title={filter==='needs-review'?'No transfers need review':'No transfers recorded'}>Website bookings will appear after authenticated transfer is configured.</Empty>:
        <ul className="divide-y divide-zinc-200">{transfers.data.items.map(item=>
          <li key={item.deliveryId} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm">{item.bookingReference}</strong>
              <span className="text-sm">{item.outcome==='needs-review'?'Needs review':item.outcome==='rejected'?'Rejected':item.outcome}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-600">Revision {item.sourceRevision} · {dateTime(item.receivedAt,site.timeZone)}</p>
            {item.failureCode&&<p className="mt-1 text-sm text-amber-900">Reason: {item.failureCode.replaceAll('_',' ').toLowerCase()}</p>}
            {item.requestId&&<Link className="mt-2 inline-block text-sm font-semibold text-blue-800 underline" to={`/sites/${site.id}/requests?request=${item.requestId}`}>Open service request</Link>}
          </li>)}</ul>}
      {transfers.data&&transfers.data.totalCount>25&&<div className="mt-4 flex items-center gap-3">
        <Button variant="secondary" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</Button>
        <span className="text-sm">Page {page}</span>
        <Button variant="secondary" disabled={25*page>=transfers.data.totalCount} onClick={()=>setPage(page+1)}>Next</Button>
      </div>}
    </div>
  </section>;
  return transfers.isSuccess && transfers.data.totalCount===0 && filter==='needs-review'
    ? <details className="mb-4 rounded-lg border border-zinc-200"><summary className="cursor-pointer px-4 py-3 text-sm font-medium text-zinc-700">Website booking transfers · None to review</summary>{content}</details>
    : content;
}
