import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { z } from 'zod';
import { request, sitePath } from './api';
import { Button, Empty, Failure, Loading, PageHeading, useOnline, useToast } from './ui';
import { recordedMoney } from './record-presentation';
import { parseCurrencyAmountToMinorUnits } from './formatting';
import { useStaff } from './workspace';

const id=z.string().uuid();
const resultSchema=z.object({
  canAccess:z.boolean(),actions:z.array(z.string()),
  items:z.array(z.object({id,agreementId:id,reservationId:id,amountMinor:z.string(),currency:z.string(),
    state:z.enum(['submitted','approved','rejected','settled']),version:z.number().int().positive()})),
  choices:z.array(z.object({agreementId:id,reservationId:id,currency:z.string(),maximumMinor:z.string()})),
});
const receipt=z.object({id,version:z.number().int().positive(),state:z.string()});

export function PartnerClaimsNav({siteId}:{siteId:string}) {
  const data=useQuery({queryKey:['partner-claims',siteId],queryFn:()=>request(`${sitePath(siteId)}/partner-claims`,resultSchema),retry:false});
  return data.data?.canAccess?<NavLink className="nav-link" to={`/sites/${siteId}/partner-claims`}>Partner claims</NavLink>:null;
}

export function PartnerClaims() {
  const {site}=useStaff(),cache=useQueryClient(),notify=useToast(),online=useOnline();
  const path=`${sitePath(site.id)}/partner-claims`;
  const data=useQuery({queryKey:['partner-claims',site.id],queryFn:()=>request(path,resultSchema),retry:false});
  const [choice,setChoice]=useState(''),[amount,setAmount]=useState(''),[reason,setReason]=useState('');
  const [selected,setSelected]=useState(''),[decision,setDecision]=useState<'approve'|'reject'>('approve');
  const [evidence,setEvidence]=useState(''),[reference,setReference]=useState('');
  const attempt=useRef<{fingerprint:string;key:string;claimId:string}|null>(null);
  const command=useMutation({mutationFn:({url,body}:{url:string;body:Record<string,unknown>})=>{
    const fingerprint=JSON.stringify([url,body]);
    if(!attempt.current||attempt.current.fingerprint!==fingerprint)
      attempt.current={fingerprint,key:crypto.randomUUID(),claimId:crypto.randomUUID()};
    const payload=url===path?{...body,claimId:attempt.current.claimId}:body;
    return request(url,receipt,{method:'POST',commandId:attempt.current.key,body:payload});
  },onSuccess:()=>{
    attempt.current=null;setSelected('');setChoice('');setAmount('');setReason('');setEvidence('');setReference('');
    void cache.invalidateQueries({queryKey:['partner-claims',site.id]});notify('Partner claim updated.');
  }});
  const chosen=data.data?.choices.find(c=>c.reservationId===choice);
  const active=data.data?.items.find(c=>c.id===selected);
  const [amountError,setAmountError]=useState('');
  function submit(event:FormEvent) {
    event.preventDefault();
    if(!chosen)return;
    try {if(BigInt(parseCurrencyAmountToMinorUnits(amount,chosen.currency))===0n)throw new Error('Enter a positive amount.');setAmountError('');} catch(error){setAmountError(error instanceof Error?error.message:'Invalid amount.');return;}
    command.mutate({url:path,body:{agreementId:chosen.agreementId,reservationId:chosen.reservationId,
      amountMinor:parseCurrencyAmountToMinorUnits(amount,chosen.currency),currency:chosen.currency,reason}});
  }
  function review(event:FormEvent) {
    event.preventDefault();if(!active)return;
    command.mutate(active.state==='submitted'
      ?{url:`${path}/${active.id}/review`,body:{expectedVersion:active.version,decision,evidenceId:evidence||null,reason}}
      :{url:`${path}/${active.id}/settlement`,body:{expectedVersion:active.version,evidenceId:evidence,reference,reason}});
  }
  return <><PageHeading eyebrow="Partner operations" title="Partner claims">Review claims against approved agreements and record verified external settlement.</PageHeading>
    {data.isPending?<Loading label="Loading partner claims"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:
      !data.data.canAccess?<Empty title="Access unavailable">A current named manager assignment or partner claims grant is required.</Empty>:<>
      {data.data.choices.length>0&&<form className="panel space-y-4 p-5" onSubmit={submit}>
        <h2 className="section-title">Submit a claim</h2>
        <label>Released reservation<select required value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Select a reservation</option>
          {data.data.choices.map((c,i)=><option key={c.reservationId} value={c.reservationId}>Reservation {i+1} · maximum {recordedMoney(c.maximumMinor,c.currency)}</option>)}</select></label>
        <label>Amount {chosen?`(${chosen.currency})`:''}<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        {amountError&&<p role="alert">{amountError}</p>}
        <label>Reason<textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <Button disabled={!online||command.isPending||!chosen}>Submit claim</Button>
      </form>}
      {active&&<form className="panel mt-5 space-y-4 p-5" onSubmit={review}>
        <h2 className="section-title">{active.state==='submitted'?'Review claim':'Record external settlement'}</h2>
        {active.state==='submitted'&&<label>Decision<select value={decision} onChange={e=>setDecision(e.target.value==='reject'?'reject':'approve')}><option value="approve">Approve</option><option value="reject">Reject</option></select></label>}
        <label>Accepted evidence ID<input required={active.state==='approved'||decision==='approve'} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Evidence UUID"/></label>
        {active.state==='approved'&&<label>External settlement reference<input required value={reference} onChange={e=>setReference(e.target.value)}/></label>}
        <label>Decision reason<textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <div className="flex gap-3"><Button disabled={!online||command.isPending}>Save decision</Button>
          <Button variant="secondary" onClick={()=>{setSelected('');setReason('');setEvidence('');setReference('');}}>Cancel</Button></div>
      </form>}
      {command.isError&&<Failure error={command.error} retry={()=>{if(command.variables)command.mutate(command.variables);}}/>}
      <section className="panel mt-5 p-5"><h2 className="section-title">Claims</h2>
        {data.data.items.length===0?<Empty title="No claims">Claims for your authorised agreements appear here.</Empty>:
          <ul className="divide-y divide-zinc-200">{data.data.items.map(c=><li key={c.id} className="py-3">
            <strong>{recordedMoney(c.amountMinor,c.currency)}</strong><p className="text-sm">{c.state} · Version {c.version}</p>
            {((c.state==='submitted'&&data.data.actions.includes('partner.claim.review'))||
              (c.state==='approved'&&data.data.actions.includes('partner.claim.settle')))&&
              <Button variant="secondary" onClick={()=>{setSelected(c.id);setReason('');setEvidence('');setReference('');}}>Open decision</Button>}
          </li>)}</ul>}
      </section></>}
  </>;
}
