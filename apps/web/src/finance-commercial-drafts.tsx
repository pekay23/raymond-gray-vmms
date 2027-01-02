import {useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';
import {request,sitePath} from './api';

const nullable=z.string().nullable();
const contentSchema=z.object({
 momoPayId:nullable,momoMerchantNumber:nullable,momoMerchantName:nullable,bankName:nullable,
 bankAccountName:nullable,bankAccountNumber:nullable,currency:z.string(),
 taxBps:z.number().nullable(),discountBps:z.number().nullable(),
 tariffs:z.array(z.object({service:z.string(),baseMinor:nullable,perKmMinor:nullable,attendanceMinor:nullable}))
});
const draftSchema=z.object({draft:z.object({id:z.uuid(),revision:z.number(),content:contentSchema,recordedAt:z.string()}).nullable()});
const savedSchema=z.object({id:z.uuid(),revision:z.number()});
type Content=z.infer<typeof contentSchema>;
const empty=():Content=>({momoPayId:null,momoMerchantNumber:null,momoMerchantName:null,bankName:null,
 bankAccountName:null,bankAccountNumber:null,currency:'GHS',taxBps:null,discountBps:null,tariffs:[]});
const labels={momoPayId:'MTN MoMo Pay ID',momoMerchantNumber:'MTN merchant SIM number',
 momoMerchantName:'MTN merchant name',bankName:'Bank name',bankAccountName:'Bank account name',bankAccountNumber:'Bank account number'} as const;
const blankTariff=()=>({service:'',baseMinor:null,perKmMinor:null,attendanceMinor:null});
export function FinanceCommercialDrafts({siteId}:{siteId:string}) {
 const client=useQueryClient(),[open,setOpen]=useState(false),[edit,setEdit]=useState<Content|null>(null);
 const [revision,setRevision]=useState(0),[reason,setReason]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const key=['finance-commercial-draft',siteId],path=sitePath(siteId)+'/finance/commercial-draft';
 const data=useQuery({queryKey:key,queryFn:()=>request(path,draftSchema),enabled:open,retry:false,staleTime:0,gcTime:0});
 const start=()=>{setEdit(structuredClone(data.data?.draft?.content??empty()));setRevision(data.data?.draft?.revision??0);setReason('');setMessage('');};
 const update=(field:keyof typeof labels,value:string)=>setEdit(current=>current?{...current,[field]:value.trim()||null}:current);
 const updateTariff=(index:number,field:keyof ReturnType<typeof blankTariff>,value:string)=>setEdit(current=>current?{
  ...current,tariffs:current.tariffs.map((row,i)=>i===index?{...row,[field]:value.trim()||null}:row)}:current);
 async function save() {
  if(!edit||!reason.trim())return;
  setBusy(true);setMessage('');
  try {
   await request(path,savedSchema,{method:'POST',commandId:crypto.randomUUID(),body:{expectedRevision:revision,reason,content:edit}});
   setEdit(null);setMessage('Draft saved. Finance approval is required before values can be used.');
   await client.invalidateQueries({queryKey:key});
  }catch {setMessage('Could not save. Check the values and your access, then reload the latest draft if it changed.');}
  finally {setBusy(false);}
 }
 return <details className="panel mt-4 p-4" onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open){setEdit(null);setMessage('');client.removeQueries({queryKey:key});}}}>
  <summary>Payment destinations, tariffs, taxes and discounts</summary>
  {open&&(data.isPending?<p role="status">Loading Finance draft…</p>:data.isError?<p role="alert">Unable to load the Finance draft.</p>:!edit?
   <div><p>Draft revision {data.data?.draft?.revision??0}. Unconfirmed values remain inactive.</p>
    <button className="button" onClick={start}>Edit draft</button></div>:
   <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void save();}}>
    <p>Enter confirmed or proposed values here. Leave unknown fields blank. Effective financial policies and customer payment instructions require separate approval.</p>
    <fieldset className="grid gap-2"><legend>Payment destinations</legend>
     {(Object.keys(labels) as Array<keyof typeof labels>).map(field=><label key={field}>{labels[field]}
      <input autoComplete="off" value={edit[field]??''} onChange={e=>update(field,e.target.value)}/></label>)}
    </fieldset>
    <fieldset className="grid gap-2"><legend>Commercial values</legend>
     <label>Currency<input required pattern="[A-Z]{3}" maxLength={3} value={edit.currency} onChange={e=>setEdit({...edit,currency:e.target.value.toUpperCase()})}/></label>
     {(['taxBps','discountBps'] as const).map(field=><label key={field}>{field==='taxBps'?'Tax':'Discount'} in basis points (100 = 1%)
      <input type="number" min="0" max="10000" step="1" value={edit[field]??''} onChange={e=>setEdit({...edit,[field]:e.target.value===''?null:Number(e.target.value)})}/></label>)}
    </fieldset>
    <fieldset className="grid gap-2"><legend>Tariffs in currency minor units</legend>
     {edit.tariffs.map((row,i)=><div className="grid gap-2 border p-3" key={i}>
      {(['service','baseMinor','perKmMinor','attendanceMinor'] as const).map(field=><label key={field}>
       {{service:'Service name',baseMinor:'Base charge',perKmMinor:'Per kilometre',attendanceMinor:'Attendance charge'}[field]}
       <input required={field==='service'} inputMode={field==='service'?'text':'numeric'} pattern={field==='service'?undefined:'[0-9]+'}
        value={row[field]??''} onChange={e=>updateTariff(i,field,e.target.value)}/></label>)}
      <button type="button" className="button" onClick={()=>setEdit({...edit,tariffs:edit.tariffs.filter((_,n)=>n!==i)})}>Remove tariff</button>
     </div>)}
     <button type="button" className="button" onClick={()=>setEdit({...edit,tariffs:[...edit.tariffs,blankTariff()]})}>Add tariff</button>
    </fieldset>
    <label>Reason for change<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <div className="flex gap-2"><button className="button button-primary" disabled={busy||!reason.trim()}>Save draft</button>
     <button type="button" className="button" onClick={()=>{setEdit(null);setMessage('');}}>Cancel</button></div>
   </form>)}
  {message&&<p role="status">{message}</p>}
 </details>;
}
