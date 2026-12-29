import {useEffect,useRef} from 'react';
import {useLocation} from 'react-router-dom';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {request,type WorkOrder,orderPath} from './api';
import {Button,Failure,Loading,useOnline,useToast} from './ui';
import {useStaff} from './workspace';
import {evidenceEnabled} from './evidence-capability';
import {dispatchBlockers} from './g2-dispatch-readiness';
import {HvPermitOrderPanel,useHvPermits} from './hv-permit-order-panel';

const schema=z.object({
  canReview:z.boolean(),
  policies:z.array(z.object({id:z.string().uuid(),qualificationCode:z.string(),taskClass:z.string()})),
  reviews:z.array(z.object({id:z.string().uuid(),scopeRevisionId:z.string().uuid(),reviewer:z.string(),createdAt:z.string()})),
});
const result=z.object({id:z.string().uuid(),workOrderId:z.string().uuid(),version:z.number().int().positive()});
type Proposal={id:string;scopeDigest:string;requestedKind:string;payerResponse:{decision:string}|null};
function useApprovalAnchor(id:string,ready:boolean) {
  const {hash}=useLocation();
  useEffect(()=>{
    if(!ready||hash!=='#'+id)return;
    const target=document.getElementById(id);
    for(let parent=target?.parentElement;parent;parent=parent.parentElement) {
      if(parent instanceof HTMLDetailsElement)parent.open=true;
    }
    target?.scrollIntoView({block:'start'});
  },[id,ready,hash]);
}
function ApprovalProgress({technical,price=false,dispatch=false,dispatchBlocked=false}:{technical:boolean;price?:boolean;dispatch?:boolean;dispatchBlocked?:boolean}) {
  const steps=[
    {label:'Payer response',done:true,help:'Recorded agreement for this exact scope'},
    {label:'Technical scope review',done:technical,help:'Qualified, authorised technical reviewer'},
    {label:'Price review',done:price,help:'Independent price reviewer'},
    {label:'Dispatch authorization',done:dispatch,help:'Authorised dispatcher with current safety evidence'},
  ];
  const next=steps.findIndex(step=>!step.done);
  return <ol aria-label="Approval progression" className="space-y-2 rounded-lg border border-zinc-200 p-3 text-sm">
    {steps.map((step,index)=><li key={step.label} className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-semibold">{index+1}. {step.label}</span>
      <span className="text-zinc-600">{step.done?'Recorded':index===next?(index===3&&dispatchBlocked?'Blocked':'Next decision'):'Waiting'}</span>
      <span className="basis-full text-xs text-zinc-600">{step.help}</span>
    </li>)}
  </ol>;
}
export function TechnicalScopeReview({order,proposal,refresh}:{order:WorkOrder;proposal:Proposal|undefined;refresh:()=>void}) {
  const {site}=useStaff(), online=useOnline(), client=useQueryClient(),notify=useToast();
  const path=orderPath(site.id,order.id)+'/technical-scope-review';
  const relevant=!!proposal&&['repair','diagnosis'].includes(proposal.requestedKind)&&proposal.payerResponse?.decision==='approved';
  const query=useQuery({queryKey:['technical-scope-review',site.id,order.id,order.version],
    queryFn:()=>request(path,schema),enabled:online&&relevant,retry:false});
  useApprovalAnchor('technical-scope-review',!!query.data&&!query.data.reviews.some(r=>r.scopeRevisionId===proposal?.id));
  const attempt=useRef<{content:string;key:string}|null>(null);
  const save=useMutation({mutationFn:(body:{expectedVersion:number;scopeRevisionId:string;scopeDigest:string;policyId:string;reason:string})=>{
    const content=JSON.stringify(body);
    if(attempt.current?.content!==content)attempt.current={content,key:crypto.randomUUID()};
    return request(path,result,{method:'POST',commandId:attempt.current.key,body});
  },onSuccess:()=>{
    attempt.current=null;
    void client.invalidateQueries({queryKey:['technical-scope-review',site.id,order.id]});
    void client.invalidateQueries({queryKey:['g2-review-queue',site.id]});
    notify('Technical review recorded. Dispatch remains subject to separate checks.');
    refresh();
  }});
  if(!online||!relevant)return null;
  if(query.isPending)return <Loading label="Loading technical review"/>;
  if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
  const review=query.data.reviews.find(r=>r.scopeRevisionId===proposal?.id);
  if(review&&proposal)return <section className="space-y-3 border-t border-zinc-200 pt-4">
    <p className="text-sm text-zinc-700">Technical review recorded by {review.reviewer}. Separate price review and dispatch are required.</p>
    <G2DecisionPanel order={order} proposal={proposal} refresh={refresh}/>
  </section>;
  if(!proposal||proposal.payerResponse?.decision!=='approved')return null;
  const serviceClass=order.serviceKind==='routine-maintenance'?'routine-service':
    order.serviceKind==='repair-maintenance'?'repair':order.serviceKind==='ev-assessment'?'ev-assessment':
    ['psai','service-centre-pdi'].includes(order.serviceKind)?'inspection':null;
  const applicable=query.data.policies.filter(p=>p.taskClass===(proposal.requestedKind==='diagnosis'?'diagnostic':serviceClass));
  return <section id="technical-scope-review" className="space-y-3 border-t border-zinc-200 pt-4" aria-label="Technical scope review">
    <h3 className="font-semibold">Technical scope review</h3>
    <ApprovalProgress technical={false}/>
    <p className="text-sm text-zinc-600">A separately authorised and qualified reviewer must check the exact payer-approved scope against effective controlled instructions.</p>
    {!query.data.canReview?<p role="status">A separately authorised reviewer must record this decision.</p>:
    applicable.length===0?<p role="status">No approved policy is available for this service.{!evidenceEnabled&&' Controlled evidence storage and scanning are unavailable in this workspace.'}</p>:
    <form className="space-y-3" onSubmit={event=>{
      event.preventDefault();
      const form=new FormData(event.currentTarget);
      save.mutate({expectedVersion:order.version,scopeRevisionId:proposal.id,scopeDigest:proposal.scopeDigest,
        policyId:String(form.get('policy')),reason:String(form.get('reason'))});
    }}>
      <label className="block text-sm">Approved technical policy
        <select name="policy" required className="mt-1 block w-full" defaultValue="">
          <option value="" disabled>Select the applicable policy</option>
          {applicable.map(p=><option key={p.id} value={p.id}>{p.qualificationCode} · {p.id.slice(0,8)}</option>)}
        </select>
      </label>
      <label className="block text-sm">Technical review notes
        <textarea name="reason" required maxLength={2000} className="mt-1 block w-full" rows={3}/>
      </label>
      {save.error&&<p role="alert" className="text-sm text-red-800">{save.error.message}</p>}
      <Button type="submit" disabled={save.isPending}>Record technical review</Button>
    </form>}
  </section>;
}

