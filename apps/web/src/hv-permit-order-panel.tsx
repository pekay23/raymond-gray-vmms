import {useRef} from 'react';
import {evidenceEnabled} from './evidence-capability';
import {hvEvidenceBlocker} from './hv-evidence-readiness';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {request,orderPath,type WorkOrder} from './api';
import {Button,Failure,FormError,Loading,useOnline,useToast} from './ui';
import {useStaff} from './workspace';

const id=z.string().uuid();
const response=z.object({permits:z.array(z.object({id,version:z.number().int().positive(),
 state:z.enum(['proposed','issued','suspended','closed','revoked']),actor:z.string(),recordedAt:z.string(),
 validUntil:z.string(),equipmentEvidenceId:id,scopeRevisionId:id})),
 capabilities:z.object({issue:z.boolean(),review:z.boolean(),suspend:z.boolean(),close:z.boolean(),revoke:z.boolean()})});
const result=z.object({id,version:z.number().int(),state:z.string()});
export function useHvPermits(orderId:string,enabled:boolean){
 const {site}=useStaff();
 return useQuery({queryKey:['hv-permits',site.id,orderId],queryFn:()=>request(orderPath(site.id,orderId)+'/hv-permits',response),
  enabled,retry:false,staleTime:0});
}
export function HvPermitOrderPanel({order,scopeId,scopeDigest,canPropose,query}:{order:WorkOrder;scopeId:string;scopeDigest:string;canPropose:boolean;
 query:ReturnType<typeof useHvPermits>}){
 const {site}=useStaff(),online=useOnline(),client=useQueryClient(),notify=useToast();
 const attempt=useRef<{body:string;key:string}|null>(null);
 const save=useMutation({mutationFn:(body:unknown)=>{
  const content=JSON.stringify(body);
  if(attempt.current?.body!==content)attempt.current={body:content,key:crypto.randomUUID()};
  return request(orderPath(site.id,order.id)+'/hv-permits',result,{method:'POST',commandId:attempt.current.key,body});
 },onSuccess:()=>{attempt.current=null;void client.invalidateQueries({queryKey:['hv-permits',site.id,order.id]});
  void client.invalidateQueries({queryKey:['g2-review-queue',site.id]});
  void client.invalidateQueries({queryKey:['g2-decisions',site.id,order.id]});notify('HV permit decision recorded.');}});
 if(!online)return <p role="status">Connect to review HV permits.</p>;
 if(query.isPending)return <Loading label="Loading HV permits"/>;
 if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
 const {permits,capabilities:c}=query.data;
 const evidence=order.evidence.filter(e=>e.attachedAt&&e.state==='accepted');
 const evidenceBlocker=hvEvidenceBlocker(evidenceEnabled,evidence.length);
 const select=(name:string,label:string)=><label>{label}<select name={name} required defaultValue="">
  <option value="" disabled>Select accepted evidence</option>
  {evidence.map(e=><option key={e.evidenceId} value={e.evidenceId}>{e.displayName}</option>)}
 </select></label>;
 return <section className="space-y-3 rounded-lg border border-zinc-300 p-4" aria-label="HV permits">
  <h4 className="font-semibold">High-voltage permit</h4>
  <p className="text-sm">A nominated, qualified issuer proposes the permit. A separate authorised reviewer issues it. Dispatch checks the current permit again.</p>
  {permits.map(p=><div key={p.id} className="space-y-2 border-t pt-3 text-sm">
   <p><strong>{p.state}</strong> · {p.actor} · Valid until {new Date(p.validUntil).toLocaleString()}</p>
   <form className="space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
    save.mutate({action:String(f.get('action')),id:p.id,expectedVersion:p.version,reason:String(f.get('reason'))});}}>
    {((p.state==='proposed'&&c.review)||((p.state==='issued')&&(c.suspend||c.close||c.revoke))||
      (p.state==='suspended'&&(c.close||c.revoke))||(p.state==='proposed'&&c.revoke))&&<>
     <label>Decision<select name="action" required defaultValue=""><option value="" disabled>Select decision</option>
      {p.state==='proposed'&&c.review&&<option value="issue">Issue permit</option>}
      {p.state==='issued'&&c.suspend&&<option value="suspend">Suspend permit</option>}
      {['issued','suspended'].includes(p.state)&&c.close&&<option value="close">Close permit</option>}
      {['proposed','issued','suspended'].includes(p.state)&&c.revoke&&<option value="revoke">Revoke permit</option>}
     </select></label>
     <label>Decision reason<textarea name="reason" required maxLength={1000}/></label>
     <Button type="submit" disabled={save.isPending||!site.canWrite}>Record decision</Button>
    </>}
   </form>
  </div>)}
  {canPropose&&c.issue&&!permits.some(p=>p.state==='issued'||p.state==='proposed')&&evidenceBlocker&&
   <p role="status" className="text-sm">{evidenceBlocker}</p>}
  {canPropose&&c.issue&&!evidenceBlocker&&!permits.some(p=>p.state==='issued'||p.state==='proposed')&&<form className="grid gap-3" onSubmit={e=>{
   e.preventDefault();const f=new FormData(e.currentTarget),until=new Date(String(f.get('until')));
   if(!Number.isFinite(until.getTime()))return;
   save.mutate({action:'propose',scopeRevisionId:scopeId,scopeDigest,validUntil:until.toISOString(),
    equipmentEvidenceId:String(f.get('equipment')),emergencyEvidenceId:String(f.get('emergency')),
    supervisionEvidenceId:String(f.get('supervision')),reason:String(f.get('reason'))});
  }}>
   <h5 className="font-medium">Propose permit for this scope</h5>
   <label>Valid until (device local time)<input type="datetime-local" name="until" required/></label>
   {select('equipment','Equipment verification')}{select('emergency','Emergency coverage evidence')}
   {select('supervision','Supervision evidence')}
   <label>Reason<textarea name="reason" required maxLength={1000}/></label>
   <Button type="submit" disabled={save.isPending||!site.canWrite}>Submit for independent review</Button>
  </form>}
  <FormError error={save.error}/>
 </section>;
}
