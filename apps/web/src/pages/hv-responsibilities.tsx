import {useRef,useState,type FormEvent} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {request,sitePath} from '../api';
import {useStaff} from '../workspace';
import {Button,Empty,Failure,FormError,Loading,PageHeading,useOnline,useToast} from '../ui';

const responsibility=z.enum(['assessor','permit-issuer','independent-reviewer','supervisor']);
type Responsibility=z.infer<typeof responsibility>;
const labels:Record<Responsibility,string>={assessor:'Competence assessor','permit-issuer':'Permit issuer',
 'independent-reviewer':'Independent reviewer',supervisor:'HV supervisor'};
const item=z.object({assignmentId:z.string().uuid(),staffId:z.string().uuid(),staffName:z.string(),
 responsibility,version:z.number().int().positive(),state:z.enum(['nominated','withdrawn']),
 scopeReference:z.string(),reason:z.string(),assignedBy:z.string(),recordedAt:z.string()});
type Item=z.infer<typeof item>;
const list=z.object({assignments:z.array(item),candidates:z.array(z.object({id:z.string().uuid(),name:z.string(),
 versions:z.record(z.string(),z.number().int().positive())})),policies:z.array(z.object({id:z.string().uuid(),taskClass:z.string(),title:z.string()})),page:z.number(),staffPage:z.number(),hasMore:z.boolean(),hasMoreStaff:z.boolean()});

