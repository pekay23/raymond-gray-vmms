import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { request, sitePath } from './api';
import { Button, FormError, useOnline } from './ui';
import {formatCurrencyMinorUnits} from './formatting';

const posted=z.object({periodId:z.string().uuid(),postedCount:z.number().int().positive(),grossMinor:z.string(),netMinor:z.string(),currency:z.string().optional()});

function displayTotal(value:string,currency:string) {
  try { return formatCurrencyMinorUnits(value,currency); }
  catch { return 'Unavailable for the recorded currency'; }
}

/** Finance-only action. The server independently checks period lock, grants, roster and statements. */
export function VehiclePayrollPayablePosting({siteId,periodId}:{siteId:string;periodId:string}) {
  const online=useOnline(),[reason,setReason]=useState(''),[result,setResult]=useState<z.infer<typeof posted>|null>(null);
  const attempt=useRef<{content:string;id:string}|null>(null);
  const mutation=useMutation({mutationFn:()=>{
    const content=JSON.stringify({reason});
    if(attempt.current?.content!==content)attempt.current={content,id:crypto.randomUUID()};
    return request(`${sitePath(siteId)}/vehicle-payroll/periods/${periodId}/payables`,posted,
      {method:'POST',commandId:attempt.current.id,body:{reason}});
  },onSuccess:value=>{setResult(value);attempt.current=null;}});
  return <section className="panel p-5" aria-labelledby="payable-posting-title">
    <h2 id="payable-posting-title" className="section-title">Post approved payroll liability</h2>
    <p className="mt-2 text-sm text-zinc-700">This records an amount owed to employees. It does not send a payment. The server requires a locked period and independently approved statements. The server verifies the approved calculation, including top-ups and deductions. Unreconciled changes block posting.</p>
    {result?<p className="mt-4 text-sm text-emerald-800" role="status">
      Recorded {result.postedCount} employee payable{result.postedCount===1?'':'s'} for this period. {result.currency&&<>Net total is {displayTotal(result.netMinor,result.currency)}.</>}
    </p>:<form className="mt-4 grid gap-3" onSubmit={event=>{event.preventDefault();mutation.mutate();}}>
      <label className="grid gap-1 text-sm font-medium" htmlFor="payable-reason">Posting reason
        <textarea id="payable-reason" className="rounded border p-2" required minLength={1} maxLength={1000}
          value={reason} onChange={event=>setReason(event.target.value)}/></label>
      <FormError error={mutation.error}/>
      {!online&&<p role="status" className="text-sm text-amber-800">Reconnect before posting payroll liabilities.</p>}
      <Button type="submit" disabled={!online||mutation.isPending||!reason.trim()}>{mutation.isPending?'Posting…':'Post payroll liabilities'}</Button>
    </form>}
  </section>;
}