const decisionsSchema=z.object({
  canPrice:z.boolean(),canDispatch:z.boolean(),instructionTitle:z.string().nullable(),
  requirements:z.object({vehicles:z.array(z.object({make:z.string(),model:z.string(),variant:z.string(),powertrain:z.string()})),systems:z.array(z.string()),equipment:z.array(z.string()),highVoltage:z.boolean(),
    hvQualificationCode:z.string().nullable()}).nullable(),
  decisions:z.array(z.object({stage:z.enum(['price','dispatch']),scopeRevisionId:z.string().uuid(),
    actor:z.string(),createdAt:z.string()})),
});
function G2DecisionPanel({order,proposal,refresh}:{order:WorkOrder;proposal:Proposal;refresh:()=>void}) {
  const {site}=useStaff(),online=useOnline(),client=useQueryClient(),notify=useToast();
  const path=orderPath(site.id,order.id)+'/g2-decisions';
  const query=useQuery({queryKey:['g2-decisions',site.id,order.id,order.version],
    queryFn:()=>request(path,decisionsSchema),enabled:online,retry:false});
  const hv=useHvPermits(order.id,online&&query.data?.requirements?.highVoltage===true);
  useApprovalAnchor('g2-authorization',query.isSuccess);
  const attempt=useRef<{content:string;key:string}|null>(null);
  const save=useMutation({mutationFn:({stage,body}:{stage:'price'|'dispatch';body:{
    expectedVersion:number;scopeRevisionId:string;scopeDigest:string;reason:string;
    equipmentEvidenceId:string|null;equipmentAndSafetyConfirmed:boolean}})=>{
      const content=JSON.stringify({stage,body});
      if(attempt.current?.content!==content)attempt.current={content,key:crypto.randomUUID()};
      return request(path+'/'+stage,result,{method:'POST',commandId:attempt.current.key,body});
    },onSuccess:()=>{
      attempt.current=null;
      void client.invalidateQueries({queryKey:['g2-decisions',site.id,order.id]});
      void client.invalidateQueries({queryKey:['g2-review-queue',site.id]});
      notify('G2 decision recorded.');refresh();
    }});
  if(!online)return null;
  if(query.isPending)return <Loading label="Loading authorization decisions"/>;
  if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
  const records=query.data.decisions.filter(d=>d.scopeRevisionId===proposal.id);
  const price=records.find(d=>d.stage==='price'),dispatch=records.find(d=>d.stage==='dispatch');
  const stage=price?'dispatch':'price';
  const allowed=stage==='price'?query.data.canPrice:query.data.canDispatch;
  const evidence=order.evidence.filter(e=>e.attachedAt&&e.state==='accepted');
  const issuedPermit=hv.data?.permits.find(p=>p.state==='issued'&&p.scopeRevisionId===proposal.id&&Date.parse(p.validUntil)>Date.now());
  const blockers=dispatchBlockers({requirements:query.data.requirements,acceptedEvidenceCount:evidence.length,
    evidenceAvailable:evidenceEnabled,hvPermitReady:!!issuedPermit});
  const dispatchBlocked=stage==='dispatch'&&!dispatch&&blockers.length>0;
  return <section id="g2-authorization" className="space-y-3" aria-label="G2 authorization">
    <h3 className="font-semibold">Scope authorization and dispatch</h3>
    <ApprovalProgress technical price={!!price} dispatch={!!dispatch} dispatchBlocked={dispatchBlocked}/>
    <p className="text-sm">Price review: {price?'Recorded by '+price.actor:'Pending'} · Dispatch: {dispatch?'Recorded by '+dispatch.actor:'Pending'}</p>
    {query.data.requirements?.highVoltage&&price&&
      <HvPermitOrderPanel order={order} scopeId={proposal.id} scopeDigest={proposal.scopeDigest} canPropose={!dispatch} query={hv}/>}
    {dispatchBlocked&&<div role="status" className="space-y-2 rounded-lg border border-amber-300 p-3 text-sm">
      <p className="font-semibold">Dispatch is blocked</p>
      <ul className="list-disc space-y-1 pl-5">{blockers.map(reason=><li key={reason}>{reason}</li>)}</ul>
    </div>}
    {!dispatch&&allowed&&!dispatchBlocked&&<form className="space-y-3" onSubmit={event=>{
      event.preventDefault();const f=new FormData(event.currentTarget);
      save.mutate({stage,body:{expectedVersion:order.version,scopeRevisionId:proposal.id,scopeDigest:proposal.scopeDigest,
        reason:String(f.get('reason')),equipmentEvidenceId:stage==='dispatch'?String(f.get('evidence')):null,
        equipmentAndSafetyConfirmed:stage==='dispatch'&&f.get('confirmed')==='on'}});
    }}>
      {stage==='dispatch'&&<>
        <div className="space-y-1 text-sm">
          <p>Controlled instruction: {query.data.instructionTitle??'Unavailable'}</p>
          <p>Systems: {query.data.requirements?.systems.join(', ')||'None specified'}</p>
          <p>Equipment: {query.data.requirements?.equipment.join(', ')||'None specified'}</p>
          {query.data.requirements?.highVoltage&&<p>High-voltage qualification required.</p>}
        </div>
        <label className="block text-sm">Accepted equipment and safety evidence
          <select name="evidence" required defaultValue={issuedPermit?.equipmentEvidenceId??""} className="mt-1 block w-full">
            <option value="" disabled>Select attached evidence</option>
            {evidence.map(e=><option key={e.evidenceId} value={e.evidenceId}>{e.displayName}</option>)}
          </select>
        </label>
        <label className="flex items-start gap-2 text-sm"><input name="confirmed" type="checkbox" required/>
          I confirm the applicable equipment and safety checks against the controlled instructions.</label>
      </>}
      <label className="block text-sm">{stage==='price'?'Price review notes':'Dispatch notes'}
        <textarea name="reason" required maxLength={2000} className="mt-1 block w-full" rows={3}/>
      </label>
      {save.error&&<p role="alert" className="text-sm text-red-800">{save.error.message}</p>}
      <Button type="submit" disabled={save.isPending}>
        {stage==='price'?'Record price review':'Authorize dispatch'}
      </Button>
    </form>}
    {!dispatch&&!allowed&&<p className="text-sm">The next decision requires a separately authorised staff member.</p>}
    {dispatch&&<p className="text-sm">Execution remains subject to current grants, assignments, qualifications and safety checks.</p>}
  </section>;
}
