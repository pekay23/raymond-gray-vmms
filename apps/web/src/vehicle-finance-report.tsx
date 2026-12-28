import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {useState} from 'react';
import {Link} from 'react-router-dom';
import { ApiError,request,sitePath } from './api';
import { formatCurrencyMinorUnits } from './formatting';
import { Empty,Failure,Loading,PageHeading } from './ui';
import { useStaff } from './workspace';

const units=z.string().regex(/^-?[0-9]+$/);
const schema=z.object({ageBasis:z.literal('invoice-issued-date'),items:z.array(z.object({
 currency:z.string(),invoiceCount:z.number().int().nonnegative(),invoicedMinor:units,
 allocatedMinor:units,refundedMinor:units.optional(),netVerifiedPaymentMinor:units.optional(),outstandingMinor:units,outstandingOver30DaysMinor:units,verifiedPaymentMinor:units,
}))});
function displayAmount(value:string,currency:string) {
 const amount=BigInt(value);
 try {
  return (amount<0n?'-':'')+formatCurrencyMinorUnits((amount<0n?-amount:amount).toString(),currency);
 } catch {
  return 'Currency amount unavailable';
 }
}
export function VehicleFinanceReport() {
 const {site}=useStaff(),[showDetail,setShowDetail]=useState(false);
 const report=useQuery({queryKey:['vehicle-finance-report',site.id],
  queryFn:()=>request(`${sitePath(site.id)}/vehicle-finance-report`,schema),retry:false});
 return <><PageHeading eyebrow="Finance" title="Vehicle finance overview">Site totals from issued invoices and externally verified payments.</PageHeading>
  <section className="panel p-5">
   {report.isPending?<Loading label="Loading finance totals"/>:report.isError&&report.error instanceof ApiError&&report.error.code==='FINANCE_REPORT_GRANT_REQUIRED'?
    <div role="status" className="border-l-2 border-amber-600 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-semibold">Finance access required</h2>
      <p className="mt-2">The Head of Service Centre can review site totals. Other staff need current Finance reporting and invoice-read permissions for this site.</p>
      <p className="mt-2">Ask your authorised site or Finance administrator to review your access.</p>
    </div>:report.isError?<Failure error={report.error} retry={()=>void report.refetch()}/>:
    report.data.items.length===0?<Empty title="No posted finance records">Totals appear when authorised invoices and payments are recorded.</Empty>:
    <div className="space-y-6">{report.data.items.map(item=><section key={item.currency}>
      <h2 className="section-title">{item.currency}</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
       {Object.entries({'Issued invoices':String(item.invoiceCount),'Invoiced':displayAmount(item.invoicedMinor,item.currency),
        'Allocated':displayAmount(item.allocatedMinor,item.currency),'Outstanding':displayAmount(item.outstandingMinor,item.currency),
        'Outstanding after 30 days':displayAmount(item.outstandingOver30DaysMinor,item.currency),
        'Verified payments':displayAmount(item.verifiedPaymentMinor,item.currency),
        'Refunded':displayAmount(item.refundedMinor??'0',item.currency),
        'Net verified payments':displayAmount(item.netVerifiedPaymentMinor??item.verifiedPaymentMinor,item.currency)}).map(([label,value])=>
         <div key={label} className="rounded border border-zinc-200 p-3"><dt className="text-sm text-zinc-600">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
     </section>)}</div>}
   <p className="mt-4 text-sm text-zinc-600">Age is measured from invoice issue, not the payment due date. Totals are separated by currency.</p>
  </section>
  <section className="panel mt-4 p-5">
   <button className="button button-secondary" aria-expanded={showDetail} onClick={()=>setShowDetail(v=>!v)}>
    {showDetail?'Hide':'Review'} receivables detail</button>
   {showDetail&&<div className="mt-4"><ReceivablesDetail/></div>}
  </section></>;
}

const detailSchema=z.object({
 monthBasis:z.literal('UTC'),
 openInvoices:z.array(z.object({revisionId:z.string().uuid(),number:z.string().nullable(),currency:z.string(),
  issuedAt:z.string(),ageDays:z.number().int(),outstandingMinor:units})),
 months:z.array(z.object({month:z.string(),currency:z.string(),invoicedMinor:units,verifiedMinor:units,refundedMinor:units})),
});
function ReceivablesDetail() {
 const {site}=useStaff();
 const detail=useQuery({queryKey:['vehicle-finance-detail',site.id],
  queryFn:()=>request(sitePath(site.id)+'/vehicle-finance-report/detail',detailSchema),retry:false});
 if(detail.isPending)return <Loading label="Loading receivables detail"/>;
 if(detail.isError&&detail.error instanceof ApiError&&detail.error.status===403)
  return <p>Detailed reports require current Finance reporting and invoice-read permissions.</p>;
 if(detail.isError)return <Failure error={detail.error} retry={()=>void detail.refetch()}/>;
 const buckets=['0–30 days','31–60 days','61–90 days','Over 90 days'];
 const amounts=new Map<string,bigint[]>();
 for(const invoice of detail.data.openInvoices){
  const values=amounts.get(invoice.currency)??[0n,0n,0n,0n];
  const bucket=invoice.ageDays<=30?0:invoice.ageDays<=60?1:invoice.ageDays<=90?2:3;
  values[bucket]=values[bucket]!+BigInt(invoice.outstandingMinor);amounts.set(invoice.currency,values);
 }
 return <div className="space-y-5">
  <section><h3 className="font-semibold">Outstanding by invoice age</h3>
   {[...amounts].map(([currency,values])=><dl key={currency} className="mt-2 grid gap-2 sm:grid-cols-4">
    {values.map((v,i)=><div key={i}><dt>{buckets[i]}</dt><dd>{displayAmount(v.toString(),currency)}</dd></div>)}</dl>)}
   {!amounts.size&&<p>No outstanding invoices.</p>}
   <ul className="mt-3 divide-y">{detail.data.openInvoices.map(i=><li key={i.revisionId} className="py-2">
    <Link className="text-emerald-800 underline" to={`/sites/${site.id}/vehicle-billing/invoice/${i.revisionId}`}>{i.number??'Issued invoice'}</Link>
    {' · '}{displayAmount(i.outstandingMinor,i.currency)} · {Math.max(0,i.ageDays)} days</li>)}</ul>
  </section>
  <section><h3 className="font-semibold">Monthly activity</h3>
   <p className="text-sm">Months use UTC. Collection ratio compares verified payments received with invoices issued in the same month. It can exceed 100%.</p>
   <ul className="divide-y">{detail.data.months.map(m=>{
    const invoiced=BigInt(m.invoicedMinor),received=BigInt(m.verifiedMinor);
    const ratio=invoiced?((received*1000n/invoiced)/10n).toString() + '.'+((received*1000n/invoiced)%10n).toString()+'%':'Unavailable';
    return <li key={m.month+m.currency} className="py-3"><strong>{m.month} · {m.currency}</strong>
     <dl className="grid gap-2 sm:grid-cols-4"><div><dt>Invoiced</dt><dd>{displayAmount(m.invoicedMinor,m.currency)}</dd></div>
      <div><dt>Verified payments</dt><dd>{displayAmount(m.verifiedMinor,m.currency)}</dd></div>
      <div><dt>Refunds</dt><dd>{displayAmount(m.refundedMinor,m.currency)}</dd></div>
      <div><dt>Collection ratio</dt><dd>{ratio}</dd></div></dl></li>;
   })}</ul>
  </section>
 </div>;
}
