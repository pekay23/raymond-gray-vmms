import {useRef,useState} from 'react';
import {evidenceEnabled} from './evidence-capability';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {ApiError,request} from './api';
import {Button,Failure,useOnline,useToast} from './ui';
import {useStaff} from './workspace';

const id=z.string().uuid();
const workspace=z.object({
  canDraft:z.boolean(),canApprove:z.boolean(),canWithdraw:z.boolean(),actorId:id,
  policies:z.array(z.object({id,version:z.number(),taskClass:z.string(),state:z.enum(['draft','approved','withdrawn']),
    qualificationCode:z.string(),createdBy:id,author:z.string(),requirements:z.unknown()})),
  documents:z.array(z.object({id,title:z.string(),revision:z.string(),evidenceId:id})),
});
const result=z.object({id,version:z.number(),state:z.enum(['draft','approved','withdrawn'])});
const classes=['routine-service','repair','diagnostic','roadside','recovery','inspection','ev-assessment'];
const lines=(v:FormDataEntryValue|null)=>String(v??'').split('\n').map(x=>x.trim()).filter(Boolean);

export function TechnicalPolicyWorkspace(){
 const {site}=useStaff(),online=useOnline(),client=useQueryClient(),notify=useToast();
 const path='/sites/'+site.id+'/vehicle-technical-policies';
 const query=useQuery({queryKey:['technical-policies',site.id],queryFn:()=>request(path,workspace),enabled:online,retry:false});
 const attempt=useRef<{content:string;key:string}|null>(null);
 const [error,setError]=useState('');
 const save=useMutation({mutationFn:({suffix,body}:{suffix:string;body:Record<string,unknown>})=>{
  const content=JSON.stringify({suffix,body});
  if(attempt.current?.content!==content)attempt.current={content,key:crypto.randomUUID()};
  return request(path+suffix,result,{method:'POST',commandId:attempt.current.key,body});
 },onSuccess:()=>{
  attempt.current=null;setError('');notify('Technical policy decision recorded.');
  void client.invalidateQueries({queryKey:['technical-policies',site.id]});
  void client.invalidateQueries({queryKey:['technical-scope-review',site.id]});
  void client.invalidateQueries({queryKey:['g2-decisions',site.id]});
 }});
 if(!online||query.isPending||query.error instanceof ApiError&&query.error.status===403)return null;
 if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
 const data=query.data;
 return <section className="panel mt-6 space-y-4 p-5" aria-label="Technical policy management">
  <h2 className="text-lg font-semibold">Technical authorization policies</h2>
  <p className="text-sm">Use effective controlled instructions and documented vehicle, equipment and qualification requirements. Approval requires a different authorised person.</p>
  {data.policies.map(p=><details key={p.id} className="rounded-lg border border-zinc-300 p-3">
   <summary className="cursor-pointer font-medium">{p.taskClass} · {p.state} · {p.author}</summary>
   <p className="mt-2 text-sm">Qualification {p.qualificationCode}</p>
   {p.state==='draft'&&data.canApprove&&p.createdBy!==data.actorId&&
    <form className="mt-3 space-y-2" onSubmit={e=>{e.preventDefault();save.mutate({suffix:'/'+p.id+'/approval',
      body:{expectedVersion:p.version,reason:String(new FormData(e.currentTarget).get('reason'))}});}}>
      <label className="block">Approval reason<textarea name="reason" required maxLength={1000} className="block w-full"/></label>
      <Button type="submit" disabled={save.isPending}>Approve policy</Button>
    </form>}
   {p.state==='approved'&&data.canWithdraw&&
    <form className="mt-3 space-y-2" onSubmit={e=>{e.preventDefault();save.mutate({suffix:'/'+p.id+'/withdrawal',
      body:{expectedVersion:p.version,reason:String(new FormData(e.currentTarget).get('reason'))}});}}>
     <label className="block">Withdrawal reason<textarea name="reason" required maxLength={1000} className="block w-full"/></label>
     <Button type="submit" disabled={save.isPending}>Withdraw policy</Button>
    </form>}
  </details>)}
  {!evidenceEnabled&&<p role="status" className="text-sm">Controlled evidence storage and scanning are unavailable in this workspace. New policy drafts require accepted instruction evidence.</p>}
  {data.canDraft&&evidenceEnabled&&<details><summary className="cursor-pointer font-medium">Prepare a policy draft</summary>
   <form className="mt-3 space-y-3" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget),doc=data.documents.find(d=>d.id===f.get('instruction'));
    const vehicles=lines(f.get('vehicles')).map(line=>{
     const [make,model,variant,powertrain,...extra]=line.split('|').map(x=>x.trim());
     return {make,model,variant,powertrain,extra};
    });
    if(!doc||!vehicles.length||vehicles.some(v=>!v.make||!v.model||!v.variant||!['ICE','EV','HYB'].includes(v.powertrain??'')||v.extra.length)){
      setError('Select an instruction and enter each vehicle as make | model | variant | ICE, EV or HYB.');return;
    }
    setError('');
    save.mutate({suffix:'',body:{taskClass:f.get('class'),instructionRevisionId:doc.id,
      inspectionRequired:f.get('inspection')==='on',inspectionScheduleRevisionId:f.get('schedule')||null,headInspectionRevisionId:f.get('headSchedule')||null,
      requiredQualificationCode:f.get('qualification'),evidenceId:doc.evidenceId,reason:f.get('reason'),
      g2Requirements:{vehicles:vehicles.map(({extra:_extra,...v})=>v),systems:lines(f.get('systems')),
       equipment:lines(f.get('equipment')),highVoltage:f.get('hv')==='on',hvQualificationCode:f.get('hvCode')||null}}});
   }}>
    <label className="block">Service class<select name="class" className="block w-full">{classes.map(c=><option key={c}>{c}</option>)}</select></label>
    <label className="block">Effective instruction<select name="instruction" required className="block w-full" defaultValue="">
     <option value="" disabled>Select instruction</option>{data.documents.map(d=><option key={d.id} value={d.id}>{d.title} · {d.revision}</option>)}
    </select></label>
    <label className="block"><input type="checkbox" name="inspection"/> Independent inspection required</label>
    <label className="block">Inspection schedule, if required<select name="schedule" className="block w-full" defaultValue="">
     <option value="">None selected</option>{data.documents.map(d=><option key={d.id} value={d.id}>{d.title} · {d.revision}</option>)}
    </select></label>
    <label className="block">Post-release inspection list for repairs<select name="headSchedule" className="block w-full" defaultValue=""><option value="">Select controlled list</option>{data.documents.map(d=><option key={d.id} value={d.id}>{d.title} · {d.revision}</option>)}</select></label>
    <label className="block">Qualification code<input name="qualification" required className="block w-full"/></label>
    <label className="block">Covered vehicles, one per line<textarea name="vehicles" required className="block w-full"/>
     <span className="text-sm">Make | model | variant | powertrain</span></label>
    <label className="block">Required systems, one per line<textarea name="systems" required className="block w-full"/></label>
    <label className="block">Equipment and checks, one per line<textarea name="equipment" required className="block w-full"/></label>
    <label className="block"><input type="checkbox" name="hv"/> High-voltage qualification required</label>
    <label className="block">Separate HV qualification code, if required<input name="hvCode" className="block w-full"/></label>
    <label className="block">Reason<textarea name="reason" required maxLength={1000} className="block w-full"/></label>
    {error&&<p role="alert">{error}</p>}
    <Button type="submit" disabled={save.isPending}>Save draft</Button>
   </form>
  </details>}
  {save.error&&<p role="alert" className="text-red-800">{save.error.message}</p>}
 </section>;
}
