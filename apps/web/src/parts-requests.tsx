import { evidenceEnabled } from './evidence-capability';
import {useScopedWorkspaceAccess} from './scoped-workspace-access';
import { PartsInventory } from './parts-inventory';
import { WorkspaceRecordTable,StatusPill } from './workspace-record-table';
import { PartsCatalogue } from './parts-catalogue';
import { useEffect,useRef,useState,type FormEvent } from 'react';
import { useMutation,useQueries,useQuery,useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError,evidenceIntentContentPath,evidenceIntentSchema,evidenceRecordPath,evidenceRecordSchema,
  myTaskEvidenceIntentPath,request,sitePath,uploadEvidenceFile } from './api';
import { Button,Empty,Failure,Loading,PageHeading,dateTime,useOnline } from './ui';
import { useStaff } from './workspace';

const uuid=z.string().uuid();
const view=z.object({
 id:uuid,workOrderId:uuid,workOrderReference:z.string(),taskId:uuid,taskReference:z.string(),taskTitle:z.string(),
 vehicleLabel:z.string(),vin:z.string(),requestedBy:z.string(),createdAt:z.string(),
 partName:z.string(),manufacturer:z.string().nullable(),partNumber:z.string().nullable(),
 specifications:z.string(),fitmentNotes:z.string(),quantity:z.number(),unit:z.string(),urgency:z.string(),reason:z.string(),
 revision:z.number().int(),status:z.string(),
 updates:z.array(z.object({status:z.string(),note:z.string(),recordedBy:z.string(),recordedAt:z.string()})),
 photos:z.array(z.object({id:uuid,name:z.string(),mediaType:z.string()})),
});
const list=z.object({items:z.array(view),page:z.number().int(),totalPages:z.number().int()});
type Part=z.infer<typeof view>;
type Task={workOrderId:string;taskId:string;workPlanRevisionId:string;assignmentRevision:number};
const labels:Record<string,string>={requested:'Requested',sourcing:'Sourcing',backordered:'Backordered','needs-clarification':'Needs clarification'};
const taskPath=(site:string,t:Task)=>`${sitePath(site)}/my-tasks/${t.workOrderId}/${t.taskId}/parts-requests`;

