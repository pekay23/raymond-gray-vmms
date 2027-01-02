import {FinanceCommercialDrafts} from './finance-commercial-drafts';
import { useState } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { useParams } from "react-router-dom";
import { Link, NavLink } from "./site-links";
import { ArrowLeft,ArrowRight,FileText,ReceiptText,Wallet,ClipboardList,Copy,Check } from 'lucide-react';
import { ReportBrand } from './report-brand';
import { z } from 'zod';
import { ApiError,request,sitePath } from './api';
import { formatCurrencyMinorUnits,parseCurrencyAmountToMinorUnits } from './formatting';
import { recordedMoney } from './record-presentation';
import { CommandForm,type Field } from './vehicle-admin-workflows';
import { Empty,Failure,Loading,PageHeading } from './ui';
import { useStaff } from './workspace';

const id=z.string().uuid();
const schema=z.object({
 actions:z.array(z.string()),
 tariffRates:z.array(z.object({id,service:z.string(),currency:z.string(),effectiveFrom:z.string(),effectiveUntil:z.string().nullable(),attendanceMinor:z.string()})).optional(),
 tariffScopes:z.array(z.object({scopeRevisionId:id,workOrderId:id,workOrderReference:z.string(),revision:z.number(),
  amountMinor:z.string(),currency:z.string()})).optional(),
 invoices:z.array(z.object({invoiceId:id,revisionId:id,revision:z.number(),version:z.number().optional(),state:z.string(),workOrderId:id,
  payerId:id,currency:z.string(),amountMinor:z.string(),number:z.string().nullable()})),
 proposals:z.array(z.object({id,workOrderId:id,kind:z.string(),currency:z.string(),amountMinor:z.string(),proposedBy:id})),
 payments:z.array(z.object({id,payerId:id,amountMinor:z.string(),currency:z.string(),method:z.string(),paidAt:z.string()})).optional(),
 allocations:z.array(z.object({id,paymentId:id,invoiceId:id,revisionId:id,amountMinor:z.string(),
  currency:z.string(),receiptId:id.nullable(),receiptNumber:z.string().nullable()})).optional(),
 sources:z.array(z.object({id,workOrderId:id,workOrderReference:z.string().optional(),kind:z.string(),currency:z.string(),amountMinor:z.string()})),
});
function useBilling(siteId:string) {
 return useQuery({queryKey:['vehicle-billing-workspace',siteId],
  queryFn:()=>request(sitePath(siteId)+'/vehicle-billing/workspace',schema),retry:false});
}
export function VehicleBillingNav({siteId}:{siteId:string}) {
 const data=useBilling(siteId);
 return data.isSuccess?<><NavLink className="nav-link" to={'/sites/'+siteId+'/vehicle-billing'}>Billing workspace</NavLink>
  {['finance.report.read','finance.invoice.read'].every(cap=>data.data.actions.includes(cap))&&
   <NavLink className="nav-link" to={'/sites/'+siteId+'/vehicle-payer-statements'}>Payer statements</NavLink>}</>:null;
}
const field=(name:string,label:string,type:Field['type']='text',options?:readonly (readonly [string,string])[]):Field=>
 ({name,label,type,...(name==='currency'?{initial:'GHS'}:{}),...(options?{options}:{})});
const currencyOptions=Intl.supportedValuesOf('currency').map(code=>{
 const name=new Intl.DisplayNames(['en'],{type:'currency'}).of(code);
 return [code,code+' · '+(name??code)] as const;
});
const currencyField=():Field=>({...field('currency','Currency','select',currencyOptions),initial:'GHS'});
const reason=field('reason','Reason','textarea');
const kinds=['authorised-attendance','approved-labour','issued-part','authorised-diagnostic','approved-external'];
const choices=(items:string[])=>items.map(v=>[v,v.replaceAll('-',' ')] as const);
const value=(d:FormData,k:string)=>String(d.get(k)??'').trim();

