import {useRef,useState} from 'react';
import {useQuery,useMutation} from '@tanstack/react-query';
import {z} from 'zod';
import {orderPath,request} from './api';
import type {WorkOrder} from './api';
import {Button,Failure,FormError,Loading,useOnline,useToast} from './ui';
import {formatCurrencyMinorUnits} from './formatting';

const settlementSchema=z.object({invoiceId:z.string().uuid(),number:z.string(),balance:z.object({
  currency:z.string(),totalMinor:z.string(),allocatedMinor:z.string(),refundedMinor:z.string(),creditedMinor:z.string(),
  paidMinor:z.string(),dueMinor:z.string(),pendingRefund:z.boolean(),payerMatches:z.boolean(),settled:z.boolean(),
})});
function settlementAmount(amount:string,currency:string){
  try{return formatCurrencyMinorUnits(amount,currency);}catch{return 'Amount unavailable';}
}

const workspaceSchema=z.object({
  version:z.number().int().positive(),taskClass:z.string().nullable(),
  policy:z.object({id:z.string().uuid(),inspectionRequired:z.boolean()}).nullable(),
  canComplete:z.boolean(),canRelease:z.boolean(),canInspect:z.boolean(),canPostInspect:z.boolean(),releaseId:z.string().uuid().nullable(),canHandover:z.boolean(),canReviewHandover:z.boolean().optional().default(false),handoverBlockers:z.array(z.object({code:z.string(),message:z.string()})).optional().default([]),invoices:z.array(z.object({id:z.string().uuid(),number:z.string()})),effectiveG2Available:z.boolean(),
  canReviewSettlement:z.boolean().optional().default(false),settlementReview:z.array(settlementSchema).optional().default([]),
  settlementReviewLimited:z.boolean().optional().default(false)
});
const resultSchema=z.object({id:z.string().uuid(),workOrderId:z.string().uuid(),version:z.number().int().positive()});

