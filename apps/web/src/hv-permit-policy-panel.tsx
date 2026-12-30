import {useRef} from 'react';
import {evidenceEnabled} from './evidence-capability';
import {hvEvidenceBlocker} from './hv-evidence-readiness';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {ApiError,request,sitePath} from './api';
import {useStaff} from './workspace';
import {Button,Failure,FormError,useOnline,useToast} from './ui';

const id=z.string().uuid();
const settings=z.object({technicalPolicyId:id,evidenceId:id,maxValiditySeconds:z.number().int().positive(),
 issuerQualification:z.string(),reviewerQualification:z.string(),supervisorQualification:z.string()});
const schema=z.object({
 policies:z.array(z.object({id,version:z.number().int(),state:z.enum(['draft','approved','withdrawn']),settings,
  actor:z.string(),recordedAt:z.string()})),
 technicalPolicies:z.array(z.object({id,taskClass:z.string(),title:z.string()})),
 evidence:z.array(z.object({id,displayName:z.string()})),canDraft:z.boolean(),canApprove:z.boolean(),canWithdraw:z.boolean(),
});
const result=z.object({id,version:z.number().int(),state:z.enum(['draft','approved','withdrawn'])});
export function HvPermitPolicyPanel(){
 const {site}=useStaff(),online=useOnline(),client=useQueryClient(),notify=useToast();
 const path=sitePath(site.id)+'/hv-permit-policies';
 const query=useQuery({queryKey:['hv-permit-policies',site.id],queryFn:()=>request(path,schema),enabled:online,retry:false});
 const attempt=useRef<{body:string;key:string}|null>(null);
 const save=useMutation({mutationFn:(body:unknown)=>{
  const content=JSON.stringify(body);
  if(attempt.current?.body!==content)attempt.current={body:content,key:crypto.randomUUID()};
  return request(path,result,{method:'POST',commandId:attempt.current.key,body});
 },onSuccess:()=>{attempt.current=null;void client.invalidateQueries({queryKey:['hv-permit-policies',site.id]});notify('HV permit policy recorded.');}});
 if(!online||query.isPending)return null;
 if(query.error instanceof ApiError&&query.error.status===403)return null;
 if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
 const data=query.data;
 const evidenceBlocker=hvEvidenceBlocker(evidenceEnabled,data.evidence.length);
 return <section className="panel space-y-4 p-5">
  <h2 className="section-title">HV permit policies</h2>
  <p className="text-sm">A separate authorised reviewer must approve each site policy. No validity period or qualification is assumed.</p>
  {data.policies.map(p=><details key={p.id} className="rounded-lg border p-3">
   <summary className="cursor-pointer font-medium">{data.technicalPolicies.find(t=>t.id===p.settings.technicalPolicyId)?.title??'Technical policy'} · {p.state} · {p.actor}</summary>
   <p className="text-sm">Maximum validity · {p.settings.maxValiditySeconds} seconds</p>
   <p className="text-sm">Qualifications · {p.settings.issuerQualification} / {p.settings.reviewerQualification} / {p.settings.supervisorQualification}</p>
   {((p.state==='draft'&&data.canApprove)||(p.state!=='withdrawn'&&data.canWithdraw))&&
    <form className="mt-3 space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
     save.mutate({action:String(f.get('action')),id:p.id,expectedVersion:p.version,reason:String(f.get('reason'))});}}>
     <label className="block">Decision<select name="action" required>
      {p.state==='draft'&&data.canApprove&&<option value="approve">Approve policy</option>}
      {data.canWithdraw&&<option value="withdraw">Withdraw policy</option>}
     </select></label>
     <label className="block">Reason<textarea name="reason" required maxLength={1000}/></label>
     <Button type="submit" disabled={save.isPending}>Record decision</Button>
    </form>}
  </details>)}
  {data.canDraft&&evidenceBlocker&&<p role="status" className="text-sm">{evidenceBlocker}</p>}
  {data.canDraft&&!evidenceBlocker&&data.technicalPolicies.length===0&&<p role="status" className="text-sm">An approved technical policy is required before drafting an HV permit policy.</p>}
  {data.canDraft&&!evidenceBlocker&&data.technicalPolicies.length>0&&<form className="grid gap-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
   save.mutate({action:'draft',settings:{technicalPolicyId:String(f.get('policy')),evidenceId:String(f.get('evidence')),
    maxValiditySeconds:Number(f.get('seconds')),issuerQualification:String(f.get('issuer')).trim(),
    reviewerQualification:String(f.get('reviewer')).trim(),supervisorQualification:String(f.get('supervisor')).trim()},
    reason:String(f.get('reason'))});}}>
   <h3 className="font-semibold">Draft site permit policy</h3>
   <label>Approved technical policy<select name="policy" required defaultValue=""><option value="" disabled>Select policy</option>
    {data.technicalPolicies.map(p=><option key={p.id} value={p.id}>{p.taskClass} · {p.title}</option>)}</select></label>
   <label>Accepted site policy evidence<select name="evidence" required defaultValue=""><option value="" disabled>Select evidence</option>
    {data.evidence.map(e=><option key={e.id} value={e.id}>{e.displayName}</option>)}</select></label>
   <label>Approved maximum validity (seconds)<input type="number" name="seconds" min="1" max="2147483647" required/></label>
   {(['issuer','reviewer','supervisor'] as const).map(k=><label key={k}>{k.charAt(0).toUpperCase()+k.slice(1)} qualification code
    <input name={k} required pattern="[A-Z0-9][A-Z0-9._-]{1,79}" maxLength={80}/></label>)}
   <label>Reason<textarea name="reason" required maxLength={1000}/></label>
   <Button type="submit" disabled={save.isPending||!site.canWrite}>Save policy draft</Button>
  </form>}
  <FormError error={save.error}/>
 </section>;
}
