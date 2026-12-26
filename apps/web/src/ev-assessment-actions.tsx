import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { request } from './api';
import { Button, FormError, useOnline } from './ui';

const result=z.object({id:z.string().uuid(),version:z.number().int().positive(),revision:z.number().int().positive(),state:z.enum(['draft','issued'])});
type Check={code:string;group:'initial-safety'|'battery-hv'|'powertrain-electronics'|'mechanical-body'|'other';result:'satisfactory'|'defect'|'not-tested'|'not-applicable'|'inconclusive';notes:string;evidenceIds:string[]};
const blankCheck=():Check=>({code:'',group:'initial-safety',result:'not-tested',notes:'',evidenceIds:[]});

export function EvAssessmentActions({path,siteId,caseId,version,draftRevision,canIssue}:{path:string;siteId:string;caseId:string;version:number;draftRevision:number|null;canIssue:boolean}) {
  const client=useQueryClient(),online=useOnline();
  const templates=useQuery({queryKey:['ev-assessment-templates',siteId],queryFn:()=>request(`/sites/${siteId}/ev-assessment-templates`,
    z.array(z.object({id:z.string().uuid(),templateKey:z.string(),revision:z.number().int(),approvedBy:z.string().uuid().nullable(),effectiveFrom:z.string().nullable(),
      content:z.object({name:z.string(),checks:z.array(z.object({code:z.string(),group:z.enum(['initial-safety','battery-hv','powertrain-electronics','mechanical-body','other']),required:z.boolean(),evidenceRequired:z.boolean(),allowNotApplicable:z.boolean()}))})}))),retry:false});
  const [templateRevisionId,setTemplate]=useState('');
  const [incidentSummary,setIncident]=useState('');
  const [oemReference,setOem]=useState('');
  const [vehicleCategory,setCategory]=useState<'BEV'|'HEV'|'PHEV'|'EREV'>('BEV');
  const [recommendation,setRecommendation]=useState<'repairable'|'further-investigation'|'non-repairable'|''>('');
  const [economicStatus,setEconomic]=useState<'not-evaluated'|'potentially-economical'|'potential-total-loss'>('not-evaluated');
  const [safetyHoldOpen,setHold]=useState(true);
  const [checks,setChecks]=useState<Check[]>([blankCheck()]);
  const [reason,setReason]=useState('');
  const [reviewReason,setReviewReason]=useState('');
  const [saved,setSaved]=useState<string|null>(null);
  const draftAttempt=useRef<{fingerprint:string;id:string}|null>(null);
  const issueAttempt=useRef<{fingerprint:string;id:string}|null>(null);
  const draft=useMutation({mutationFn:()=>{
    const body={expectedVersion:version,reason,content:{templateRevisionId,vehicleCategory,incidentSummary,oemReference:oemReference||null,
      checks,safetyHoldOpen,technicalRecommendation:recommendation||null,economicStatus,limitations:[]}};
    const fingerprint=JSON.stringify(body);
    if(draftAttempt.current?.fingerprint!==fingerprint)draftAttempt.current={fingerprint,id:crypto.randomUUID()};
    return request(`${path}/drafts`,result,{method:'POST',commandId:draftAttempt.current.id,body});
  },onSuccess:data=>{draftAttempt.current=null;setSaved(`Draft revision ${data.revision} saved.`);
    void client.invalidateQueries({queryKey:['ev-assessment',siteId,caseId]});}});
  const issue=useMutation({mutationFn:()=>{
    const body={expectedVersion:version,draftRevision,reviewReason};
    const fingerprint=JSON.stringify(body);
    if(issueAttempt.current?.fingerprint!==fingerprint)issueAttempt.current={fingerprint,id:crypto.randomUUID()};
    return request(`${path}/issues`,result,{method:'POST',commandId:issueAttempt.current.id,body});
  },onSuccess:data=>{issueAttempt.current=null;setSaved(`Report revision ${data.revision} issued.`);
    void client.invalidateQueries({queryKey:['ev-assessment',siteId,caseId]});}});
  function update(index:number,patch:Partial<Check>){setChecks(previous=>previous.map((item,i)=>i===index?{...item,...patch}:item));}
  return <section className="panel mt-5 p-5" aria-labelledby="ev-actions-title">
    <h2 id="ev-actions-title" className="section-title">Assessment work</h2>
    <p className="mt-2 text-sm text-zinc-600">Record explicit outcomes. Not tested and inconclusive results remain visible and prevent report issue.</p>
    {saved&&<p className="mt-3 text-sm text-emerald-800" role="status">{saved}</p>}
    <form className="mt-5 grid gap-4" onSubmit={event=>{event.preventDefault();draft.mutate();}}>
      <label className="grid gap-1 text-sm font-medium">Approved assessment template
        <select required className="rounded border p-2" value={templateRevisionId} onChange={event=>{
          const selected=templates.data?.find(item=>item.id===event.target.value);
          setTemplate(event.target.value);
          if(selected)setChecks(selected.content.checks.map(check=>({code:check.code,group:check.group,result:'not-tested',notes:'',evidenceIds:[]})));
        }}>
          <option value="">Choose an effective template</option>
          {templates.data?.filter(item=>item.approvedBy&&item.effectiveFrom&&Date.parse(item.effectiveFrom)<=Date.now())
            .map(item=><option key={item.id} value={item.id}>{item.content.name} · revision {item.revision}</option>)}
        </select></label>
      {templates.isError&&<p role="alert" className="text-sm text-red-700">Templates could not be loaded. Retry after reconnecting.</p>}
      {templates.data?.length===0&&<p className="text-sm text-amber-800">Technical management must approve an assessment template before a draft can be saved.</p>}
      <label className="grid gap-1 text-sm font-medium">Vehicle type
        <select className="rounded border p-2" value={vehicleCategory} onChange={event=>setCategory(event.target.value as typeof vehicleCategory)}>
          {(['BEV','HEV','PHEV','EREV'] as const).map(value=><option key={value}>{value}</option>)}
        </select></label>
      <label className="grid gap-1 text-sm font-medium">Incident summary
        <textarea required maxLength={500} className="rounded border p-2" value={incidentSummary} onChange={event=>setIncident(event.target.value)} /></label>
      <label className="grid gap-1 text-sm font-medium">Manufacturer reference
        <input className="rounded border p-2" value={oemReference} onChange={event=>setOem(event.target.value)} /></label>
      {checks.map((check,index)=><fieldset key={index} className="grid gap-3 rounded border p-4">
        <legend className="font-semibold">Assessment check {index+1}</legend>
        <label className="grid gap-1 text-sm">Check code<input required className="rounded border p-2" value={check.code} onChange={event=>update(index,{code:event.target.value})}/></label>
        <label className="grid gap-1 text-sm">System group<select className="rounded border p-2" value={check.group} onChange={event=>update(index,{group:event.target.value as Check['group']})}>
          {(['initial-safety','battery-hv','powertrain-electronics','mechanical-body','other'] as const).map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm">Outcome<select className="rounded border p-2" value={check.result} onChange={event=>update(index,{result:event.target.value as Check['result']})}>
          {(['satisfactory','defect','not-tested','not-applicable','inconclusive'] as const).map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm">Observation<textarea required className="rounded border p-2" value={check.notes} onChange={event=>update(index,{notes:event.target.value})}/></label>
        <label className="grid gap-1 text-sm">Accepted evidence IDs, comma separated<input className="rounded border p-2" value={check.evidenceIds.join(', ')} onChange={event=>update(index,{evidenceIds:event.target.value.split(',').map(value=>value.trim()).filter(Boolean)})}/></label>
      </fieldset>)}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={safetyHoldOpen} onChange={event=>setHold(event.target.checked)}/>Safety hold remains open</label>
      <label className="grid gap-1 text-sm">Technical recommendation<select className="rounded border p-2" value={recommendation} onChange={event=>setRecommendation(event.target.value as typeof recommendation)}>
        <option value="">Further review needed</option><option value="repairable">Repairable within scope</option><option value="further-investigation">Further investigation</option><option value="non-repairable">Technically non-repairable</option>
      </select></label>
      <label className="grid gap-1 text-sm">Economic comparison<select className="rounded border p-2" value={economicStatus} onChange={event=>setEconomic(event.target.value as typeof economicStatus)}>
        <option value="not-evaluated">Not evaluated</option><option value="potentially-economical">Potentially economical</option><option value="potential-total-loss">Potential total loss</option>
      </select></label>
      <label className="grid gap-1 text-sm">Reason for draft revision<input required className="rounded border p-2" value={reason} onChange={event=>setReason(event.target.value)}/></label>
      <FormError error={draft.error}/>
      <Button type="submit" disabled={!online||draft.isPending||!templateRevisionId}>{draft.isPending?'Saving…':'Save assessment draft'}</Button>
    </form>
    {draftRevision!==null&&canIssue&&<form className="mt-6 grid gap-3 border-t pt-5" onSubmit={event=>{event.preventDefault();issue.mutate();}}>
      <h3 className="font-semibold">Independent report review</h3>
      <p className="text-sm text-zinc-600">The server checks reviewer authority, findings, evidence, current holds and report signing configuration.</p>
      <label className="grid gap-1 text-sm">Review decision and reason<input required className="rounded border p-2" value={reviewReason} onChange={event=>setReviewReason(event.target.value)}/></label>
      <FormError error={issue.error}/>
      <Button type="submit" disabled={!online||issue.isPending}>{issue.isPending?'Issuing…':`Review and issue draft ${draftRevision}`}</Button>
    </form>}
  </section>;
}
