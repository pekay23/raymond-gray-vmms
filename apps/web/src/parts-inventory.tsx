import { useRef,useState,type FormEvent } from 'react';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError,request,sitePath } from './api';
import { Button,Empty,Failure,Loading,dateTime } from './ui';
import { WorkspaceRecordTable,StatusPill } from './workspace-record-table';

const id=z.string().uuid();
const lot=z.object({id,partNumber:z.string(),description:z.string(),supplier:z.string(),documentReference:z.string(),
 quantity:z.string(),unit:z.string(),serial:z.string().nullable(),supplierLot:z.string().nullable(),
 receivedAt:z.string(),recordedBy:z.string(),reversed:z.boolean(),quarantine:z.string(),available:z.string(),reserved:z.string(),issued:z.string()});
const inventory=z.object({items:z.array(lot),page:z.number(),totalPages:z.number(),canManage:z.boolean(),canRelease:z.boolean()});
const history=z.object({items:z.array(z.object({id,kind:z.string(),quantity:z.string(),reservationId:id.nullable(),
 workOrderId:id.nullable(),workOrderReference:z.string().nullable(),reason:z.string(),evidenceReference:z.string().nullable(),
 actor:z.string(),recordedAt:z.string()})),page:z.number(),totalPages:z.number(),
 });
type Lot=z.infer<typeof lot>;
type Inventory=z.infer<typeof inventory>;
type Kind='release'|'reserve'|'unreserve'|'issue'|'return'|'reverse-receipt';
const labels:Record<string,string>={release:'Independent inspection release',reserve:'Reserve for work order',
 unreserve:'Cancel reservation',issue:'Issue to work order',return:'Return to quarantine','reverse-receipt':'Reverse receipt'};
