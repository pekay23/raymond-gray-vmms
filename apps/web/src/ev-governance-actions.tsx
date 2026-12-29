import { useState } from 'react';
import { z } from 'zod';
import { request } from './api';
import { Button, FormError, useOnline } from './ui';
const response=z.object({id:z.string().uuid(),version:z.number().int().positive()});
type Share={id:string;revision:number;recipientReference:string;createdAt:string;revokedAt:string|null};
export function EvGovernanceActions({path,version,revision,shares,onSaved}:{path:string;version:number;revision:number;shares:Share[];onSaved:()=>void}) {
 const online=useOnline(); const [decision,setDecision]=useState('more-information'); const [reference,setReference]=useState(''); const [reason,setReason]=useState(''); const [repair,setRepair]=useState(''); const [release,setRelease]=useState(''); const [summary,setSummary]=useState(''); const [shareTo,setShareTo]=useState(''); const [evidence,setEvidence]=useState(''); const [notice,setNotice]=useState(''); const [error,setError]=useState<unknown>(null); const [saved,setSaved]=useState(''); const [revokeId,setRevokeId]=useState('');
 async function post(endpoint:string,body:unknown){setError(null);try{await request(`${path}/${endpoint}`,response,{method:'POST',commandId:crypto.randomUUID(),body});setSaved('Saved.');onSaved();}catch(e){setError(e);}}
 return <section className="panel mt-5 grid gap-5 p-5"><h2 className="section-title">Governance and follow-up</h2>{saved&&<p role="status" className="text-emerald-800">{saved}</p>}
  <div className="grid gap-3"><h3 className="font-semibold">Insurer decision</h3><select value={decision} onChange={e=>setDecision(e.target.value)}><option>approved</option><option>declined</option><option>more-information</option><option>total-loss</option></select><input placeholder="Insurer reference" value={reference} onChange={e=>setReference(e.target.value)}/><input placeholder="Accepted evidence ID" value={evidence} onChange={e=>setEvidence(e.target.value)}/><textarea placeholder="Reason" value={reason} onChange={e=>setReason(e.target.value)}/><Button disabled={!online||!reference||!evidence||!reason} onClick={()=>void post('insurer-decisions',{expectedVersion:version,issuedRevision:revision,decision,insurerReference:reference,evidenceId:evidence,reason})}>Record decision</Button></div>
  <div className="grid gap-3 border-t pt-4"><h3 className="font-semibold">Post-repair verification</h3><input placeholder="Repair work-order ID" value={repair} onChange={e=>setRepair(e.target.value)}/><input placeholder="Technical release ID" value={release} onChange={e=>setRelease(e.target.value)}/><textarea placeholder="Verification summary" value={summary} onChange={e=>setSummary(e.target.value)}/><Button disabled={!online||!repair||!release||!summary||!evidence} onClick={()=>void post('post-repair-reports',{expectedVersion:version,assessmentRevision:revision,repairOrderId:repair,releaseId:release,evidenceIds:[evidence],verificationSummary:summary,reason})}>Issue post-repair report</Button></div>
  <div className="grid gap-3 border-t pt-4"><h3 className="font-semibold">Controlled sharing</h3><input placeholder="Recipient reference" value={shareTo} onChange={e=>setShareTo(e.target.value)}/><Button disabled={!online||!shareTo||!evidence} onClick={()=>void post('shares',{expectedVersion:version,revision,recipientReference:shareTo,evidenceId:evidence,reason:reason||'Controlled report sharing'})}>Record share</Button></div>
  <div className="grid gap-3 border-t pt-4"><h3 className="font-semibold">Share history and revocation</h3>
    <p className="text-sm text-zinc-600">Revocation preserves the disclosure record. It cannot retrieve copies already delivered externally.</p>
    {shares.length===0?<p>No recorded shares.</p>:<ul className="divide-y">{shares.map(share=><li key={share.id} className="py-2">
      Revision {share.revision} · {share.recipientReference} · {share.revokedAt?'Revoked':'Recorded'} · {new Date(share.createdAt).toLocaleString()}
    </li>)}</ul>}
    <label>Share to revoke<select value={revokeId} onChange={e=>setRevokeId(e.target.value)}><option value="">Select a recorded share</option>
      {shares.filter(s=>!s.revokedAt).map(s=><option key={s.id} value={s.id}>Revision {s.revision} · {s.recipientReference} · {new Date(s.createdAt).toLocaleString()}</option>)}
    </select></label>
    <p className="text-sm">Use the accepted case evidence and reason above.</p>
    <Button disabled={!online||!revokeId||!evidence||!reason} onClick={()=>void post('share-revocations',{expectedVersion:version,shareId:revokeId,evidenceId:evidence,reason})}>Record revocation</Button>
  </div>
  <div className="grid gap-3 border-t pt-4"><h3 className="font-semibold">Supersession acknowledgement</h3><input placeholder="Supersession notice ID" value={notice} onChange={e=>setNotice(e.target.value)}/><Button disabled={!online||!notice||!evidence} onClick={()=>void post('notice-acknowledgements',{expectedVersion:version,noticeId:notice,evidenceId:evidence,reason:reason||'Supersession acknowledged'})}>Acknowledge notice</Button></div>
  <FormError error={error}/></section>;
}
