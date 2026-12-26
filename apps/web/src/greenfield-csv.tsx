import { useState,type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { z } from 'zod';
import { request,sitePath } from './api';
import { useStaff } from './workspace';
import { PageHeading,useOnline,useToast } from './ui';

const kinds=['parties','vehicles','service-requests','vehicle-hr-profiles','service-rates','payroll-policies'] as const;
type Kind=typeof kinds[number];
const templates=z.object({templates:z.record(z.string(),z.string())});
const preview=z.object({rows:z.array(z.object({line:z.number(),externalId:z.string(),valid:z.boolean(),
 errors:z.array(z.string()),digest:z.string().nullable()}))});
const receipt=z.object({id:z.string().uuid(),state:z.string()});
const label:Record<Kind,string>={parties:'Clients and parties',vehicles:'Vehicles','service-requests':'Service enquiries',
 'vehicle-hr-profiles':'Vehicle HR profile proposals','service-rates':'Service rate proposals','payroll-policies':'Payroll policy proposals'};

export function GreenfieldCsvNav({siteId}:{siteId:string}) {
 const q=useQuery({queryKey:['greenfield-templates',siteId],queryFn:()=>request(sitePath(siteId)+'/greenfield-csv/templates',templates),retry:false});
 return q.isSuccess?<NavLink className="nav-link" to={'/sites/'+siteId+'/csv-import'}>CSV and manual entry</NavLink>:null;
}
export function GreenfieldCsv() {
 const {site}=useStaff(),base=sitePath(site.id)+'/greenfield-csv',online=useOnline(),toast=useToast();
 const q=useQuery({queryKey:['greenfield-templates',site.id],queryFn:()=>request(base+'/templates',templates),retry:false});
 const [kind,setKind]=useState<Kind>('parties'),[csv,setCsv]=useState(''),[rows,setRows]=useState<z.infer<typeof preview>['rows']>([]);
 const [done,setDone]=useState<Record<number,string>>({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 function clear(value:string){setCsv(value);setRows([]);setDone({});setError('');}
 function download() {
  const header=q.data?.templates[kind];if(!header)return;
  const url=URL.createObjectURL(new Blob([header+'\r\n'],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=kind+'.csv';a.click();URL.revokeObjectURL(url);
 }
 async function validate(e:FormEvent) {
  e.preventDefault();setBusy(true);setError('');setRows([]);setDone({});
  try {setRows((await request(base+'/preview',preview,{method:'POST',body:{kind,csv}})).rows);}
  catch(e){setError(e instanceof Error?e.message:'Validation failed.');}finally{setBusy(false);}
 }
 async function apply(line:number,digest:string) {
  setBusy(true);setError('');
  try {
   const r=await request(base+'/apply',receipt,{method:'POST',body:{kind,csv,line,digest}});
   setDone(d=>({...d,[line]:r.state+' · '+r.id}));toast('Record imported');
  }catch(e){setError(e instanceof Error?e.message:'Import failed. Retry the same row.');}finally{setBusy(false);}
 }
 async function load(file?:File) {
  if(!file)return;
  if(file.size>512000){setError('CSV exceeds 512 KB. Split it into smaller files.');return;}
  try {clear(await file.text());}catch{setError('Could not read the file.');}
 }
 return <><PageHeading eyebrow="Site administration" title="CSV and manual entry">
  Enter one record or upload a CSV. Review each validated row before importing. HR, rate and payroll rows create proposals that require separate approval.
 </PageHeading>
 {q.isPending?<p>Loading templates…</p>:q.isError?<p role="alert">CSV import requires current site import authority.</p>:<>
  <form onSubmit={validate} className="panel grid gap-4 p-5">
   <label>Record type <select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as Kind);clear('');}}>
    {kinds.map(k=><option value={k} key={k}>{label[k]}</option>)}</select></label>
   <button type="button" onClick={download}>Download CSV template</button>
   <label>Upload UTF-8 CSV <input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>void load(e.target.files?.[0])}/></label>
   <label>CSV content or manual entry <textarea rows={7} value={csv} disabled={busy} maxLength={512000}
    placeholder={q.data.templates[kind]} onChange={e=>clear(e.target.value)}/></label>
   <button disabled={busy||!online||!csv.trim()}>Validate without importing</button>
  </form>
  {error&&<p role="alert" className="mt-4 text-red-700">{error}</p>}
  <section aria-live="polite" className="mt-4 space-y-3">{rows.map(r=><article className="panel p-4" key={r.line}>
   <strong>Row {r.line} · {r.externalId||'Missing ID'}</strong>
   {r.valid&&r.digest?<><p>{done[r.line]??'Valid and ready for review'}</p>
    {!done[r.line]&&<button disabled={busy||!online} onClick={()=>void apply(r.line,r.digest!)}>Import this row</button>}</>:
    <p role="alert">{r.errors.join(' ')}</p>}
  </article>)}</section>
 </>}</>;
}
