import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, request, sitePath } from "../api";
import { useStaff } from "../workspace";
import { Button, Empty, Failure, FormError, Loading, useOnline, useToast } from "../ui";

const itemSchema=z.object({
  id:z.string().uuid(),displayName:z.string(),active:z.boolean(),canWrite:z.boolean(),
  revision:z.number().int().positive(),protected:z.boolean(),
});
const listSchema=z.object({items:z.array(itemSchema),page:z.number().int().positive(),hasMore:z.boolean()});
type Item=z.infer<typeof itemSchema>;
type Change={target:Item;active:boolean;canWrite:boolean;reason:string};

export function StaffSiteAccess() {
  const {site,session}=useStaff();
  const online=useOnline(),client=useQueryClient(),toast=useToast();
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<Item|null>(null);
  const [active,setActive]=useState(true);
  const [canWrite,setCanWrite]=useState(false);
  const [reason,setReason]=useState("");
  const [error,setError]=useState<unknown>(null);
  const attempt=useRef<{body:string;key:string}|null>(null);
  const path=`${sitePath(site.id)}/staff/site-access`;
  const list=useQuery({queryKey:["staff-site-access",site.id,page],
    queryFn:()=>request(`${path}?page=${page}`,listSchema),enabled:online,retry:false});
  const change=useMutation({
    mutationFn:({target,...values}:Change)=>{
      const body={expectedVersion:target.revision,...values};
      const fingerprint=JSON.stringify({id:target.id,...body});
      if(!attempt.current||attempt.current.body!==fingerprint)
        attempt.current={body:fingerprint,key:crypto.randomUUID()};
      return request(`${path}/${encodeURIComponent(target.id)}`,itemSchema,
        {method:"POST",commandId:attempt.current.key,body});
    },
    onSuccess:async()=>{
      attempt.current=null;setSelected(null);setReason("");setError(null);
      toast("Site access updated. Existing sign-in sessions were revoked.");
      await client.invalidateQueries({queryKey:["staff-site-access",site.id]});
      await client.invalidateQueries({queryKey:["staff-account-audit",site.id]});
    },
    onError:async err=>{
      setError(err);
      if(err instanceof ApiError&&err.status===409){
        attempt.current=null;setSelected(null);
        await client.invalidateQueries({queryKey:["staff-site-access",site.id]});
      }
    },
  });
  function select(item:Item){
    setSelected(item);setActive(item.active);setCanWrite(item.canWrite);setReason("");setError(null);
  }
  function submit(event:FormEvent){
    event.preventDefault();
    if(!selected||!reason.trim())return;
    change.mutate({target:selected,active,canWrite,reason:reason.trim()});
  }
  return <section className="panel mb-8 p-5 sm:p-6" aria-labelledby="site-access-heading">
    <h2 id="site-access-heading" className="section-title">Staff site access</h2>
    <p className="mt-2 text-sm text-zinc-600">Change access for an existing staff account at this site. Changes revoke its current VMMS sessions. Work roles and signed authority remain separate.</p>
    {!online&&<p role="status">Connect to review or change access.</p>}
    {online&&list.isPending&&<Loading label="Loading site access"/>}
    {list.isError&&<Failure error={list.error} retry={()=>void list.refetch()}/>}
    {list.data&&(list.data.items.length?<ul className="mt-4 grid gap-2">
      {list.data.items.map(item=><li key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 py-3">
        <div><strong>{item.displayName}</strong><p className="text-sm text-zinc-600">{!item.active?"Suspended":item.canWrite?"Can make changes":"Read-only"}{item.protected?" · Controlled access":""}</p></div>
        <Button type="button" variant="secondary" disabled={!online||!site.canWrite||item.protected||item.id===session.user.id||change.isPending}
          onClick={()=>select(item)}>Review access</Button>
      </li>)}
    </ul>:<Empty title="No staff access at this site">Request an account first.</Empty>)}
    {list.data&&<nav aria-label="Site access pages" className="flex gap-3">
      <Button type="button" variant="secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
      <Button type="button" variant="secondary" disabled={!list.data.hasMore} onClick={()=>setPage(p=>p+1)}>Next</Button>
    </nav>}
    {selected&&<form onSubmit={submit} className="mt-5 space-y-3">
      <h3 className="font-semibold">Review access for {selected.displayName}</h3>
      <label htmlFor="site-access-state">Account access</label>
      <select id="site-access-state" value={active?"active":"suspended"} onChange={e=>setActive(e.target.value==="active")}>
        <option value="active">Active</option><option value="suspended">Suspended</option>
      </select>
      <label htmlFor="site-access-write">Access level</label>
      <select id="site-access-write" disabled={!active} value={canWrite?"write":"read"} onChange={e=>setCanWrite(e.target.value==="write")}>
        <option value="read">Read-only</option><option value="write">Can make changes</option>
      </select>
      <label htmlFor="site-access-reason">Reason</label>
      <textarea id="site-access-reason" required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/>
      <FormError error={error}/>
      <div className="flex gap-3">
        <Button type="submit" disabled={!online||change.isPending||!reason.trim()||(active===selected.active&&canWrite===selected.canWrite)}>Save access</Button>
        <Button type="button" variant="secondary" onClick={()=>setSelected(null)}>Cancel</Button>
      </div>
    </form>}
  </section>;
}

const auditSchema=z.object({
  items:z.array(z.object({
    id:z.string().uuid(),eventType:z.enum(["staff-account.provisioning-requested","staff-account.site-access-changed","staff-account.activated","staff-account.invitation-action-requested"]),
    createdAt:z.string(),actorName:z.string(),version:z.number().int().positive(),
  })),page:z.number().int().positive(),hasMore:z.boolean(),
});

export function StaffAccountAudit(){
  const {site}=useStaff(),online=useOnline();
  const [page,setPage]=useState(1);
  const audit=useQuery({queryKey:["staff-account-audit",site.id,page],
    queryFn:()=>request(`${sitePath(site.id)}/staff/account-audit?page=${page}`,auditSchema),enabled:online,retry:false});
  return <section className="panel mb-8 p-5 sm:p-6" aria-labelledby="account-audit-heading">
    <h2 id="account-audit-heading" className="section-title">Account activity</h2>
    <p className="mt-2 text-sm text-zinc-600">Account requests and site access changes for this site.</p>
    {!online&&<p role="status">Connect to review account activity.</p>}
    {online&&audit.isPending&&<Loading label="Loading account activity"/>}
    {audit.isError&&<Failure error={audit.error} retry={()=>void audit.refetch()}/>}
    {audit.data&&(audit.data.items.length?<ul className="mt-4">
      {audit.data.items.map(item=><li key={item.id} className="border-t border-zinc-200 py-3 text-sm">
        <strong>{item.eventType==="staff-account.provisioning-requested"?"Account requested":item.eventType==="staff-account.activated"?"Account activated":item.eventType==="staff-account.invitation-action-requested"?"Invitation action requested":"Site access changed"}</strong>
        <p className="text-zinc-600">{item.actorName} · {new Date(item.createdAt).toLocaleString(undefined,{timeZone:site.timeZone})}</p>
      </li>)}
    </ul>:<Empty title="No account activity">Account changes will appear here.</Empty>)}
    {audit.data&&<nav aria-label="Account activity pages" className="flex gap-3">
      <Button type="button" variant="secondary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
      <Button type="button" variant="secondary" disabled={!audit.data.hasMore} onClick={()=>setPage(p=>p+1)}>Next</Button>
    </nav>}
  </section>;
}