export function VehicleCloseoutWorkspace({siteId,order,showGuidance,refresh}:{
  siteId:string;order:WorkOrder;showGuidance:boolean;refresh:()=>void
}){
  const online=useOnline(),notify=useToast();
  const base=orderPath(siteId,order.id);
  const query=useQuery({queryKey:['technical-closeout',siteId,order.id,order.version],
    queryFn:()=>request(base+'/technical-closeout',workspaceSchema),enabled:online});
  const [action,setAction]=useState<'technical-completion'|'independent-inspections'|'technical-release'|'post-release-inspections'|'commercial-handover'|null>(null);
  const attempt=useRef({body:'',key:''});
  const save=useMutation({mutationFn:(input:{path:string;body:object})=>{
    const body=JSON.stringify(input);
    if(attempt.current.body!==body)attempt.current={body,key:crypto.randomUUID()};
    return request(base+'/'+input.path,z.union([resultSchema,z.object({id:z.string().uuid(),workOrderId:z.string().uuid(),state:z.literal('commercially-closed')})]),{method:'POST',commandId:attempt.current.key,body:input.body});
  },onSuccess:()=>{attempt.current={body:'',key:''};setAction(null);void query.refetch();refresh();notify('Technical decision recorded.');}});
  if(!showGuidance&&!query.data?.canComplete&&!query.data?.canRelease&&!query.data?.canInspect&&!query.data?.canPostInspect&&!query.data?.canHandover&&!query.data?.canReviewHandover)return null;
  if(!online)return <p role="status" className="panel mb-6">Reconnect to review technical closeout.</p>;
  if(query.isPending)return <Loading label="Loading technical closeout"/>;
  if(query.isError)return <Failure error={query.error} retry={()=>void query.refetch()}/>;
  const {policy,canComplete,canInspect,canRelease,canPostInspect,releaseId,canHandover,canReviewHandover,handoverBlockers,invoices,version,effectiveG2Available}=query.data;
  const evidence=order.evidence.filter(item=>item.state==='accepted');
  const actions=[
    ...(canComplete&&effectiveG2Available?[{path:'technical-completion' as const,label:'Sign technical completion'}]:[]),
    ...(canInspect&&policy?.inspectionRequired?[{path:'independent-inspections' as const,label:'Record independent inspection'}]:[]),
    ...(canRelease&&effectiveG2Available&&!releaseId?[{path:'technical-release' as const,label:'Record technical release'}]:[]),
    ...(canPostInspect&&releaseId?[{path:'post-release-inspections' as const,label:'Record post-release inspection'}]:[]),
    ...(canHandover?[{path:'commercial-handover' as const,label:'Record commercial handover'}]:[])
  ];
  return <section className="panel mb-6 space-y-4">
    <h2 className="section-title">Technical closeout</h2>
    <p className="text-sm text-zinc-600">Completion, independent inspection and release are separate decisions. Current authority, effective instructions, task evidence and safety holds are checked when a decision is submitted.</p>
    {!effectiveG2Available&&<p role="status" className="text-sm text-amber-800">Technical completion and release require a current signed repair dispatch. Review the scope, authority and assignment checks.</p>}
    {!policy?<p role="status" className="text-sm text-amber-800">No effective approved technical policy is available for this service. Ask the authorised technical policy owner to review it.</p>:
      <p className="text-sm">Applicable policy · {query.data.taskClass?.replaceAll('-',' ')} · {policy.inspectionRequired?'Independent inspection required':'Inspection requirement set by approved policy'}</p>}
    {!canComplete&&!canRelease&&!canInspect&&<p className="text-sm text-zinc-600">Your account has no current closeout authority. Ask the authorised technical manager to review the grant.</p>}
    {canReviewHandover&&handoverBlockers.length>0&&<div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><h3 className="font-semibold">Commercial handover is blocked</h3><ul className="mt-1 list-disc pl-5">{handoverBlockers.map(item=><li key={item.code}>{item.message}</li>)}</ul></div>}
    {query.data.canReviewSettlement&&query.data.settlementReview.length>0&&<section aria-label="Invoice settlement review" className="space-y-3">
      <h3 className="font-semibold">Invoice settlement review</h3>
      <p className="text-sm text-zinc-600">Amounts are shown separately for each issued invoice. This review does not authorise handover or combine payers.</p>
      {query.data.settlementReview.map(({invoiceId,number,balance:b})=><article key={invoiceId} className="rounded border p-3">
        <h4 className="font-medium">{number}</h4>
        <dl className="grid gap-1 text-sm sm:grid-cols-2">
          {([['Issued total',b.totalMinor],['Verified allocations',b.allocatedMinor],['Refunded',b.refundedMinor],
            ['Credited',b.creditedMinor],['Net paid',b.paidMinor],['Net due',b.dueMinor]] as const).map(([label,value])=>
              <div key={label}><dt className="text-zinc-600">{label}</dt><dd>{settlementAmount(value,b.currency)}</dd></div>)}
        </dl>
        <p className="mt-2 text-sm">{!b.payerMatches?'Payer differs from the work order.':
          b.pendingRefund?'A refund is pending.':b.settled?'Net invoice balance matches.':'Net invoice balance remains open.'}</p>
      </article>)}
      {query.data.settlementReviewLimited&&<p role="status">Only the first 20 invoices are shown. Review the remaining invoices in Finance.</p>}
    </section>}
    {actions.length>0&&<div className="flex flex-wrap gap-2">{actions.map(item=>
      <Button key={item.path} type="button" variant="secondary" onClick={()=>{save.reset();setAction(item.path);}}>{item.label}</Button>)}</div>}
    {(policy||action==='commercial-handover')&&action&&<form className="grid gap-3 border-t pt-4" onSubmit={event=>{
      event.preventDefault();
      const data=new FormData(event.currentTarget);
      const common={expectedVersion:version,reason:String(data.get('reason')??'')};
      const body=action==='commercial-handover'?{expectedWorkOrderVersion:version,technicalReleaseId:releaseId,
        invoiceRevisionId:String(data.get('invoice')??''),recipientName:String(data.get('recipient')??''),
        custodyReference:String(data.get('custody')??''),handoverNotes:common.reason}:
        {...common,...(action==='post-release-inspections'?{releaseId}:{policyId:policy!.id}),
        ...(action==='technical-release'?{collectionZoneReference:String(data.get('collectionZone')??'')}:{}),
        ...(action==='post-release-inspections'?{evidenceId:String(data.get('evidence')??''),outcome:String(data.get('outcome')??'')}:{}),
        ...(action==='independent-inspections'?{evidenceId:String(data.get('evidence')??''),outcome:String(data.get('outcome')??'')}: {})};
      save.mutate({path:action,body});
    }}>
      <h3 className="font-semibold">{actions.find(item=>item.path===action)?.label}</h3>
      {(action==='independent-inspections'||action==='post-release-inspections')&&<>
        <label>Accepted work-order evidence<select name="evidence" required defaultValue=""><option value="">Select evidence</option>{evidence.map(item=><option key={item.evidenceId} value={item.evidenceId}>{item.displayName}</option>)}</select></label>
        {evidence.length===0&&<p role="status">Attach and scan inspection evidence before recording a decision.</p>}
        <label>Inspection outcome<select name="outcome" required defaultValue=""><option value="">Select outcome</option><option value="passed">Passed</option><option value="failed">Failed</option>{action==='independent-inspections'&&<option value="not-tested">Not tested</option>}<option value="inconclusive">Inconclusive</option></select></label>
      </>}
      {action==='commercial-handover'&&<>
        <label>Issued invoice<select name="invoice" required defaultValue=""><option value="">Select invoice</option>{invoices.map(i=><option key={i.id} value={i.id}>{i.number}</option>)}</select></label>
        <label>Recipient name<input name="recipient" required maxLength={200}/></label>
        <label>Custody and identity reference<input name="custody" required maxLength={200}/></label>
      </>}
      {action==='technical-release'&&<label>Collection zone movement reference<input name="collectionZone" required maxLength={200}/></label>}
      <label>Decision reason<textarea name="reason" required maxLength={2000}/></label>
      <FormError error={save.error}/>
      <div className="flex flex-wrap gap-2"><Button disabled={save.isPending||!online||(action==='commercial-handover'&&invoices.length===0)||((action==='independent-inspections'||action==='post-release-inspections')&&evidence.length===0)}>Record decision</Button>
      <Button type="button" variant="secondary" onClick={()=>setAction(null)}>Cancel</Button></div>
    </form>}
  </section>;
}
