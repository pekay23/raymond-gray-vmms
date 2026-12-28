import { useRef,useState } from 'react';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError,request,sitePath } from './api';
import { Button,Empty,Failure,Loading,dateTime } from './ui';
import { WorkspaceRecordTable,StatusPill } from './workspace-record-table';

const claim=z.object({make:z.string(),model:z.string(),variantReference:z.string().nullable(),sourceReference:z.string()});
const item=z.object({proposalId:z.string().uuid(),revision:z.number().int(),manufacturerPartNumber:z.string(),
 description:z.string(),variantClaims:z.array(claim),sourceReference:z.string(),reason:z.string(),proposedBy:z.string(),
 recordedAt:z.string(),isLatest:z.boolean(),state:z.literal('unreviewed-proposal'),availableQuantity:z.literal('0')});
const list=z.object({items:z.array(item),page:z.number().int(),totalPages:z.number().int(),canPrepare:z.boolean()});
type Proposal=z.infer<typeof item>;
type Claim=z.infer<typeof claim>;
const blankClaim=():Claim=>({make:'',model:'',variantReference:null,sourceReference:''});

function ProposalForm({siteId,proposal,onClose}:{siteId:string;proposal:Proposal|null;onClose:()=>void}) {
 const [number,setNumber]=useState(proposal?.manufacturerPartNumber??''),[description,setDescription]=useState(proposal?.description??'');
 const [source,setSource]=useState(proposal?.sourceReference??''),[reason,setReason]=useState('');
 const [claims,setClaims]=useState<Claim[]>(proposal?.variantClaims??[]);
 const client=useQueryClient();
 const attempt=useRef<{key:string;body:unknown}|null>(null);
 const save=useMutation({mutationFn:()=>{
  const body={expectedRevision:proposal?.revision??0,manufacturerPartNumber:number.trim(),description:description.trim(),
   sourceReference:source.trim(),reason:reason.trim(),variantClaims:claims.map(c=>({...c,make:c.make.trim(),model:c.model.trim(),
    variantReference:c.variantReference?.trim()||null,sourceReference:c.sourceReference.trim()}))};
  if(!attempt.current)attempt.current={key:crypto.randomUUID(),body};
  return request(`${sitePath(siteId)}/parts/catalogue-proposals${proposal?'/'+proposal.proposalId+'/revisions':''}`,item,
   {method:'POST',commandId:attempt.current.key,body:attempt.current.body});
 },onSuccess:async()=>{attempt.current=null;await client.invalidateQueries({queryKey:['parts-catalogue',siteId]});await client.invalidateQueries({queryKey:['parts-inventory',siteId]});onClose();},
 onError:e=>{if(e instanceof ApiError&&e.status<500)attempt.current=null;}});
 function changeClaim(i:number,patch:Partial<Claim>){setClaims(c=>c.map((v,j)=>j===i?{...v,...patch}:v));}
 return <form className="panel space-y-4 p-5" onSubmit={e=>{e.preventDefault();save.mutate();}}>
  <h3 className="section-title">{proposal?'Add proposal revision':'New catalogue proposal'}</h3>
  <p>Record manufacturer and variant claims for review. This does not approve fitment or add stock.</p>
  <label className="block">Manufacturer part number<input required maxLength={120} value={number} onChange={e=>setNumber(e.target.value)}/></label>
  <label className="block">Description<input required minLength={2} maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/></label>
  <label className="block">Source reference<input required maxLength={500} value={source} onChange={e=>setSource(e.target.value)}/></label>
  {claims.map((c,i)=><fieldset key={i} className="space-y-2 rounded border p-3"><legend>Variant claim {i+1}</legend>
   <label className="block">Make<input required maxLength={120} value={c.make} onChange={e=>changeClaim(i,{make:e.target.value})}/></label>
   <label className="block">Model<input required maxLength={120} value={c.model} onChange={e=>changeClaim(i,{model:e.target.value})}/></label>
   <label className="block">Variant reference (if known)<input maxLength={160} value={c.variantReference??''} onChange={e=>changeClaim(i,{variantReference:e.target.value})}/></label>
   <label className="block">Claim source<input required maxLength={500} value={c.sourceReference} onChange={e=>changeClaim(i,{sourceReference:e.target.value})}/></label>
   <Button type="button" variant="secondary" onClick={()=>setClaims(a=>a.filter((_,j)=>j!==i))}>Remove claim</Button>
  </fieldset>)}
  <Button type="button" variant="secondary" disabled={claims.length>=30} onClick={()=>setClaims(a=>[...a,blankClaim()])}>Add variant claim</Button>
  <label className="block">Reason<textarea required minLength={5} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  <div className="flex flex-wrap gap-3"><Button disabled={save.isPending}>Save proposal</Button>
   <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button></div>
  {save.isError&&<p role="alert">{save.error.message}</p>}
 </form>;
}

