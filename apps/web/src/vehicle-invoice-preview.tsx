import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { z } from 'zod';
import { request, sitePath } from './api';
import { formatCurrencyMinorUnits } from './formatting';
import { Link } from './site-links';
import { ReportBrand } from './report-brand';
import { Empty, Failure, Loading } from './ui';
import { useStaff } from './workspace';

const id = z.uuid();
const preview = z.object({
  workOrderReference: z.string(), payer: z.string().nullable(),
  snapshot: z.object({
    workOrderId: id, payerId: id.nullable(), policyId: id.nullable(),
    lines: z.array(z.object({ id, sourceRecordId: id, kind: z.string(), currency: z.string(),
      amountMinor: z.string(), linked: z.boolean() })),
  }),
  snapshotHash: z.string(), blockers: z.array(z.string()), currency: z.string().nullable(),
  subtotalMinor: z.string().nullable(), issuable: z.literal(false),
});

export function VehicleInvoicePreview() {
  const { site } = useStaff(), { orderId } = useParams();
  const valid = id.safeParse(orderId);
  const data = useQuery({
    queryKey: ['vehicle-invoice-preview', site.id, orderId], enabled: valid.success, retry: false,
    queryFn: () => request(sitePath(site.id) + '/vehicle-billing/invoice-preview/' + orderId, preview),
  });
  return <>
    <Link className="mb-4 inline-block font-semibold text-emerald-800 underline"
      to={'/sites/' + site.id + '/vehicle-billing'}>Back to billing</Link>
    {!valid.success ? <Empty title="Preview unavailable">Return to billing.</Empty> :
      data.isPending ? <Loading label="Loading invoice preview" /> :
      data.isError ? <Failure error={data.error} retry={() => void data.refetch()} /> : <>
      <div className="mb-4 flex flex-wrap gap-3">
        <button className="btn-secondary" onClick={() => void data.refetch()}>Refresh preview</button>
        <button className="btn-primary" onClick={() => window.print()}>Print preview</button>
      </div>
      <article className="panel overview-report space-y-4 p-5 sm:p-7">
        <ReportBrand />
        <h1 className="text-2xl font-bold">Preview — not an invoice</h1>
        <p>Work order {data.data.workOrderReference}</p>
        <p>Paying client · {data.data.payer ?? 'Not confirmed'}</p>
        <table className="w-full text-left">
          <thead><tr><th className="py-2">Approved charge</th><th className="py-2 text-right">Amount</th></tr></thead>
          <tbody>{data.data.snapshot.lines.map(line => <tr key={line.id} className="border-t">
            <td className="py-2">{line.kind.replaceAll('-', ' ')}{line.linked && ' · Already invoiced'}</td>
            <td className="py-2 text-right">{formatCurrencyMinorUnits(line.amountMinor, line.currency)}</td>
          </tr>)}</tbody>
        </table>
        {data.data.subtotalMinor !== null && data.data.currency &&
          <p className="font-semibold">Charge subtotal · {formatCurrencyMinorUnits(data.data.subtotalMinor, data.data.currency)}</p>}
        {!!data.data.blockers.length && <section><h2 className="font-semibold">Needs attention</h2>
          <ul className="list-disc pl-5">{data.data.blockers.map(b => <li key={b}>{b}</li>)}</ul></section>}
        <p className="text-sm">This preview has no invoice number or tax calculation and cannot be issued or emailed.</p>
      </article>
      </>}
  </>;
}