const display=(v:string)=>v.replace(/\.0+$/,'').replace(/(\.\d*?)0+$/,'$1');
function useCommand(siteId:string,onDone:()=>void) {
 const client=useQueryClient(),attempt=useRef<{key:string;body:unknown}|null>(null);
 return useMutation({mutationFn:({path,body}:{path:string;body:unknown})=>{
  if(!attempt.current)attempt.current={key:crypto.randomUUID(),body};
  return request(`${sitePath(siteId)}/parts/${path}`,z.object({id}),{method:'POST',commandId:attempt.current.key,body:attempt.current.body});
 },onSuccess:async()=>{attempt.current=null;await client.invalidateQueries({queryKey:['parts-inventory',siteId]});
  await client.invalidateQueries({queryKey:['parts-stock-history',siteId]});
  await client.invalidateQueries({queryKey:['parts-inventory-options',siteId]});
  await client.invalidateQueries({queryKey:['parts-supplier',siteId]});onDone();},
 onError:e=>{if(e instanceof ApiError&&e.status>=400&&e.status<500)attempt.current=null;}});
}
function OptionPicker({siteId,kind,label,value,onChange,receiptId}:{siteId:string;kind:'supplier'|'supplier-admin'|'proposal'|'order'|'reservation';
 label:string;value:string;onChange:(v:string)=>void;receiptId?:string}) {
 const [search,setSearch]=useState(''),[page,setPage]=useState(1);
 const options=useQuery({queryKey:['parts-inventory-options',siteId,kind,receiptId,search,page],
  queryFn:()=>request(`${sitePath(siteId)}/parts/inventory/options?${new URLSearchParams({kind,q:search,page:String(page),...(receiptId?{receiptId}:{})})}`,
   z.object({items:z.array(z.object({value:z.string(),label:z.string()})),hasNext:z.boolean()})),retry:false});
 return <div className="space-y-1">
  <label className="block">Search {label.toLowerCase()}<input value={search} maxLength={120} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label>
  <label className="block">{label}<select aria-label={label} required value={value} onChange={e=>onChange(e.target.value)}>
   <option value="">Choose {label.toLowerCase()}</option>
   {value&&!options.data?.items.some(o=>o.value===value)&&<option value={value}>Previously selected</option>}
   {options.data?.items.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
  </select></label>
  {options.isError&&<p role="alert">{options.error.message}</p>}
  {page>1||options.data?.hasNext?<div className="flex gap-2"><Button type="button" variant="secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous results</Button>
   <Button type="button" variant="secondary" disabled={!options.data?.hasNext} onClick={()=>setPage(p=>p+1)}>Next results</Button></div>:null}
 </div>;
}
function SupplierForm({siteId,close}:{siteId:string;close:()=>void}) {
 const [name,setName]=useState(''),[partyId,setPartyId]=useState(''),[existing,setExisting]=useState(false),[reason,setReason]=useState('');
 const save=useCommand(siteId,close);
 return <form className="panel space-y-3 p-5" onSubmit={e=>{e.preventDefault();save.mutate({path:'suppliers',body:existing?{partyId:partyId.trim(),reason:reason.trim()}:{name:name.trim(),reason:reason.trim()}});}}>
  <h3 className="section-title">Associate a supplier</h3>
  <p>Create a supplier party for this site. Use an existing party reference only when its identity has been confirmed.</p>
  <label className="flex gap-2"><input type="checkbox" checked={existing} onChange={e=>setExisting(e.target.checked)}/> Use an existing party reference</label>
  {existing?<label className="block">Confirmed party reference<input required value={partyId} onChange={e=>setPartyId(e.target.value)}/></label>:
   <label className="block">Supplier name<input required minLength={2} maxLength={160} value={name} onChange={e=>setName(e.target.value)}/></label>}
  <label className="block">Reason<textarea required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  <Button disabled={save.isPending}>Associate supplier</Button> <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
  {save.isError&&<p role="alert">{save.error.message}</p>}
 </form>;
}
function ManageSupplier({siteId,close}:{siteId:string;close:()=>void}) {
 const [selected,setSelected]=useState(''),[reason,setReason]=useState('');
 const detail=useQuery({queryKey:['parts-supplier',siteId,selected],enabled:Boolean(selected),queryFn:()=>
  request(`${sitePath(siteId)}/parts/suppliers/${selected}`,z.object({id,name:z.string(),revision:z.number(),state:z.enum(['active','inactive'])})),retry:false});
 const save=useCommand(siteId,close);
 return <form className="panel space-y-3 p-5" onSubmit={e=>{e.preventDefault();if(!detail.data)return;
  save.mutate({path:`suppliers/${selected}/status`,body:{expectedRevision:detail.data.revision,
   state:detail.data.state==='active'?'inactive':'active',reason:reason.trim()}});}}>
  <h3 className="section-title">Manage supplier association</h3>
  <OptionPicker siteId={siteId} kind="supplier-admin" label="Site supplier" value={selected} onChange={setSelected}/>
  {detail.isError&&<p role="alert">{detail.error.message}</p>}
  {detail.data&&<><p>{detail.data.name} · {detail.data.state}</p>
   <label className="block">{detail.data.state==='active'?'Why deactivate this supplier?':'Why reactivate this supplier?'}
    <input required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}
     placeholder={detail.data.state==='active'?'e.g. Supplier no longer used':'e.g. Supplier relationship resumed'}/>
   </label>
   <p className="text-sm text-zinc-600">This note is saved with your name and the status change for the audit history.</p>
   <Button disabled={save.isPending}>{detail.data.state==='active'?'Deactivate association':'Reactivate association'}</Button></>}
  <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
  {save.isError&&<p role="alert">{save.error.message}</p>}
 </form>;
}
function ReceiptForm({siteId,close,replaces}:{siteId:string;close:()=>void;replaces:Lot|undefined}) {
 const [supplier,setSupplier]=useState(''),[proposal,setProposal]=useState(''),[q,setQ]=useState('1');
 const [unit,setUnit]=useState('piece'),[serial,setSerial]=useState(''),[serialised,setSerialised]=useState(false);
 const [lot,setLot]=useState(''),[doc,setDoc]=useState(''),[date,setDate]=useState(''),[reason,setReason]=useState('');
 const save=useCommand(siteId,close);
 function submit(e:FormEvent){e.preventDefault();const [proposalId,revision]=proposal.split(':');if(!proposalId||!revision)return;
  save.mutate({path:'goods-receipts',body:{supplierId:supplier,proposalId,proposalRevision:Number(revision),
   quantity:q,unit,serial:serialised?serial.trim():null,supplierLot:lot.trim()||null,documentReference:doc.trim(),
   receivedAt:date?new Date(date).toISOString():new Date().toISOString(),replacesId:replaces?.id??null,reason:reason.trim()}});
 }
 return <form className="panel space-y-3 p-5" onSubmit={submit}>
  <h3 className="section-title">{replaces?'Replacement receipt':'Record goods receipt'}</h3>
  <p>Received goods enter quarantine until an independent inspector releases them.</p>
  <OptionPicker siteId={siteId} kind="supplier" label="Supplier" value={supplier} onChange={setSupplier}/>
  <OptionPicker siteId={siteId} kind="proposal" label="Catalogue revision" value={proposal} onChange={setProposal}/>
  <label className="block">Quantity<input required inputMode="decimal" value={q} onChange={e=>setQ(e.target.value)}/></label>
  <label className="block">Unit<select value={unit} onChange={e=>setUnit(e.target.value)}>
   {['piece','set','pack','m','L','kg'].map(u=><option key={u}>{u}</option>)}</select></label>
  <label className="flex items-center gap-2"><input type="checkbox" checked={serialised} onChange={e=>setSerialised(e.target.checked)}/> Serialized piece</label>
  {serialised&&<label className="block">Serial number<input required maxLength={120} value={serial} onChange={e=>setSerial(e.target.value)}/></label>}
  <label className="block">Supplier lot (optional)<input maxLength={120} value={lot} onChange={e=>setLot(e.target.value)}/></label>
  <label className="block">Delivery document reference<input required maxLength={160} value={doc} onChange={e=>setDoc(e.target.value)}/></label>
  <label className="block">Received time (optional)<input type="datetime-local" value={date} onChange={e=>setDate(e.target.value)}/></label>
  <label className="block">Reason<textarea required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  <Button disabled={save.isPending}>Record quarantined receipt</Button> <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
  {save.isError&&<p role="alert">{save.error.message}</p>}
 </form>;
}
function LotCard({siteId,item,data,timeZone,onReplace}:{siteId:string;item:Lot;data:Inventory;timeZone:string;onReplace:()=>void}) {
 const [open,setOpen]=useState(false),[kind,setKind]=useState<Kind|null>(null),[page,setPage]=useState(1);
 const [quantity,setQuantity]=useState(''),[reason,setReason]=useState(''),[evidence,setEvidence]=useState('');
 const [order,setOrder]=useState(''),[reservation,setReservation]=useState('');
 const hist=useQuery({queryKey:['parts-stock-history',siteId,item.id,page],enabled:open||kind!==null,
  queryFn:()=>request(`${sitePath(siteId)}/parts/inventory/${item.id}/history?page=${page}`,history),retry:false});
 const save=useCommand(siteId,()=>{setKind(null);setQuantity('');setReason('');setEvidence('');setOrder('');setReservation('');});
 const actions:Kind[]=[...(data.canRelease?['release' as const]:[]),...(data.canManage?
  ['reserve','unreserve','issue','return','reverse-receipt'] as const:[])];
 function submit(e:FormEvent){e.preventDefault();if(!kind)return;
  save.mutate({path:'movements',body:{receiptId:item.id,kind,quantity,reason:reason.trim(),
   evidenceReference:kind==='release'?evidence.trim():null,workOrderId:kind==='reserve'?order:null,taskId:null,
   reservationId:['unreserve','issue','return'].includes(kind)?reservation:null}});
 }
 return <article className="panel space-y-3 p-5">
  <h3 className="section-title">{item.partNumber} · {item.description}</h3>
  <p>{item.supplier} · Delivery {item.documentReference}{item.reversed?" · Reversed":""}</p>
  <p className="text-sm">Received {dateTime(item.receivedAt,timeZone)} · {item.recordedBy}{item.serial?' · Serial '+item.serial:''}{item.supplierLot?' · Lot '+item.supplierLot:''}</p>
  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
   {Object.entries({Quarantined:item.quarantine,Available:item.available,Reserved:item.reserved,Issued:item.issued}).map(([k,v])=>
    <div key={k}><dt className="text-sm font-medium">{k}</dt><dd>{display(v)} {item.unit}</dd></div>)}
  </dl>
  <div className="flex flex-wrap gap-2">{item.reversed&&data.canManage&&<Button variant="secondary" onClick={onReplace}>Record replacement</Button>}{actions.filter(()=>!item.reversed).map(a=><Button key={a} variant="secondary" onClick={()=>{
   setKind(a);setQuantity(a==='reverse-receipt'?display(item.quantity):'');setReservation('');setReason('');setEvidence('');setOrder('');
  }}>{labels[a]}</Button>)}</div>
  {kind&&<form className="space-y-3 border-t pt-3" onSubmit={submit}>
   <h4 className="font-semibold">{labels[kind]}</h4>
   {kind==='release'&&<><p>Confirm independent inspection evidence before releasing quarantined stock.</p>
    <label className="block">Inspection evidence reference<input required maxLength={500} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label></>}
   {kind==='reserve'&&<OptionPicker siteId={siteId} kind="order" label="Work order" value={order} onChange={setOrder}/>}
   {['unreserve','issue','return'].includes(kind)&&<OptionPicker siteId={siteId} kind="reservation" label="Reservation" receiptId={item.id} value={reservation} onChange={setReservation}/>}
   {hist.isError&&<Failure error={hist.error} retry={()=>void hist.refetch()}/>}
   <label className="block">Quantity ({item.unit})<input required inputMode="decimal" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
   <label className="block">Reason<textarea required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <Button disabled={save.isPending}>Save movement</Button> <Button type="button" variant="secondary" onClick={()=>setKind(null)}>Cancel</Button>
   {save.isError&&<p role="alert">{save.error.message}</p>}
  </form>}
  <Button variant="secondary" onClick={()=>setOpen(v=>!v)}>{open?'Hide stock history':'Stock history'}</Button>
  {open&&(hist.isPending?<Loading label="Loading stock history"/>:hist.isError?<Failure error={hist.error} retry={()=>void hist.refetch()}/>:
   <div className="space-y-2">{hist.data.items.length===0&&<p>No stock movements yet.</p>}
    {hist.data.items.map(h=><p key={h.id} className="border-t pt-2 text-sm">{labels[h.kind]??h.kind} · {display(h.quantity)} {item.unit}
     {h.workOrderReference?' · '+h.workOrderReference:''} · {h.actor} · {dateTime(h.recordedAt,timeZone)}<br/>{h.reason}
     {h.evidenceReference?' · '+h.evidenceReference:''}</p>)}
    {hist.data.totalPages>1&&<div className="flex gap-3"><Button variant="secondary" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
     <span>Page {hist.data.page} of {hist.data.totalPages}</span><Button variant="secondary" disabled={page>=hist.data.totalPages} onClick={()=>setPage(p=>p+1)}>Next</Button></div>}
   </div>)}
 </article>;
}
export function PartsInventory({siteId,timeZone}:{siteId:string;timeZone:string}) {
 const [page,setPage]=useState(1),[form,setForm]=useState<'supplier'|'manage-supplier'|'receipt'|null>(null),[replaces,setReplaces]=useState<Lot|undefined>();
 const data=useQuery({queryKey:['parts-inventory',siteId,page],queryFn:()=>request(`${sitePath(siteId)}/parts/inventory?page=${page}`,inventory),retry:false});
 return <section id="parts-stock" className="mt-8 space-y-4" aria-label="Parts inventory">
  <div><h2 className="section-title">Stock and goods receiving</h2>
   <p className="text-sm text-zinc-600">Review balances by delivery. Open a record for movements, serials and stock actions.</p></div>
  {data.isPending?<Loading label="Loading inventory"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {data.data.canManage&&<div className="flex flex-wrap gap-2">
    <Button onClick={()=>setForm('supplier')}>Associate supplier</Button>
    <Button variant="secondary" onClick={()=>setForm('manage-supplier')}>Manage suppliers</Button>
    <Button onClick={()=>{setReplaces(undefined);setForm('receipt');}}>Record goods receipt</Button></div>}
   {form==='manage-supplier'&&<ManageSupplier siteId={siteId} close={()=>setForm(null)}/>}
   {form==='supplier'&&<SupplierForm siteId={siteId} close={()=>setForm(null)}/>}
   {form==='receipt'&&<ReceiptForm siteId={siteId} replaces={replaces} close={()=>{setForm(null);setReplaces(undefined);}}/>}
   {!data.data.items.length&&<Empty title="No goods receipts">Receipts appear here in quarantine.</Empty>}
   {data.data.items.length>0&&<WorkspaceRecordTable caption="Goods receipts and stock balances"
    items={data.data.items} rowKey={item=>item.id} detailLabel={item=>item.documentReference}
    searchText={item=>[item.partNumber,item.description,item.supplier,item.documentReference,item.serial,item.supplierLot].join(' ')}
    columns={[
     {label:'Part',render:item=><div><strong>{item.partNumber}</strong><div className="text-sm text-zinc-600">{item.description}</div></div>},
     {label:'Supplier / delivery',render:item=><div>{item.supplier}<div className="text-sm text-zinc-600">{item.documentReference}</div></div>},
     {label:'Available',render:item=><StatusPill tone={Number(item.available)>0?'good':'neutral'}>{display(item.available)} {item.unit}</StatusPill>},
     {label:'Reserved',render:item=>`${display(item.reserved)} ${item.unit}`},
     {label:'Quarantine',render:item=>item.reversed?<StatusPill tone="attention">Reversed</StatusPill>:`${display(item.quarantine)} ${item.unit}`},
    ]}
    details={item=><LotCard siteId={siteId} item={item} data={data.data} timeZone={timeZone} onReplace={()=>{setReplaces(item);setForm('receipt');document.getElementById('parts-stock')?.scrollIntoView({behavior:'smooth'});}}/>}
   />}
   {data.data.totalPages>1&&<div className="flex gap-3"><Button variant="secondary" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
    <span>Page {data.data.page} of {data.data.totalPages}</span><Button variant="secondary" disabled={page>=data.data.totalPages} onClick={()=>setPage(p=>p+1)}>Next</Button></div>}
  </>}
 </section>;
}