export function VehicleBillingWorkspace() {
 const {site}=useStaff(),data=useBilling(site.id),base=sitePath(site.id)+'/vehicle-billing';
 const [mode,setMode]=useState(''),[secondary,setSecondary]=useState(()=>crypto.randomUUID());
 const actions=data.data?.actions??[],can=(cap:string)=>actions.includes(cap);
 const modes=[
  ...(can('finance.policy.approve')?[['policy','Approve billing policy']]:[]),
  ...(can('finance.source.propose')?[['source','Propose charge']]:[]),
  ...(can('finance.source.propose')&&can('finance.rate-card.read')?[['tariff','Propose tariff attendance charge']]:[]),
  ...(can('finance.source.approve')?[['approve','Approve charge']]:[]),
  ...(can('invoice.check')?[['check','Check invoice']]:[]),
  ...(can('invoice.issue')?[['issue','Issue invoice']]:[]),
  ...(can('payment.verify')?[['verify','Record externally verified payment']]:[]),
  ...(can('payment.allocate')?[['allocate','Allocate payment']]:[]),
  ...(can('receipt.issue')?[['receipt','Issue receipt']]:[]),
 ];
 const invoices=data.data?.invoices??[],proposals=data.data?.proposals??[],sources=data.data?.sources??[];
 const payments=data.data?.payments??Array.from(new Map((data.data?.allocations??[]).map(a=>[a.paymentId,a])).values())
  .map(a=>({id:a.paymentId,amountMinor:a.amountMinor,currency:a.currency,method:'',paidAt:'',payerId:''}));
 const fields:Record<string,Field[]>={
  policy:[currencyField(),field('legalEntityReference','Legal entity reference'),
   field('taxRuleReference','Approved tax rule reference'),field('invoiceNumberRuleReference','Invoice numbering rule reference'),
   field('receiptNumberRuleReference','Receipt numbering rule reference'),field('paymentTermsReference','Payment terms reference'),
   field('invoicePrefix','Invoice prefix'),field('receiptPrefix','Receipt prefix'),
   field('invoiceFirstNumber','First invoice number','number'),field('receiptFirstNumber','First receipt number','number'),
   field('effectiveFrom','Effective from (ISO 8601 with timezone)'),{...field('effectiveUntil','Effective until (ISO 8601 with timezone)'),optional:true},
   field('approvalReference','Signed approval reference')],
  source:[field('workOrderId','Work order ID'),field('kind','Charge type','select',choices(kinds)),
   field('sourceRecordId','Source record ID'),currencyField(),field('amountMinor','Amount in selected currency'),
   field('evidenceId','Accepted charge evidence ID'),field('payerApprovalEvidenceId','Separate payer approval evidence ID'),reason],
  tariff:[field('scopeRevisionId','Current payer-approved scope','select',(data.data?.tariffScopes??[]).map(r=>
    [r.scopeRevisionId,r.workOrderReference+' · revision '+r.revision+' · '+recordedMoney(r.amountMinor,r.currency)] as const)),
   field('rateVersionId','Approved attendance tariff','select',(data.data?.tariffRates??[]).map(r=>
    [r.id,r.service.replaceAll('-',' ')+' · '+recordedMoney(r.attendanceMinor,r.currency)+' · '+r.effectiveFrom] as const)),
   field('evidenceId','Accepted charge evidence ID'),field('payerApprovalEvidenceId','Separate payer approval evidence ID'),reason],
  approve:[field('proposalId','Charge proposal ID'),field('approvalReference','Approval reference')],
  check:[field('workOrderId','Work order ID'),field('payerPartyId','Paying party ID'),field('policyId','Effective billing policy ID'),
   field('sourceIds','Approved source IDs, separated by commas'),reason],
  issue:[field('invoiceId','Checked invoice ID'),reason],
  verify:[field('payerPartyId','Paying party ID'),currencyField(),field('amountMinor','Amount in selected currency'),
   field('paidAt','Payment date and time with timezone (ISO 8601)'),{
     ...field('methodCategory','Method','select',[
       ['mobile-money','Mobile money (MTN MoMo preferred)'],['bank-transfer','Bank transfer'],
       ['cash','Cash'],['other-external','Other external method'],
     ]),initial:'mobile-money',
   },
   field('externalReference','External payment reference'),field('evidenceId','Accepted payment evidence ID')],
  allocate:[field('invoiceId','Invoice ID'),field('issuedRevisionId','Issued revision ID'),field('paymentId','Verified payment ID'),
   field('expectedVersion','Current invoice version'),field('amountMinor','Amount in invoice currency'),reason],
  receipt:[field('invoiceId','Invoice ID'),field('issuedRevisionId','Issued revision ID'),field('allocationId','Allocation ID'),
   field('expectedVersion','Current invoice version'),reason],
 };
 const paths:Record<string,string>={policy:'/policies',source:'/source-proposals',tariff:'/tariff-attendance-proposals',approve:'/source-approvals',check:'/invoice-checks',
  issue:'/invoice-issues',verify:sitePath(site.id)+'/finance/verified-external-payments',allocate:'/payment-allocations',receipt:'/receipts'};
 function build(d:FormData,key:string) {
  const v=(k:string)=>value(d,k);
  switch(mode) {
   case 'policy':return {policyId:key,currency:v('currency'),legalEntityReference:v('legalEntityReference'),
    taxRuleReference:v('taxRuleReference'),invoiceNumberRuleReference:v('invoiceNumberRuleReference'),
    receiptNumberRuleReference:v('receiptNumberRuleReference'),paymentTermsReference:v('paymentTermsReference'),
    invoicePrefix:v('invoicePrefix'),receiptPrefix:v('receiptPrefix'),invoiceFirstNumber:Number(v('invoiceFirstNumber')),
    receiptFirstNumber:Number(v('receiptFirstNumber')),effectiveFrom:v('effectiveFrom'),effectiveUntil:v('effectiveUntil')||null,
    approvalReference:v('approvalReference')};
   case 'source':return {proposalId:key,workOrderId:v('workOrderId'),kind:v('kind'),sourceRecordId:v('sourceRecordId'),
    currency:v('currency'),amountMinor:parseCurrencyAmountToMinorUnits(v('amountMinor'),v('currency')),evidenceId:v('evidenceId'),payerApprovalEvidenceId:v('payerApprovalEvidenceId'),reason:v('reason')};
   case 'tariff':{
    const scope=data.data?.tariffScopes?.find(r=>r.scopeRevisionId===v('scopeRevisionId'));
    if(!scope)throw new Error('Select a current payer-approved scope.');
    return {proposalId:key,workOrderId:scope.workOrderId,scopeRevisionId:scope.scopeRevisionId,
     rateVersionId:v('rateVersionId'),evidenceId:v('evidenceId'),payerApprovalEvidenceId:v('payerApprovalEvidenceId'),reason:v('reason')};}
   case 'approve':return {proposalId:v('proposalId'),approvedSourceId:secondary,approvalReference:v('approvalReference')};
   case 'check':return {invoiceId:key,checkedRevisionId:secondary,workOrderId:v('workOrderId'),payerPartyId:v('payerPartyId'),
    policyId:v('policyId'),sourceIds:v('sourceIds').split(',').map(s=>s.trim()).filter(Boolean),reason:v('reason')};
   case 'issue':return {invoiceId:v('invoiceId'),issuedRevisionId:key,expectedRevision:1,reason:v('reason')};
   case 'verify':return {paymentId:key,payerPartyId:v('payerPartyId'),amountMinor:parseCurrencyAmountToMinorUnits(v('amountMinor'),v('currency')),currency:v('currency'),
    paidAt:v('paidAt'),methodCategory:v('methodCategory'),externalReference:v('externalReference'),evidenceId:v('evidenceId')};
   case 'allocate':{
    const invoice=invoices.find(i=>i.invoiceId===v('invoiceId')&&i.revisionId===v('issuedRevisionId')&&i.state==='issued');
    if(!invoice)throw new Error('Select an issued invoice from the visible records before allocating.');
    return {invoiceId:v('invoiceId'),issuedRevisionId:v('issuedRevisionId'),paymentId:v('paymentId'),
    allocationId:key,expectedVersion:Number(v('expectedVersion')),amountMinor:parseCurrencyAmountToMinorUnits(v('amountMinor'),invoice.currency),reason:v('reason')};}
   case 'receipt':return {invoiceId:v('invoiceId'),issuedRevisionId:v('issuedRevisionId'),allocationId:v('allocationId'),
    receiptId:key,expectedVersion:Number(v('expectedVersion')),reason:v('reason')};
  }
 }
 return <><PageHeading eyebrow="Vehicle finance" title="Billing workspace">Review billing records and perform actions allowed by your current financial grants.</PageHeading>
  {data.isPending?<Loading label="Loading billing workspace"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {modes.length>0&&<section className="panel mt-4 space-y-3 p-5"><h2 className="section-title">Financial actions</h2>
    <label className="block space-y-1"><span>Action</span><select aria-label="Action" value={mode} onChange={e=>{setMode(e.target.value);setSecondary(crypto.randomUUID());}}>
     <option value="">Select an action</option>{modes.map(([v,l])=><option key={v} value={v}>{l}</option>)}
    </select></label>
    <p className="text-sm">Use approved evidence and policy references. Recording a payment does not move money.</p>
   </section>}
   {mode&&fields[mode]&&<CommandForm key={mode} title="Complete financial action" path={mode==='verify'?paths[mode]!:base+paths[mode]}
    fields={fields[mode]!} build={build} onSaved={()=>setMode('')} submitDisabled={mode==='tariff'&&!(data.data.tariffScopes?.length&&data.data.tariffRates?.length)} submitLabel="Submit financial action">
    {mode==='verify'&&<p className="text-sm text-zinc-600">MTN MoMo is preferred. Bank transfer is an alternative. Record the method actually used and confirm the payer, amount, currency and reference against the provider or bank record. A screenshot alone is insufficient.</p>}
    {mode==='tariff'&&<p className="text-sm text-zinc-600">{!data.data.tariffScopes?.length?'No current payer-approved scopes with estimates are available. ':''}The approved attendance fee must match the current payer-approved estimate. Additional labour and diagnostic charges require their separate evidence-reviewed proposals.</p>}
   </CommandForm>}

   {can('finance.policy.approve')&&<FinanceCommercialDrafts siteId={site.id}/>}
   {['finance.report.read','finance.invoice.read','invoice.check'].every(can)&&sources.length>0&&
    <section className="panel mt-4 space-y-2 p-5"><h2 className="section-title">Invoice previews</h2>
     <p className="text-sm">Review approved charges before checking an invoice. Previews cannot be issued.</p>
     {Array.from(new Map(sources.map(s=>[s.workOrderId,s.workOrderReference??s.workOrderId.slice(0,8)]))).map(([orderId,reference])=><Link key={orderId}
      className="flex items-center gap-2 font-semibold text-emerald-800 underline"
      to={'/sites/'+site.id+'/vehicle-billing/preview/'+orderId}>Preview charges · {reference}<ArrowRight className="size-4"/></Link>)}
    </section>}
   <section className="panel mt-4 space-y-2 p-5"><h2 className="section-title">Invoices</h2>
    {invoices.length?invoices.map(r=><BillingRow key={r.invoiceId} siteId={site.id} kind="invoice" recordId={r.revisionId}
      title={r.number??'Checked invoice'} status={r.state} amount={formatCurrencyMinorUnits(r.amountMinor,r.currency)} icon="document"/>):
      <Empty title="No visible invoices">Invoices appear when your grant permits access.</Empty>}
   </section>
   <section className="panel mt-4 space-y-2 p-5"><h2 className="section-title">Charge records</h2>
    {proposals.map(r=><BillingRow key={r.id} siteId={site.id} kind="proposal" recordId={r.id} title={human(r.kind)}
     status="Proposed" amount={formatCurrencyMinorUnits(r.amountMinor,r.currency)} icon="charge"/>)}
    {sources.map(r=><BillingRow key={r.id} siteId={site.id} kind="charge" recordId={r.id} title={human(r.kind)}
     status="Approved" amount={formatCurrencyMinorUnits(r.amountMinor,r.currency)} icon="charge"/>)}
    {!proposals.length&&!sources.length&&<Empty title="No visible charges">Charge records appear when your grant permits access.</Empty>}
   </section>
   <section className="panel mt-4 space-y-2 p-5"><h2 className="section-title">Payments</h2>
    {payments.length?payments.map(p=><BillingRow key={p.id} siteId={site.id} kind="payment" recordId={p.id}
     title={p.method?human(p.method)+' payment':'Payment'} status={p.method?'Verified':'Allocation recorded'} amount={formatCurrencyMinorUnits(p.amountMinor,p.currency)} icon="payment"/>):
     <Empty title="No visible payments">Verified payments appear when your grant permits access.</Empty>}
   </section>
   <section className="panel mt-4 space-y-2 p-5"><h2 className="section-title">Receipts and allocations</h2>
    {data.data.allocations?.map(a=><div key={a.id}>
     {a.receiptId&&<BillingRow siteId={site.id} kind="receipt" recordId={a.receiptId} title={a.receiptNumber??'Receipt'}
      status="Issued" amount={formatCurrencyMinorUnits(a.amountMinor,a.currency)} icon="document"/>}
     <BillingRow siteId={site.id} kind="allocation" recordId={a.id} title="Payment allocation"
      status="Allocated" amount={formatCurrencyMinorUnits(a.amountMinor,a.currency)} icon="payment"/>
    </div>)}
    {!data.data.allocations?.length&&<Empty title="No visible receipts or allocations">Records appear after an authorised allocation.</Empty>}
   </section>
  </>}
 </>;
}