function Photo({siteId,id,name}:{siteId:string;id:string;name:string}) {
 const [url,setUrl]=useState<string|null>(null),[error,setError]=useState('');
 const current=useRef<string|null>(null);
 useEffect(()=>()=>{if(current.current)URL.revokeObjectURL(current.current);},[]);
 const load=useMutation({mutationFn:async()=>{
   const response=await fetch(`/api/v1${sitePath(siteId)}/evidence/${id}/download`,{credentials:'include'});
   if(!response.ok) throw Error('The image could not be opened.');
   return URL.createObjectURL(await response.blob());
 },onSuccess:value=>{if(current.current)URL.revokeObjectURL(current.current);current.current=value;setUrl(value);setError('');},
 onError:e=>setError(e.message)});
 return <div className="mt-2">
  <Button type="button" variant="secondary" disabled={load.isPending} onClick={()=>url?setUrl(null):load.mutate()}>{url?'Hide photo':`View photo · ${name}`}</Button>
  {url&&<img src={url} alt={`Part reference: ${name}`} className="mt-2 max-h-72 max-w-full rounded-lg object-contain"/>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}

function PartCard({part,siteId,canUpdate,timeZone}:{part:Part;siteId:string;canUpdate:boolean;timeZone:string}) {
 const [editing,setEditing]=useState(false),[status,setStatus]=useState<'sourcing'|'backordered'|'needs-clarification'>('sourcing');
 const [note,setNote]=useState(''),[message,setMessage]=useState('');
 const client=useQueryClient();
 const attempt=useRef<{key:string;body:unknown}|null>(null);
 const update=useMutation({mutationFn:()=>{
   const body={expectedRevision:part.revision,status,note:note.trim()};
   if(!attempt.current)attempt.current={key:crypto.randomUUID(),body};
   return request(`${sitePath(siteId)}/parts-requests/${part.id}/updates`,view,{method:'POST',commandId:attempt.current.key,body:attempt.current.body});
 },onSuccess:async()=>{attempt.current=null;setEditing(false);setNote('');setMessage('Sourcing update saved.');
   await client.invalidateQueries({queryKey:['parts-requests',siteId]});},
 onError:e=>{if(e instanceof ApiError&&e.status<500)attempt.current=null;}});
 return <article className="panel space-y-3 p-5">
  <div className="flex flex-wrap items-start justify-between gap-2">
   <div><h3 className="section-title">{part.partName}</h3><p className="text-sm text-zinc-600">{part.workOrderReference} · {part.taskReference} · {part.taskTitle}</p></div>
   <span className="rounded-full border border-zinc-300 px-3 py-1 text-sm font-medium">{labels[part.status]??part.status}</span>
  </div>
  <p className="text-sm">{part.vehicleLabel} · {part.vin}</p>
  <dl className="grid gap-3 text-sm sm:grid-cols-2">
   {Object.entries({'Quantity':`${part.quantity} ${part.unit}`,'Urgency':part.urgency,'Manufacturer':part.manufacturer??'Unknown',
    'Manufacturer part number':part.partNumber??'Unknown','Specifications':part.specifications,'Fitment notes':part.fitmentNotes,
    'Reason':part.reason,'Requested by':part.requestedBy}).map(([key,value])=><div key={key}><dt className="font-medium text-zinc-600">{key}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}
  </dl>
  <p className="text-xs text-zinc-600">{dateTime(part.createdAt,timeZone)}</p>
  {part.photos.map(photo=><Photo key={photo.id} siteId={siteId} id={photo.id} name={photo.name}/>)}
  {part.updates.length>0&&<details><summary className="cursor-pointer font-medium">Sourcing history</summary>
   {part.updates.map((u,i)=><p className="mt-2 text-sm" key={i}>{labels[u.status]} · {u.note} · {u.recordedBy} · {dateTime(u.recordedAt,timeZone)}</p>)}
  </details>}
  {canUpdate&&<Button type="button" variant="secondary" onClick={()=>setEditing(v=>!v)}>{editing?'Cancel update':'Update sourcing'}</Button>}
  {editing&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();update.mutate();}}>
   <label className="block">Sourcing status<select className="mt-1 w-full" value={status} onChange={e=>setStatus(e.target.value as typeof status)}>
    {(['sourcing','backordered','needs-clarification'] as const).map(s=><option key={s} value={s}>{labels[s]}</option>)}
   </select></label>
   <label className="block">Update note<textarea className="mt-1 w-full" required minLength={5} maxLength={1500} value={note} onChange={e=>setNote(e.target.value)}/></label>
   <Button disabled={update.isPending}>Save sourcing update</Button>
   {update.isError&&<p role="alert">{update.error.message}</p>}
  </form>}
  {message&&<p role="status">{message}</p>}
  <p className="text-xs text-zinc-600">A request or sourcing update does not approve purchase, fitment or installation.</p>
 </article>;
}

export function PartsRequestList({siteId,orderId,task}:{siteId:string;orderId?:string;task?:Task}) {
 const {site}=useStaff();
 const [page,setPage]=useState(1);
 const path=task?taskPath(siteId,task):`${sitePath(siteId)}/parts-requests`;
 const data=useQuery({queryKey:['parts-requests',siteId,orderId??task?.workOrderId,task?.taskId,page],
  queryFn:()=>request(path+'?'+new URLSearchParams({page:String(page),...(!task&&orderId?{workOrderId:orderId}:{})}),list),retry:false});
 return <div className="space-y-3">
  {data.isPending?<Loading label="Loading parts requests"/>:data.isError?<Failure error={data.error} retry={()=>void data.refetch()}/>:
   data.data.items.length===0?<Empty title="No parts requests">Requests will appear here when an assigned technician submits one.</Empty>:
   <WorkspaceRecordTable caption="Technician parts requests" items={data.data.items} rowKey={p=>p.id}
    detailLabel={p=>p.partName+' on '+p.workOrderReference}
    searchText={p=>[p.partName,p.partNumber,p.manufacturer,p.workOrderReference,p.vehicleLabel,p.requestedBy,p.status].join(' ')}
    columns={[
     {label:'Part requested',render:p=><div><strong>{p.partName}</strong><div className="text-sm text-zinc-600">{p.partNumber??'Part number unknown'}</div></div>},
     {label:'Work order',render:p=><div>{p.workOrderReference}<div className="text-sm text-zinc-600">{p.vehicleLabel}</div></div>},
     {label:'Quantity',render:p=>`${p.quantity} ${p.unit}`},
     {label:'Status',render:p=><StatusPill tone={p.status==='backordered'||p.status==='needs-clarification'?'attention':'neutral'}>{labels[p.status]??p.status}</StatusPill>},
     {label:'Requested by',render:p=><div>{p.requestedBy}<div className="text-sm text-zinc-600">{dateTime(p.createdAt,site.timeZone)}</div></div>},
    ]}
    details={p=><PartCard part={p} siteId={siteId} canUpdate={!task&&site.canWrite&&site.roleCodes.some(r=>['parts-inventory','parts-logistics'].includes(r))} timeZone={site.timeZone}/>}
   />}
  {data.data&&data.data.totalPages>1&&<div className="flex items-center gap-3">
   <Button variant="secondary" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
   <span>Page {data.data.page} of {data.data.totalPages}</span>
   <Button variant="secondary" disabled={page>=data.data.totalPages} onClick={()=>setPage(p=>p+1)}>Next</Button>
  </div>}
 </div>;
}

