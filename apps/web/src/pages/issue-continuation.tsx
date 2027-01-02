import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, request } from '../api';
import { Button, dateTime, FormError, useOnline } from '../ui';
import { useStaff } from '../workspace';

const receipt=z.object({
  id:z.string().uuid(), version:z.number().int(), expiresAt:z.iso.datetime(),
  token:z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
});
const ids=z.object({
  vehicleId:z.string().uuid(), ownerAccountId:z.string().uuid(), evidenceId:z.string().uuid(),
});
type Props={path:string; requestId:string; version:number};

export function IssueContinuation(props:Props) {
  const [editing,setEditing]=useState(false);
  return editing ? <IssueForm {...props} close={()=>setEditing(false)}/> :
    <Button type="button" variant="secondary" onClick={()=>setEditing(true)}>Prepare secure owner link</Button>;
}

function IssueForm({path,requestId,version,close}:Props&{close:()=>void}) {
  const {site}=useStaff();
  const cache=useQueryClient();
  const online=useOnline();
  const [expectedVersion]=useState(version);
  const [error,setError]=useState<unknown>();
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<z.infer<typeof receipt>>();
  const attempt=useRef<{body:string;key:string}|null>(null);
  const changed=version!==(result?.version ?? expectedVersion);
  function refresh() {
    void cache.invalidateQueries({queryKey:['request-detail',site.id,requestId]});
    void cache.invalidateQueries({queryKey:['service-requests',site.id]});
  }
  // Keep the capability in this component only, never in query cache or a draft.
  useEffect(()=>{
    if (!result?.token) return;
    const clear=()=>setResult(previous=>previous && {...previous,token:undefined});
    const timer=window.setTimeout(clear,Math.max(0,Date.parse(result.expiresAt)-Date.now()));
    window.addEventListener('pagehide',clear);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('pagehide',clear);};
  },[result]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed || busy || !online || result) return;
    const fields=new FormData(event.currentTarget);
    const input=ids.safeParse(Object.fromEntries(fields));
    if (!input.success) return setError(new Error('Check the owner, vehicle and evidence IDs. Each must be a valid UUID.'));
    const body={...input.data,expectedVersion,customerSummary:String(fields.get('customerSummary')).trim()};
    const signature=JSON.stringify(body);
    if (attempt.current?.body!==signature) attempt.current={body:signature,key:crypto.randomUUID()};
    setBusy(true);
    setError(undefined);
    try {
      const issued=await request(path+'/continuations',receipt,{method:'POST',body,commandId:attempt.current.key});
      setResult(issued);
      refresh();
    } catch (failure) {
      setError(failure);
      if (failure instanceof ApiError && failure.status===409) refresh();
    } finally {setBusy(false);}
  }
  if (result) {
    return <div className="space-y-3 border-t pt-4">
      {result.token && version<=result.version ?
        <><p role="status">One-time link prepared. Expires {dateTime(result.expiresAt,site.timeZone)}. No message was sent.</p>
          <p>Share only through an approved channel with the verified owner. Closing hides this link.</p>
          <label>Secure owner link<input readOnly value={window.location.origin+'/?audience=owner#request-continuation='+result.token} onFocus={e=>e.currentTarget.select()}/></label></> :
        <p role="status">This link can no longer be shown. Review the request before issuing another.</p>}
      <Button type="button" onClick={close}>Dismiss owner link</Button>
    </div>;
  }
  return <form aria-label="Prepare secure owner link" className="space-y-3 border-t pt-4" onSubmit={submit} autoComplete="off">
    <h3 className="font-semibold">Prepare secure owner link</h3>
    <p>Requires owner access approval authority. Review the linked work order and accepted evidence. A new link invalidates the previous one.</p>
    <fieldset className="grid min-w-0 gap-3" disabled={changed || busy}>
      <label>Verified owner account ID<input required name="ownerAccountId" maxLength={36}/></label>
      <label>Work order vehicle ID<input required name="vehicleId" maxLength={36}/></label>
      <label>Accepted evidence ID<input required name="evidenceId" maxLength={36}/></label>
      <label>Summary for the owner<textarea required name="customerSummary" maxLength={1000} rows={3}/></label>
      <label><input required type="checkbox"/> I checked the owner, vehicle and evidence. This summary contains only information the owner may see.</label>
    </fieldset>
    {changed && <p role="alert">The request changed. Cancel and review it before continuing.</p>}
    {!online && <p role="status">Reconnect to issue a link.</p>}
    <FormError error={error}/>
    <div className="flex flex-wrap gap-2">
      <Button disabled={changed || busy || !online}>{busy?'Preparing…':'Issue one-time owner link'}</Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel owner link</Button>
    </div>
  </form>;
}