const recordKinds=['invoice','proposal','charge','payment','allocation','receipt'] as const;
type RecordKind=typeof recordKinds[number];
const human=(s:string)=>s.replaceAll('-',' ').replace(/^./,c=>c.toUpperCase());
function displayField(label:string,value:string,timeZone:string) {
 if(label==='Recorded at'||label==='Payment date') {
  const date=new Date(value);
  if(!Number.isNaN(date.getTime()))return new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone}).format(date);
 }
 return value;
}
function recordPath(siteId:string,kind:RecordKind,id:string) {
 return `/sites/${siteId}/vehicle-billing/${kind}/${id}`;
}
function BillingRow({siteId,kind,recordId,title,status,amount,icon}:{
 siteId:string;kind:RecordKind;recordId:string;title:string;status:string;amount:string;icon:'document'|'charge'|'payment';
}) {
 const Icon=icon==='document'?ReceiptText:icon==='charge'?ClipboardList:Wallet;
 return <Link to={recordPath(siteId,kind,recordId)}
  className="group flex min-w-0 items-center gap-3 rounded-lg border border-zinc-200 bg-white/60 p-3 hover:border-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
  <span className="rounded-lg bg-emerald-50 p-2 text-emerald-800"><Icon className="size-5" aria-hidden="true"/></span>
  <span className="min-w-0 flex-1"><span className="block font-semibold text-zinc-950">{title}</span>
   <span className="block text-sm text-zinc-600">{status}</span></span>
  <span className="text-right font-semibold tabular-nums text-zinc-900">{amount}</span>
  <ArrowRight className="size-4 shrink-0 text-zinc-500" aria-hidden="true"/>
 </Link>;
}

