import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router-dom';
import {z} from 'zod';
import {ApiError,request,sitePath} from './api';
import {recordedMoney} from './record-presentation';
import {Empty,Failure,Loading,PageHeading} from './ui';
import {useStaff} from './workspace';

const id=z.string().uuid(),money=z.string().regex(/^[0-9]+$/);
const amount=z.object({currency:z.string(),amountMinor:money});
const summary=z.object({
 invoices:z.array(amount.extend({revisionId:id,invoiceId:id,number:z.string().nullable(),state:z.string()})),
 sources:z.array(amount.extend({id,kind:z.string()})),
 allocations:z.array(amount.extend({id,invoiceNumber:z.string().nullable(),receiptId:id.nullable(),receiptNumber:z.string().nullable()})),
});
const labels:Record<string,string>={'authorised-attendance':'Attendance','approved-labour':'Labour','issued-part':'Issued part',
 'authorised-diagnostic':'Diagnostic work','approved-external':'External work'};
export function WorkOrderCommercialSummary({orderId}:{orderId:string}) {
 const {site}=useStaff(),base=sitePath(site.id)+'/vehicle-billing';
 const data=useQuery({queryKey:['work-order-commercial',site.id,orderId],
  queryFn:()=>request(base+'/work-orders/'+orderId,summary),retry:false});
 if(data.isError&&data.error instanceof ApiError&&data.error.status===403)return null;
 return <section className="panel mb-5 space-y-3 p-5">
  <h2 className="section-title">Billing for this work order</h2>
  {data.isPending?<Loading label="Loading billing summary"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:
   !data.data.invoices.length&&!data.data.sources.length?<Empty title="No billing records">Approved charges and invoices will appear here.</Empty>:<>
    {data.data.sources.length>0&&<div><h3 className="font-semibold">Approved charges</h3><ul className="divide-y">
     {data.data.sources.map(s=><li key={s.id}><Link className="flex flex-wrap justify-between gap-2 py-2 text-emerald-800 underline"
      to={'/sites/'+site.id+'/vehicle-billing/charge/'+s.id}><span>{labels[s.kind]??'Charge'}</span>
      <span>{recordedMoney(s.amountMinor,s.currency)}</span></Link></li>)}</ul></div>}
    {data.data.invoices.length>0&&<div><h3 className="font-semibold">Invoices</h3><ul className="divide-y">
     {data.data.invoices.map(i=><li key={i.revisionId} className="py-2">
      {i.state==='issued'?<Link className="text-emerald-800 underline" to={'/sites/'+site.id+'/vehicle-billing/invoice/'+i.revisionId}>{i.number??'Issued invoice'}</Link>:<span>{i.number??'Invoice preview'}</span>}
      {' · '}{i.state} · {recordedMoney(i.amountMinor,i.currency)}</li>)}</ul></div>}
    {data.data.allocations.length>0&&<div><h3 className="font-semibold">Payments allocated</h3><ul className="divide-y">
     {data.data.allocations.map(a=><li key={a.id} className="py-2">
      <Link className="text-emerald-800 underline" to={'/sites/'+site.id+'/vehicle-billing/allocation/'+a.id}>Allocation</Link>
      {' · '}{a.invoiceNumber??'Invoice'} · {recordedMoney(a.amountMinor,a.currency)}
      {a.receiptId&&<> · <Link className="text-emerald-800 underline" to={'/sites/'+site.id+'/vehicle-billing/receipt/'+a.receiptId}>{a.receiptNumber??'Receipt'}</Link></>}
     </li>)}</ul></div>}
   </>}
 </section>;
}
const payers=z.object({payers:z.array(z.object({id,name:z.string()}))});
const statement=z.object({payerName:z.string(),entries:z.array(z.object({id,reference:z.string().nullable(),
 kind:z.enum(['invoice','allocation','credit-note','refund']),currency:z.string(),amount:money,at:z.string()}))});