export function PartsCatalogue({siteId,timeZone}:{siteId:string;timeZone:string}) {
 const [page,setPage]=useState(1),[editing,setEditing]=useState<Proposal|null|undefined>(undefined);
 const data=useQuery({queryKey:['parts-catalogue',siteId,page],
  queryFn:()=>request(`${sitePath(siteId)}/parts/catalogue-proposals?page=${page}`,list),retry:false});
 return <section id="parts-catalogue" className="mt-8 space-y-4" aria-label="Catalogue proposals">
  <h2 className="section-title">Catalogue proposals</h2>
  {data.isPending?<Loading label="Loading catalogue proposals"/>:data.isError?
   data.error instanceof ApiError&&data.error.status===403?<p role="status">A current site catalogue-read grant is required to review proposals.</p>:
   <Failure error={data.error} retry={()=>void data.refetch()}/>:<>
   {data.data.canPrepare&&editing===undefined&&<Button onClick={()=>setEditing(null)}>New catalogue proposal</Button>}
   {editing!==undefined&&<ProposalForm key={editing?`${editing.proposalId}-${editing.revision}`:'new'} siteId={siteId} proposal={editing} onClose={()=>setEditing(undefined)}/>}
   {data.data.items.length===0&&<Empty title="No catalogue proposals">Unreviewed proposals will appear here.</Empty>}
   {data.data.items.length>0&&<WorkspaceRecordTable caption="Catalogue proposals" items={data.data.items}
    rowKey={p=>p.proposalId+':'+p.revision} detailLabel={p=>p.manufacturerPartNumber+' revision '+p.revision}
    searchText={p=>[p.manufacturerPartNumber,p.description,p.sourceReference,p.proposedBy].join(' ')}
    columns={[
     {label:'Part number',render:p=><strong>{p.manufacturerPartNumber}</strong>},
     {label:'Description',render:p=>p.description},
     {label:'Revision',render:p=>p.revision},
     {label:'Status',render:p=><StatusPill>{p.isLatest?'Unreviewed':'Earlier revision'}</StatusPill>},
     {label:'Proposed by',render:p=>p.proposedBy},
    ]}
    details={p=><article className="panel space-y-2 p-5">
     <h3 className="section-title">{p.manufacturerPartNumber} · Revision {p.revision}</h3>
     <p>{p.description}</p><p className="font-medium">Unreviewed proposal · Available quantity 0</p>
     <p>Source: {p.sourceReference}</p>
     {p.variantClaims.map((c,i)=><p key={i}>{c.make} {c.model} {c.variantReference??''} · {c.sourceReference}</p>)}
     <p>{p.reason}</p><p className="text-sm">{p.proposedBy} · {dateTime(p.recordedAt,timeZone)}</p>
     {data.data.canPrepare&&p.isLatest&&<Button variant="secondary" onClick={()=>setEditing(p)}>Add revision</Button>}
    </article>}
   />}
   {data.data.totalPages>1&&<div className="flex items-center gap-3">
    <Button variant="secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
    <span>Page {data.data.page} of {data.data.totalPages}</span>
    <Button variant="secondary" disabled={page>=data.data.totalPages} onClick={()=>setPage(p=>p+1)}>Next</Button>
   </div>}
  </>}
 </section>;
}