export function PartsWorkspace() {
 const {site}=useStaff();
 const access=useScopedWorkspaceAccess(site.id);
 return <><PageHeading title="Parts and inventory">Review technician requests, catalogue proposals and site stock.</PageHeading>
  <nav aria-label="Parts workspace sections" className="mb-5 flex flex-wrap gap-4 text-sm">
   <a className="text-link" href="#parts-requests">Requests</a>
   {access.data?.navigation.catalogue&&<a className="text-link" href="#parts-catalogue">Catalogue</a>}
   {site.roleCodes.some(r=>['head-service-centre','parts-inventory','parts-logistics','quality-inspector','ev-team-lead','ice-team-lead','supervisor'].includes(r))&&<a className="text-link" href="#parts-stock">Stock and receiving</a>}
  </nav><section id="parts-requests" aria-label="Technician requests"><h2 className="section-title">Technician requests</h2><p className="mb-3 text-sm text-zinc-600">Review specifications and sourcing updates for each job.</p></section>
  <PartsRequestList siteId={site.id}/>
  {access.data?.navigation.catalogue&&
   <PartsCatalogue siteId={site.id} timeZone={site.timeZone}/>}
  {site.roleCodes.some(r=>['head-service-centre','parts-inventory','parts-logistics','quality-inspector','ev-team-lead','ice-team-lead','supervisor'].includes(r))&&
   <PartsInventory siteId={site.id} timeZone={site.timeZone}/>}</>;
}