export function HvResponsibilities(){
 const {site}=useStaff(),online=useOnline(),client=useQueryClient(),toast=useToast();
 const [page,setPage]=useState(1),[staffPage,setStaffPage]=useState(1),[search,setSearch]=useState('');
 const [staffId,setStaffId]=useState(''),[role,setRole]=useState<Responsibility>('assessor');
 const [editing,setEditing]=useState<Item|null>(null),[state,setState]=useState<'nominated'|'withdrawn'>('nominated');
 const [scope,setScope]=useState(''),[reason,setReason]=useState('');
 const attempt=useRef<{payload:string;key:string}|null>(null);
 const path=sitePath(site.id)+'/hv-responsibilities';
 const query=useQuery({queryKey:['hv-responsibilities',site.id,page,staffPage,search],
  queryFn:()=>request(path+'?'+new URLSearchParams({page:String(page),staffPage:String(staffPage),search}),list),
  enabled:online,retry:false});
 const save=useMutation({mutationFn:(body:{staffId:string;responsibility:Responsibility;expectedVersion:number;
  state:'nominated'|'withdrawn';scopeReference:string;reason:string})=>{
   const payload=JSON.stringify(body);
   if(!attempt.current||attempt.current.payload!==payload)attempt.current={payload,key:crypto.randomUUID()};
   return request(path,item,{method:'POST',commandId:attempt.current.key,body});
  },onSuccess:async()=>{
   attempt.current=null;setEditing(null);setStaffId('');setScope('');setReason('');setState('nominated');
   toast('HV responsibility updated.');
   await client.invalidateQueries({queryKey:['hv-responsibilities',site.id]});
  }});
 function edit(row:Item,withdraw=false){
  setEditing(row);setStaffId(row.staffId);setRole(row.responsibility);setScope(row.scopeReference);
  setState(withdraw?'withdrawn':row.state);setReason('');save.reset();
 }
 function cancel(){setEditing(null);setStaffId('');setScope('');setReason('');setState('nominated');save.reset();}
 function submit(e:FormEvent){
  e.preventDefault();
  const version=editing?.version??query.data?.candidates.find(c=>c.id===staffId)?.versions[role]??0;
  save.mutate({staffId,responsibility:role,expectedVersion:version,state,scopeReference:scope.trim(),reason:reason.trim()});
 }
 return <>
  <PageHeading eyebrow="Safety administration" title="HV responsibilities">
   Assign staff to review and permit responsibilities for this site.
  </PageHeading>
  <p className="mb-5 border-l-2 border-amber-600 pl-3 text-sm text-zinc-700">
   Nominations route responsibilities only. They do not certify competence, grant HV authority or authorise work.
  </p>
  {!online&&<p role="status">Connect to manage responsibilities.</p>}
  {online&&query.isPending&&<Loading label="Loading HV responsibilities"/>}
  {query.isError&&<Failure error={query.error} retry={()=>void query.refetch()}/>}
  {query.data&&<>
   <section className="panel mb-5 p-5">
    <h2 className="section-title">{editing?'Edit nomination':'Nominate staff'}</h2>
    <form className="mt-4 grid gap-4" onSubmit={submit}>
     {editing?<p><strong>{editing.staffName}</strong> · {labels[editing.responsibility]}</p>:<>
      <label>Search staff<input value={search} maxLength={120} onChange={e=>{setSearch(e.target.value);setStaffPage(1);setStaffId('');}}/></label>
      <label>Staff member<select required value={staffId} onChange={e=>setStaffId(e.target.value)}>
       <option value="">Select staff</option>{query.data.candidates.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <div className="flex gap-3"><Button type="button" variant="secondary" disabled={staffPage===1} onClick={()=>{setStaffPage(p=>p-1);setStaffId('');}}>Previous staff</Button>
       <Button type="button" variant="secondary" disabled={!query.data.hasMoreStaff} onClick={()=>{setStaffPage(p=>p+1);setStaffId('');}}>Next staff</Button></div>
      <label>Responsibility<select value={role} onChange={e=>{setRole(responsibility.parse(e.target.value));setScope('');}}>
       {responsibility.options.map(r=><option key={r} value={r}>{labels[r]}</option>)}
      </select></label>
      {!!query.data.candidates.find(c=>c.id===staffId)?.versions[role]&&
       <p className="text-sm">A previous nomination exists. Review its current details in the list before updating.</p>}
     </>}
     {editing&&<label>Nomination status<select value={state} onChange={e=>setState(z.enum(['nominated','withdrawn']).parse(e.target.value))}>
      <option value="nominated">Nominated</option><option value="withdrawn">Withdrawn</option>
     </select></label>}
     {role==='assessor'?<label>Scope reference<textarea required maxLength={500} value={scope} onChange={e=>setScope(e.target.value)}
      placeholder="Controlled competence assessment scope"/></label>:<label>Approved HV technical policy
       <select required value={scope} onChange={e=>setScope(e.target.value)}>
        <option value="">Select policy</option>
        {scope&&!query.data.policies.some(p=>p.id===scope)&&<option value={scope}>Previous scope · {scope.slice(0,8)}</option>}
        {query.data.policies.map(p=><option key={p.id} value={p.id}>{p.taskClass} · {p.title}</option>)}
       </select>
       <span className="text-sm">Permit nominations must match the technical policy used for the job.</span>
      </label>}
     <label>Reason<textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
     <FormError error={save.error}/>
     <div className="flex flex-wrap gap-3">
      <Button type="submit" disabled={!online||!site.canWrite||save.isPending||!staffId||!scope.trim()||!reason.trim()}>Save nomination</Button>
      {editing&&<Button type="button" variant="secondary" onClick={cancel}>Cancel</Button>}
     </div>
    </form>
   </section>
   <section className="panel p-5">
    <h2 className="section-title">Current nominations</h2>
    {query.data.assignments.length?<ul className="mt-3 divide-y divide-zinc-200">
     {query.data.assignments.map(row=><li key={row.assignmentId} className="py-4">
      <strong>{row.staffName}</strong> · {labels[row.responsibility]} · {row.state}
      <p className="text-sm">Scope · {query.data.policies.find(p=>p.id===row.scopeReference)?.title??row.scopeReference}</p>
      <p className="text-sm">Reason · {row.reason}</p>
      <p className="text-sm text-zinc-600">Recorded by {row.assignedBy} · {new Date(row.recordedAt).toLocaleString(undefined,{timeZone:site.timeZone})}</p>
      <Button className="mt-2" type="button" variant="secondary" disabled={!site.canWrite} onClick={()=>edit(row)}>
       {row.state==='nominated'?'Review or withdraw':'Review nomination'}
      </Button>
     </li>)}
    </ul>:<Empty title="No nominations">Nominate a staff member to begin.</Empty>}
    <nav aria-label="Nomination pages" className="mt-3 flex gap-3">
     <Button type="button" variant="secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
     <Button type="button" variant="secondary" disabled={!query.data.hasMore} onClick={()=>setPage(p=>p+1)}>Next</Button>
    </nav>
   </section>
  </>}
 </>;
}