const recordSchema=z.object({
 id,kind:z.enum(recordKinds),title:z.string(),status:z.string(),currency:z.string(),amountMinor:z.string(),
 fields:z.array(z.object({label:z.string(),value:z.string()})),
 related:z.array(z.object({kind:z.enum(recordKinds),id,label:z.string()})),
 lines:z.array(z.object({label:z.string(),amountMinor:z.string()})),pdfId:id.nullable(),summaryOnly:z.boolean().optional(),
});
type BillingWorkspaceData=z.infer<typeof schema>;
type BillingRecord=z.infer<typeof recordSchema>;
function recordFromWorkspace(data:BillingWorkspaceData,kind:RecordKind,recordId:string):BillingRecord|undefined {
 const related:BillingRecord['related']=[];
 const fields:BillingRecord['fields']=[];
 const add=(label:string,value:string|number|null|undefined)=>{if(value!=null)fields.push({label,value:String(value)});};
 let title='',status='',currency='',amountMinor='';
 if(kind==='invoice') {
  const r=data.invoices.find(x=>x.revisionId===recordId);if(!r)return;
  title=r.number??'Checked invoice';status=r.state;currency=r.currency;amountMinor=r.amountMinor;
  add('Invoice ID',r.invoiceId);add('Work order ID',r.workOrderId);add('Payer ID',r.payerId);add('Revision',r.revision);
  for(const a of data.allocations??[]) if(a.revisionId===recordId) {
   related.push({kind:'allocation',id:a.id,label:'Payment allocation'});
   if(a.receiptId)related.push({kind:'receipt',id:a.receiptId,label:'Payment receipt'});
  }
 } else if(kind==='proposal'||kind==='charge') {
  const r=(kind==='proposal'?data.proposals:data.sources).find(x=>x.id===recordId);if(!r)return;
  title=human(r.kind);status=kind==='proposal'?'Proposed':'Approved';currency=r.currency;amountMinor=r.amountMinor;
  add('Work order ID',r.workOrderId);add('Charge ID',r.id);
 } else {
  const a=(data.allocations??[]).find(x=>kind==='payment'?x.paymentId===recordId:kind==='receipt'?x.receiptId===recordId:x.id===recordId);
  const payment=kind==='payment'?data.payments?.find(x=>x.id===recordId):undefined;
  if(!a&&!payment)return;
  title=kind==='receipt'?(a?.receiptNumber??'Receipt'):kind==='payment'?'Payment':'Payment allocation';
  status=kind==='receipt'?'Issued':kind==='payment'?(payment?'Verified':'Allocation recorded'):'Allocated';
  currency=payment?.currency??a!.currency;amountMinor=payment?.amountMinor??a!.amountMinor;
  if(payment){add('Payer ID',payment.payerId);add('Payment method',human(payment.method));add('Payment date',payment.paidAt);}
  if(a) {
   related.push({kind:'invoice',id:a.revisionId,label:'Issued invoice'});
   if(kind!=='payment')related.push({kind:'payment',id:a.paymentId,label:'Payment'});
   if(kind!=='allocation')related.push({kind:'allocation',id:a.id,label:'Payment allocation'});
   if(a.receiptId&&kind!=='receipt')related.push({kind:'receipt',id:a.receiptId,label:'Payment receipt'});
  }
 }
 return {id:recordId,kind,title,status,currency,amountMinor,fields,related,lines:[],pdfId:null,summaryOnly:true};
}
async function requestBillingRecord(client:ReturnType<typeof useQueryClient>,siteId:string,kind:RecordKind,recordId:string):Promise<BillingRecord> {
 const data=await client.ensureQueryData({queryKey:['vehicle-billing-workspace',siteId],
  queryFn:()=>request(sitePath(siteId)+'/vehicle-billing/workspace',schema)});
 // Earlier local APIs omit the payments collection and have no detail route.
 if(data.payments===undefined) {
  const record=recordFromWorkspace(data,kind,recordId);
  if(!record)throw new ApiError('This billing record is unavailable or outside your access.',404,'BILLING_RECORD_NOT_FOUND');
  return record;
 }
 return request(sitePath(siteId)+`/vehicle-billing/records/${kind}/${recordId}`,recordSchema);
}
function BillingReference({label,value,name}:{label:string;value:string;name?:string|undefined}) {
 const [copyState,setCopyState]=useState<'idle'|'copied'|'unavailable'>('idle');
 const short=/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)?value.slice(0,8):value;
 async function copy() {
  try {
   if(!navigator.clipboard)throw new Error('Clipboard unavailable');
   await navigator.clipboard.writeText(value);setCopyState('copied');
  } catch {setCopyState('unavailable');}
 }
 return <div className="flex flex-wrap items-center justify-between gap-2">
  <div className="min-w-0"><dt className="text-sm text-zinc-600">{label.replace(/ staff ID$/,'').replace(/ ID$/,'')}</dt>
   <dd className="flex flex-wrap items-center gap-2 text-sm">
    {name&&<span className="font-medium">{name}</span>}
    <code className="rounded bg-zinc-100 px-2 py-1 text-zinc-700" title={value}>{short}</code>
   </dd></div>
  <button type="button" onClick={()=>void copy()} className="inline-flex min-h-11 items-center gap-1 rounded px-2 text-sm font-medium text-emerald-800 focus-visible:outline focus-visible:outline-2"
   aria-label={'Copy full '+label}>
   {copyState==='copied'?<Check className="size-4" aria-hidden="true"/>:<Copy className="size-4" aria-hidden="true"/>}
   {copyState==='copied'?'Copied':'Copy ID'}
  </button>
  {copyState==='unavailable'&&<p role="status" className="w-full break-all text-sm">Full ID: {value}</p>}
  {copyState==='copied'&&<span role="status" className="sr-only">Full ID copied</span>}
 </div>;
}
export function VehicleBillingRecord() {
 const {site}=useStaff(),client=useQueryClient(),params=useParams(),kind=z.enum(recordKinds).safeParse(params.kind),recordId=id.safeParse(params.recordId);
 const valid=kind.success&&recordId.success;
 const data=useQuery({queryKey:['vehicle-billing-record',site.id,params.kind,params.recordId],enabled:valid,
  queryFn:()=>requestBillingRecord(client,site.id,kind.success?kind.data:'invoice',recordId.success?recordId.data:''),retry:false});
 const back=`/sites/${site.id}/vehicle-billing`;
 const r=data.data;
 const refs=r?.fields.filter(f=>/ ID$/.test(f.label))??[];
 const info=r?.fields.filter(f=>! / ID$/.test(f.label))??[];
 return <><Link className="mb-4 inline-flex items-center gap-2 font-semibold text-emerald-800" to={back}>
  <ArrowLeft className="size-4" aria-hidden="true"/>Billing workspace</Link>
  {!valid?<Empty title="Record unavailable">Return to the billing workspace.</Empty>:
   data.isPending?<Loading label="Loading billing record"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:r&&
   <section className="panel space-y-5 p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 pb-5">
     <ReportBrand/><span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-900">{r.status}</span>
    </div>
    <div><p className="text-sm font-semibold uppercase tracking-wide text-zinc-600">{human(r.kind)} details</p>
     <h1 className="mt-1 text-2xl font-bold text-zinc-950">{r.kind==='invoice'||r.kind==='receipt'?r.title:human(r.title)}</h1>
     <p className="mt-2 text-2xl font-semibold tabular-nums">{formatCurrencyMinorUnits(r.amountMinor,r.currency)}</p></div>
    {r.summaryOnly&&<p role="status" className="text-sm text-zinc-600">Showing the available workspace summary. Additional details and PDF links require the updated local API.</p>}
    {!!info.length&&<dl className="grid gap-3 sm:grid-cols-2">{info.map(f=><div key={f.label}>
     <dt className="text-sm text-zinc-600">{f.label}</dt><dd className="break-words font-medium">{displayField(f.label,f.value,site.timeZone)}</dd></div>)}</dl>}
    {!!r.lines.length&&<section><h2 className="section-title">Invoice charges</h2>
     {r.lines.map((line,i)=><div key={i} className="flex justify-between gap-3 border-t py-2">
      <span>{human(line.label)}</span><strong>{formatCurrencyMinorUnits(line.amountMinor,r.currency)}</strong></div>)}</section>}
    {!!r.related.length&&<section className="space-y-2"><h2 className="section-title">Related records</h2>
     {r.related.map(link=><Link className="flex items-center gap-2 text-emerald-800 underline" key={link.kind+link.id}
      to={recordPath(site.id,link.kind,link.id)}>{link.label}<ArrowRight className="size-4" aria-hidden="true"/></Link>)}</section>}
    {r.pdfId&&<a className="button button-secondary inline-flex items-center gap-2"
      href={`/api/v1${sitePath(site.id)}/vehicle-financial-documents/${r.pdfId}/pdf`}>
      <FileText className="size-4" aria-hidden="true"/>Download branded PDF</a>}
    {!!refs.length&&<details className="border-t pt-3"><summary className="cursor-pointer font-medium">Record references</summary>
     <dl className="mt-3 space-y-3">{refs.map(f=><BillingReference key={f.label} label={f.label} value={f.value}
      name={info.find(i=>i.label===f.label.replace(/ staff ID$/,'').replace(/ ID$/,''))?.value}/>)}</dl></details>}
   </section>}
 </>;
}