export function TaskPartsRequests({siteId,task}:{siteId:string;task:Task}) {
 const online=useOnline(),client=useQueryClient();
 const [open,setOpen]=useState(false),[name,setName]=useState(''),[manufacturer,setManufacturer]=useState(''),[number,setNumber]=useState('');
 const [spec,setSpec]=useState(''),[fit,setFit]=useState(''),[quantity,setQuantity]=useState('1');
 const [unit,setUnit]=useState<'piece'|'set'|'pack'>('piece'),[urgency,setUrgency]=useState<'normal'|'urgent'>('normal');
 const [reason,setReason]=useState(''),[photos,setPhotos]=useState<{id:string;name:string}[]>([]),[message,setMessage]=useState('');
 const attempt=useRef<{key:string;body:unknown}|null>(null);
 const upload=useMutation({mutationFn:async(file:File)=>{
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error('Choose a JPEG, PNG or WebP image.');
  const intent=await request(myTaskEvidenceIntentPath(siteId,task.workOrderId,task.taskId),evidenceIntentSchema,{
   method:'POST',commandId:crypto.randomUUID(),body:{expectedWorkPlanRevisionId:task.workPlanRevisionId,
    expectedAssignmentRevision:task.assignmentRevision,displayName:file.name,declaredMediaType:file.type,expectedBytes:file.size}});
  const result=await uploadEvidenceFile(evidenceIntentContentPath(siteId,intent.id),file,()=>{});
  return {id:result.evidenceId,name:file.name};
 },onSuccess:photo=>{setPhotos(p=>[...p,photo]);setMessage('Photo uploaded. Waiting for its security check.');},
 onError:e=>setMessage(e.message)});
 const statuses=useQueries({queries:photos.map(p=>({queryKey:['parts-photo-status',siteId,p.id],
  queryFn:()=>request(evidenceRecordPath(siteId,p.id),evidenceRecordSchema),retry:false,
  refetchInterval:(q:{state:{data:{state:string}|undefined}})=>['pending','quarantined'].includes(q.state.data?.state??'')?1500:false}))});
 const ready=photos.every((_,i)=>statuses[i]?.data?.state==='accepted');
 const save=useMutation({mutationFn:()=>{
  const body={expectedWorkPlanRevisionId:task.workPlanRevisionId,expectedAssignmentRevision:task.assignmentRevision,
   partName:name.trim(),manufacturer:manufacturer.trim()||null,partNumber:number.trim()||null,specifications:spec.trim(),
   fitmentNotes:fit.trim(),quantity:Number(quantity),unit,urgency,reason:reason.trim(),photoIds:photos.map(p=>p.id)};
  if(!attempt.current)attempt.current={key:crypto.randomUUID(),body};
  return request(taskPath(siteId,task),view,{method:'POST',commandId:attempt.current.key,body:attempt.current.body});
 },onSuccess:async()=>{attempt.current=null;setOpen(false);setName('');setManufacturer('');setNumber('');setSpec('');setFit('');
  setQuantity('1');setUnit('piece');setUrgency('normal');setReason('');setPhotos([]);setMessage('Parts request submitted.');
  await client.invalidateQueries({queryKey:['parts-requests',siteId]});},
 onError:e=>{if(e instanceof ApiError&&e.status<500)attempt.current=null;setMessage(e.message);}});
 function submit(e:FormEvent){e.preventDefault();save.mutate();}
 return <section className="panel mb-5 space-y-3 p-5">
  <h2 className="section-title">Parts for this task</h2>
  <Button type="button" variant="secondary" disabled={!online} onClick={()=>setOpen(v=>!v)}>{open?'Close request form':'Request a part'}</Button>
  {message&&<p role="status">{message}</p>}
  {open&&<form className="space-y-3" onSubmit={submit}>
   {([['Part name',name,setName,2,160],['Manufacturer (if known)',manufacturer,setManufacturer,0,120],
     ['Manufacturer part number (if known)',number,setNumber,0,120]] as const).map(([label,value,set,min,max])=>
     <label className="block" key={label}>{label}<input className="mt-1 w-full" value={value} onChange={e=>set(e.target.value)} required={min>0} minLength={min||undefined} maxLength={max}/></label>)}
   <label className="block">Specifications<textarea className="mt-1 w-full" required minLength={5} maxLength={3000} value={spec} onChange={e=>setSpec(e.target.value)}/>
    <span className="text-xs text-zinc-600">Include size, rating, material, connector or identifying markings where relevant.</span></label>
   <label className="block">Fitment and location<textarea className="mt-1 w-full" required minLength={5} maxLength={1500} value={fit} onChange={e=>setFit(e.target.value)}/>
    <span className="text-xs text-zinc-600">Describe the vehicle variant, mounting position and any compatibility uncertainty.</span></label>
   <div className="grid gap-3 sm:grid-cols-3">
    <label>Quantity<input className="mt-1 w-full" type="number" min="1" max="10000" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
    <label>Unit<select className="mt-1 w-full" value={unit} onChange={e=>setUnit(e.target.value as typeof unit)}>
     <option value="piece">Piece</option><option value="set">Set</option><option value="pack">Pack</option></select></label>
    <label>Urgency<select className="mt-1 w-full" value={urgency} onChange={e=>setUrgency(e.target.value as typeof urgency)}>
     <option value="normal">Normal</option><option value="urgent">Urgent</option></select></label>
   </div>
   <label className="block">Reason for request<textarea className="mt-1 w-full" required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {evidenceEnabled ? <><label className="block">Add reference photo (optional)
    <input className="mt-1 block w-full" type="file" accept="image/jpeg,image/png,image/webp" disabled={!online||upload.isPending||photos.length>=4}
      onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)upload.mutate(file);}}/>
   </label>
   <p className="text-xs text-zinc-600">Up to four photos. Include markings or a clear view of the part where available.</p></> : <p>Reference photos are unavailable until secure evidence storage and scanning are enabled.</p>}
   {photos.map((p,i)=><div key={p.id} className="flex items-center justify-between gap-2 text-sm">
    <span>{p.name} · {statuses[i]?.data?.state??(statuses[i]?.isError?'Check failed':'Checking')}</span>
    <Button type="button" variant="secondary" onClick={()=>setPhotos(prev=>prev.filter(x=>x.id!==p.id))}>Remove</Button>
   </div>)}
   <Button disabled={!online||save.isPending||upload.isPending||!ready}>Submit parts request</Button>
   {save.isError&&<p role="alert">{save.error.message}</p>}
  </form>}
  <PartsRequestList siteId={siteId} task={task}/>
 </section>;
}
