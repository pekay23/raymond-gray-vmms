import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import { Link } from "./site-links";
import {z} from 'zod';
import {request,sitePath,type Site} from './api';
import {useOnline} from './ui';

const schema=z.object({
 enabled:z.boolean(),
 items:z.array(z.object({id:z.string().uuid(),reference:z.string(),stage:z.enum(['technical','price','dispatch','hv-issue','hv-review','hv-manage'])})),
 hasMore:z.boolean(),
});
const labels={technical:'Technical scope review',price:'Price review',dispatch:'Dispatch authorization','hv-issue':'Propose HV permit','hv-review':'Review HV permit','hv-manage':'Manage expired HV permit'};

export function G2ReviewQueue({site}:{site:Site}) {
 const [page,setPage]=useState(1);
 const online=useOnline();
 const query=useQuery({
  queryKey:['g2-review-queue',site.id,page],
  queryFn:()=>request(sitePath(site.id)+'/g2-review-queue?page='+page,schema),
  enabled:online&&site.canWrite,retry:false,
  refetchOnWindowFocus:true,
 });
 if(!site.canWrite||!online)return null;
 if(query.isError)return <p role="status" className="mb-4 text-sm text-zinc-700">
  Approval requests could not be checked. <button className="underline" onClick={()=>void query.refetch()}>Retry</button>
 </p>;
 if(!query.data?.enabled)return null;
 return <section className="panel mb-5 space-y-3 p-5" aria-labelledby="g2-review-queue-title">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 id="g2-review-queue-title" className="section-title">Approval requests</h2>
   <button className="min-h-11 text-sm text-blue-800 underline" disabled={query.isFetching} onClick={()=>void query.refetch()}>Refresh</button>
  </div>
  <p className="text-sm text-zinc-600">Potential G2 decisions for your current authority. Each decision still checks scope, qualifications and evidence.</p>
  {query.data.items.length===0?<p className="text-sm text-zinc-600">No pending G2 decisions for this account.</p>:
   <ul className="divide-y divide-zinc-200">{query.data.items.map(item=><li key={item.id} className="py-2">
    <Link className="inline-flex min-h-11 items-center font-semibold text-blue-800 underline underline-offset-4"
     to={'/sites/'+site.id+'/work-orders/'+item.id+(item.stage==='technical'?'#technical-scope-review':'#g2-authorization')}>{item.reference} · {labels[item.stage]}</Link>
   </li>)}</ul>}
  {(page>1||query.data.hasMore)&&<div className="flex gap-4">
   <button disabled={page===1} className="underline disabled:opacity-50" onClick={()=>setPage(p=>p-1)}>Previous</button>
   <button disabled={!query.data.hasMore} className="underline disabled:opacity-50" onClick={()=>setPage(p=>p+1)}>Next</button>
  </div>}
 </section>;
}
