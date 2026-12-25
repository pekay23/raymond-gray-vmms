import { useRef,useState,type FormEvent } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { z } from 'zod';
import { request,sitePath } from './api';
import { useStaff } from './workspace';
import { PageHeading,Loading,Failure,useToast,useOnline } from './ui';

const row=z.object({id:z.string().uuid(),bookingReference:z.string(),sourceId:z.string(),importedBy:z.string(),
 importedAt:z.string(),revision:z.number(),state:z.string(),requestId:z.string().nullable(),snapshot:z.unknown().optional()});
const list=z.object({items:z.array(row),actions:z.array(z.string())});
const receipt=z.object({id:z.string().uuid(),state:z.string()});
export function LegacyVehicleNav({siteId}:{siteId:string}) {
 const q=useQuery({queryKey:['legacy-vehicles',siteId,0,''],queryFn:()=>request(sitePath(siteId)+'/legacy-vehicle-bookings',list),retry:false});
 return q.isSuccess?<NavLink className="nav-link" to={'/sites/'+siteId+'/legacy-vehicles'}>Historical vehicle bookings</NavLink>:null;
}
export function LegacyVehicleArchive() {
 const {site}=useStaff(),base=sitePath(site.id)+'/legacy-vehicle-bookings',cache=useQueryClient(),toast=useToast(),online=useOnline();
 const [offset,setOffset]=useState(0),[reference,setReference]=useState(''),[selected,setSelected]=useState('');
 const [records,setRecords]=useState<unknown[]>([]),[position,setPosition]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const attempts=useRef(new Map<string,string>());
 const q=useQuery({queryKey:['legacy-vehicles',site.id,offset,reference],queryFn:()=>request(base+'?'+new URLSearchParams({offset:String(offset),reference}),list),retry:false});
 const detail=useQuery({queryKey:['legacy-vehicle-detail',site.id,selected],queryFn:()=>request(base+'/'+selected,list),enabled:!!selected,retry:false});
 async function submit(path:string,body:unknown,identity:string) {
  if(!online||busy)return false;
  const fingerprint=identity+JSON.stringify(body);
  const key=attempts.current.get(fingerprint)??crypto.randomUUID();attempts.current.set(fingerprint,key);
  setBusy(true);setError('');
  try {
   await request(path,receipt,{method:'POST',commandId:key,body});
   attempts.current.delete(fingerprint);
   await cache.invalidateQueries({queryKey:['legacy-vehicles',site.id]});
   await cache.invalidateQueries({queryKey:['legacy-vehicle-detail',site.id]});
   toast('Historical record saved');return true;
  } catch(e) {setError(e instanceof Error?e.message:'Request failed. Retry with the same record.');return false;}
  finally {setBusy(false);}
 }
 async function loadFile(file?:File) {
  setRecords([]);setPosition(0);setError('');
  if(!file)return;
  if(file.size>20_000_000){setError('File exceeds the 20 MB review limit. Split the export securely.');return;}
  try {const parsed=(await file.text()).split(/\r?\n/).filter(l=>l.trim()).map(l=>JSON.parse(l) as unknown);
   if(!parsed.length)throw new Error('Empty export');setRecords(parsed);
  }catch{setError('Invalid JSON Lines export.');}
 }
 const current=detail.data?.items[0];
 async function review(e:FormEvent<HTMLFormElement>) {
  e.preventDefault();if(!current)return;
  const d=new FormData(e.currentTarget),requestId=String(d.get('requestId')??'').trim()||null;
  await submit(base+'/'+current.id+'/review',{expectedRevision:current.revision,requestId,reason:String(d.get('reason')??'')},'review:'+current.id);
 }
 return <><PageHeading eyebrow="Restricted vehicle records" title="Historical vehicle bookings">
  Review preserved platform records and link them to existing service requests after independent verification. Historical payment and completion labels remain unverified.
 </PageHeading>
 {error&&<p role="alert" className="text-red-700">{error}</p>}
 {q.isPending?<Loading label="Loading historical records"/>:q.isError?<Failure error={q.error} retry={()=>void q.refetch()}/>:<>
  <form onSubmit={e=>{e.preventDefault();setOffset(0);setReference(String(new FormData(e.currentTarget).get('reference')??'').trim());}}>
   <label>Booking reference <input name="reference" defaultValue={reference} maxLength={160}/></label> <button>Search</button>
  </form>
  <section className="panel mt-4 p-5">
   {q.data.items.map(r=><button key={r.id} className="block py-2 text-left underline" onClick={()=>setSelected(r.id)}>
    {r.bookingReference} · {r.state}</button>)}
   <div className="flex gap-4"><button disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</button>
    <button disabled={q.data.items.length<100} onClick={()=>setOffset(offset+100)}>Next</button></div>
  </section>
  {selected&&(detail.isPending?<Loading label="Loading record"/>:detail.isError?<Failure error={detail.error} retry={()=>void detail.refetch()}/>:current&&
   <section className="panel mt-4 p-5"><h2>{current.bookingReference}</h2>
    <pre className="overflow-auto whitespace-pre-wrap text-sm">{JSON.stringify(current.snapshot,null,2)}</pre>
    {q.data.actions.includes('legacy.vehicle.review')&&<form onSubmit={review} className="grid gap-3">
     <label>Existing service request UUID, leave blank to mark unmatched <input name="requestId"/></label>
     <label>Evidence and reason <textarea name="reason" required maxLength={500}/></label>
     <button disabled={!online||busy}>Record independent review</button>
    </form>}
   </section>)}
  {q.data.actions.includes('legacy.vehicle.import')&&<section className="panel mt-4 p-5">
   <h2>Import reviewed export</h2><p>Choose a confidential JSON Lines export. Each record requires an explicit import.</p>
   <input type="file" accept=".jsonl,.ndjson,application/x-ndjson" onChange={e=>void loadFile(e.target.files?.[0])}/>
   {position<records.length&&<><p>Record {position+1} of {records.length}</p>
    <pre className="overflow-auto whitespace-pre-wrap text-sm">{JSON.stringify(records[position],null,2)}</pre>
    <button disabled={!online||busy} onClick={async()=>{if(await submit(base,records[position],'import:'+position))setPosition(p=>p+1);}}>Archive this record</button>
    <button disabled={busy} onClick={()=>setPosition(p=>p+1)}>Skip for review</button></>}
  </section>}
 </>}
 </>;
}
