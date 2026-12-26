import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request,sitePath } from './api';
import { Empty,Failure,Loading,PageHeading } from './ui';
import { useStaff } from './workspace';

const units=z.string().regex(/^-?[0-9]+$/);
const schema=z.object({ageBasis:z.literal('invoice-issued-date'),items:z.array(z.object({
 currency:z.string(),invoiceCount:z.number().int().nonnegative(),invoicedMinor:units,
 allocatedMinor:units,outstandingMinor:units,outstandingOver30DaysMinor:units,verifiedPaymentMinor:units,
}))});
export function VehicleFinanceReport() {
 const {site}=useStaff();
 const report=useQuery({queryKey:['vehicle-finance-report',site.id],
  queryFn:()=>request(`${sitePath(site.id)}/vehicle-finance-report`,schema),retry:false});
 return <><PageHeading eyebrow="Finance" title="Vehicle finance overview">Site totals from issued invoices and externally verified payments.</PageHeading>
  <section className="panel p-5">
   {report.isPending?<Loading label="Loading finance totals"/>:report.isError?<Failure error={report.error} retry={()=>void report.refetch()}/>:
    report.data.items.length===0?<Empty title="No posted finance records">Totals appear when authorised invoices and payments are recorded.</Empty>:
    <div className="space-y-6">{report.data.items.map(item=><section key={item.currency}>
      <h2 className="section-title">{item.currency}</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
       {Object.entries({'Issued invoices':String(item.invoiceCount),'Invoiced, minor units':item.invoicedMinor,
        'Allocated, minor units':item.allocatedMinor,'Outstanding, minor units':item.outstandingMinor,
        'Outstanding after 30 days, minor units':item.outstandingOver30DaysMinor,
        'Verified payments, minor units':item.verifiedPaymentMinor}).map(([label,value])=>
         <div key={label} className="rounded border border-zinc-200 p-3"><dt className="text-sm text-zinc-600">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
     </section>)}</div>}
   <p className="mt-4 text-sm text-zinc-600">Age is measured from invoice issue, not the payment due date. Totals are separated by currency.</p>
  </section></>;
}