export function VehiclePayerStatements() {
 const {site}=useStaff(),[payer,setPayer]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const base=sitePath(site.id)+'/vehicle-billing/statements';
 const list=useQuery({queryKey:['statement-payers',site.id],queryFn:()=>request(base,payers),retry:false});
 const report=useQuery({queryKey:['payer-statement',site.id,payer],enabled:!!payer,
  queryFn:()=>request(base+'/'+payer,statement),retry:false});
 const dateKey=(at:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:site.timeZone,year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date(at)).reduce<Record<string,string>>((o,p)=>(o[p.type]=p.value,o),{});
 const day=(at:string)=>{const d=dateKey(at);return d.year+'-'+d.month+'-'+d.day;};
 const names={invoice:'Issued invoice',allocation:'Payment allocation','credit-note':'Credit note',refund:'Verified refund'};
 const balances:Record<string,bigint>={},opening:Record<string,bigint>={};
 const invalid=!!from&&!!to&&from>to;
 const rows=(report.data?.entries??[]).filter(e=>!to||day(e.at)<=to).flatMap(e=>{
  const change=(e.kind==='invoice'||e.kind==='refund'?1n:-1n)*BigInt(e.amount);
  balances[e.currency]=(balances[e.currency]??0n)+change;
  if(from&&day(e.at)<from){opening[e.currency]=balances[e.currency]!;return [];}
  return [{...e,change,balance:balances[e.currency]!}];
 });
 const moneyText=(n:bigint,c:string)=>recordedMoney(n.toString(),c);
 function download() {
  const safe=(v:string)=>'"'+(/^[=+@\-\t\r]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  const csv=[['Date','Reference','Type','Currency','Change','Balance'],
   ...rows.map(r=>[day(r.at),r.reference??'',names[r.kind],r.currency,moneyText(r.change,r.currency),moneyText(r.balance,r.currency)])]
   .map(row=>row.map(safe).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='payer-statement.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <><PageHeading eyebrow="Vehicle finance" title="Payer statements">Review issued invoices and allocated payments by payer and currency.</PageHeading>
  {list.isPending?<Loading label="Loading payers"/>:list.isError?<Failure error={list.error} retry={()=>void list.refetch()}/>:<>
   <section className="panel grid gap-4 p-5 sm:grid-cols-3">
    <label className="min-w-0">Payer<select value={payer} onChange={e=>setPayer(e.target.value)}><option value="">Select a payer</option>
     {list.data.payers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>From date<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
    <label>To date<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
   </section>
   {invalid&&<p role="alert">The end date must be on or after the start date.</p>}
   {payer&&!invalid&&(report.isPending?<Loading label="Loading statement"/>:report.isError?<Failure error={report.error} retry={()=>void report.refetch()}/>:
    <section className="panel mt-4 space-y-4 p-5">
     <h2 className="section-title">{report.data.payerName}</h2>
     <div className="flex flex-wrap gap-3 print:hidden"><button className="button button-secondary" onClick={download}>Export CSV</button>
      <button className="button button-secondary" onClick={()=>window.print()}>Print statement</button></div>
     {Object.entries(opening).map(([c,n])=><p key={c}>Opening balance · {moneyText(n,c)}</p>)}
     {rows.length?<ul className="divide-y">{rows.map(r=><li key={r.kind+r.id} className="grid gap-1 py-3 sm:grid-cols-3">
      <div><strong>{names[r.kind]}</strong><p className="text-sm">{day(r.at)} · {r.reference??'Reference unavailable'}</p></div>
      <span>{moneyText(r.change,r.currency)}</span><span>Balance {moneyText(r.balance,r.currency)}</span>
     </li>)}</ul>:<Empty title="No entries">No statement entries match these dates.</Empty>}
     {Object.entries(balances).map(([c,n])=><p key={c} className="font-semibold">Closing balance · {moneyText(n,c)}</p>)}
     <p className="text-sm">Unallocated payments are excluded. Credit notes and their verified refunds are shown separately.</p>
    </section>)}
  </>}
 </>;
}
