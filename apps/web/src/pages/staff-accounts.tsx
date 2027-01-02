import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, UserRoundPlus } from "lucide-react";
import { z } from "zod";
import {
  ApiError,
  request,
  sitePath,
  staffAccountProvisioningRequestSchema,
  staffAccountProvisioningRequestsSchema,
} from "../api";
import { useStaff } from "../workspace";
import { StaffAccountAudit, StaffOffboarding, StaffSiteAccess } from "./staff-site-access";
import { Badge, Button, Empty, Failure, FormError, Loading, PageHeading, dateTime, useOnline, useToast } from "../ui";

const queuedRequestSchema=staffAccountProvisioningRequestSchema;
const inputSchema=z.object({
  email:z.email(),
  displayName:z.string().trim().min(1).max(120),
  siteAccess:z.enum(["read-only","write-enabled"]),
  requestedRole:z.literal("head-service-centre").optional(),
  reason:z.string().trim().min(1).max(500),
}).strict();
type AccountRequestInput=z.infer<typeof inputSchema>;

function ActivateAccount({id,revision,name,head}:{id:string;revision:number;name:string;head:boolean}){
  const {site}=useStaff();
  const online=useOnline();
  const client=useQueryClient();
  const toast=useToast();
  const [reason,setReason]=useState("");
  const attempt=useRef<{key:string;reason:string;revision:number}|null>(null);
  const activate=useMutation({
    mutationFn:()=>{
      if(!attempt.current||attempt.current.reason!==reason||attempt.current.revision!==revision)
        attempt.current={key:crypto.randomUUID(),reason,revision};
      return request(`${sitePath(site.id)}/staff/account-provisioning-requests/${id}/activate`,
        z.object({id:z.string().uuid(),staffUserId:z.string().uuid(),revision:z.number().int().positive()}),
        {method:"POST",commandId:attempt.current.key,body:{expectedVersion:revision,reason}});
    },
    onSuccess:async()=>{
      toast("Staff site access activated.");
      await client.invalidateQueries({queryKey:["staff-account-requests",site.id]});
      await client.invalidateQueries({queryKey:["staff-account-audit",site.id]});
      await client.invalidateQueries({queryKey:["staff-site-access",site.id]});
    },
  });
  return <details className="mt-4">
    <summary className="cursor-pointer font-semibold text-sky-800">Review and activate site access</summary>
    <form className="mt-3 space-y-3" onSubmit={event=>{event.preventDefault();activate.mutate();}}>
      <p className="text-sm text-zinc-700">Confirm the verified enrollment and requested site access for {name}. {head?"This is a requested Head appointment. Activation grants site access only. Head authority requires a separate authorised role placement.":"Work roles remain separate."}</p>
      <label htmlFor={`activate-reason-${id}`}>Approval reason</label>
      <textarea id={`activate-reason-${id}`} required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/>
      <FormError error={activate.error}/>
      <Button type="submit" disabled={!online||!site.canWrite||activate.isPending||!reason.trim()}>Activate access</Button>
    </form>
  </details>;
}

function InvitationActions({id,revision,canResend}:{id:string;revision:number;canResend:boolean}){
  const {site}=useStaff(),online=useOnline(),client=useQueryClient(),toast=useToast();
  const [action,setAction]=useState<"resend"|"cancel"|''>(''),[reason,setReason]=useState('');
  const attempt=useRef<{key:string;payload:string}|null>(null);
  const save=useMutation({mutationFn:()=>{
    const body={action,expectedVersion:revision,reason},payload=JSON.stringify(body);
    if(!attempt.current||attempt.current.payload!==payload)attempt.current={key:crypto.randomUUID(),payload};
    return request(`${sitePath(site.id)}/staff/account-provisioning-requests/${id}/invitation-action`,
      z.object({id:z.uuid(),actionId:z.uuid(),revision:z.number().int().positive()}),
      {method:"POST",commandId:attempt.current.key,body});
  },onSuccess:async()=>{attempt.current=null;setAction('');setReason('');toast("Invitation action queued.");
    await client.invalidateQueries({queryKey:["staff-account-requests",site.id]});
    await client.invalidateQueries({queryKey:["staff-account-audit",site.id]});}});
  return <details className="mt-4"><summary>Manage invitation</summary>
    <form className="mt-3 space-y-3" onSubmit={e=>{e.preventDefault();save.mutate();}}>
      <label>Action<select required value={action} onChange={e=>setAction(e.target.value as typeof action)}>
       <option value="">Choose action</option>{canResend&&<option value="resend">Resend once</option>}
       <option value="cancel">Cancel invitation</option></select></label>
      <label>Reason<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <FormError error={save.error}/><Button disabled={!online||!site.canWrite||!action||!reason.trim()||save.isPending}>Queue action</Button>
    </form></details>;
}

const statusLabels:Record<z.infer<typeof queuedRequestSchema>["state"],string>={
  queued:"Waiting for identity setup",
  provisioning:"Setting up sign-in",
  "invitation-issued":"Invitation sent",
  active:"Account active",
  suspended:"Account suspended",
  failed:"Setup needs review",
};

export function StaffAccounts(){
  const {site}=useStaff();
  const online=useOnline();
  const headRequestsOnly=!site.roleCodes.includes("vmms-operator")&&site.roleCodes.includes("system-administrator");
  const client=useQueryClient();
  const toast=useToast();
  const [page,setPage]=useState(1);
  const [email,setEmail]=useState("");
  const [displayName,setDisplayName]=useState("");
  const [siteAccess,setSiteAccess]=useState<AccountRequestInput["siteAccess"]>("read-only");
  const [reason,setReason]=useState("");
  const [error,setError]=useState<unknown>(null);
  const attempt=useRef<{key:string;payload:string}|null>(null);
  const path=`${sitePath(site.id)}/staff/account-provisioning-requests`;
  const requests=useQuery({
    queryKey:["staff-account-requests",site.id,page],
    queryFn:()=>request(`${path}?page=${page}&pageSize=25&enrollment=1`,staffAccountProvisioningRequestsSchema),
    enabled:online,
    refetchInterval:query=>query.state.data?.requests.some(r=>r.state==="provisioning"||r.state==="queued"||r.state==="invitation-issued")?15000:false,
    retry:false,
  });
  const create=useMutation({
    mutationFn:(body:AccountRequestInput)=>{
      const serialized=JSON.stringify(body);
      if(!attempt.current||attempt.current.payload!==serialized)
        attempt.current={key:crypto.randomUUID(),payload:serialized};
      return request(path,queuedRequestSchema,{method:"POST",commandId:attempt.current.key,body});
    },
    onSuccess:async()=>{
      attempt.current=null;
      setEmail("");setDisplayName("");setSiteAccess("read-only");setReason("");setError(null);
      toast("Account request saved.");
      await client.invalidateQueries({queryKey:["staff-account-requests",site.id]});
      await client.invalidateQueries({queryKey:["staff-account-audit",site.id]});
    },
    onError:(problem)=>setError(problem),
  });

  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setError(null);
    const parsed=inputSchema.safeParse({email:email.trim(),displayName,siteAccess,reason,...(headRequestsOnly?{requestedRole:"head-service-centre"}:{})});
    if(!parsed.success){setError(new Error("Add a valid email, staff name, access level, and reason."));return;}
    create.mutate(parsed.data);
  }

  if(requests.isPending&&!requests.data&&online)return <Loading label="Loading account requests"/>;
  if(requests.isError&&requests.error instanceof ApiError&&requests.error.status===403){
    return <section className="panel max-w-2xl border-l-2 border-l-zinc-500 p-6" aria-labelledby="accounts-restricted">
      <p className="text-xs font-semibold uppercase text-zinc-600">Account access</p>
      <h1 id="accounts-restricted" className="mt-2 text-xl font-semibold text-zinc-950">This section is for account managers</h1>
      <p className="mt-2 text-sm text-zinc-600">Ask the VMMS Operator if you need an account or site access. This does not change your work role.</p>
    </section>;
  }
  if(requests.isError&&!requests.data)return <Failure error={requests.error} retry={()=>void requests.refetch()}/>;

  const data=requests.data;
  const canSubmit=online&&site.canWrite&&!create.isPending;
  return <>
    <PageHeading eyebrow="Account access" title="Staff account requests">
      Request a staff sign-in and access to this site. The Head or System Administrator assigns work roles separately.
    </PageHeading>

    <div role="status" className="mb-6 border-l-2 border-l-amber-600 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
      Requests wait for shared Auth enrollment. An Operator must review verified enrollment before activating site access.
    </div>
    {!online&&<div role="status" className="mb-6 border-l-2 border-l-amber-600 bg-amber-50 px-4 py-3 text-sm text-amber-950">{data?"You are offline. This list was loaded earlier in this tab and may be out of date; it is not saved on this device.":"Connect to submit an account request. Entries stay in this open tab and are not saved offline."}</div>}
    {!site.canWrite&&<div role="status" className="mb-6 border-l-2 border-l-zinc-500 bg-zinc-100 px-4 py-3 text-sm text-zinc-700">This account has read-only access at this site.</div>}

    {site.roleCodes.includes("vmms-operator")&&<StaffSiteAccess/>}
    {site.roleCodes.includes("vmms-operator")&&<StaffOffboarding/>}
    <section className="panel mb-8" aria-labelledby="new-staff-request">
      <div className="panel-heading">
        <div>
          <h2 id="new-staff-request" className="section-title">Request an account</h2>
          <p className="mt-1 text-sm text-zinc-600">{headRequestsOnly?"Request a Head appointment. The role is assigned separately after identity verification.":"The shared Auth worker handles invitations. Work roles are assigned separately."}</p>
        </div>
      </div>
      <form onSubmit={submit} className="space-y-5 p-5 sm:p-6">
        <fieldset disabled={!canSubmit} className="grid min-w-0 gap-5 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="staff-account-name">Staff name</label>
            <input id="staff-account-name" name="displayName" autoComplete="name" maxLength={120} required value={displayName} onChange={event=>setDisplayName(event.target.value)}/>
          </div>
          <div className="min-w-0">
            <label htmlFor="staff-account-email">Email for sign-in setup</label>
            <input id="staff-account-email" name="email" type="email" autoComplete="email" maxLength={254} required value={email} onChange={event=>setEmail(event.target.value)}/>
          </div>
          <div className="min-w-0">
            <label htmlFor="staff-account-access">Site access</label>
            <select id="staff-account-access" name="siteAccess" value={siteAccess} onChange={event=>setSiteAccess(event.target.value as AccountRequestInput["siteAccess"])}>
              <option value="read-only">Read-only access</option>
              <option value="write-enabled">Access to make changes</option>
            </select>
            <p className="mt-2 text-xs leading-5 text-zinc-600">Work actions still require the right role and approval.</p>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="staff-account-reason">Reason for this request</label>
            <textarea id="staff-account-reason" name="reason" maxLength={500} required value={reason} onChange={event=>setReason(event.target.value)} placeholder="For example, new service advisor at this site"/>
          </div>
        </fieldset>
        <FormError error={error}/>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canSubmit}>
            <UserRoundPlus className="size-4" aria-hidden="true"/>
            {create.isPending?"Saving request…":"Save account request"}
          </Button>
          {data&&<p className="text-sm text-zinc-600">{data.totalCount} {data.totalCount===1?"request":"requests"} on record</p>}
        </div>
      </form>
    </section>

    {requests.isError&&<div className="mb-6"><Failure error={requests.error} retry={()=>void requests.refetch()}/></div>}
    <section aria-labelledby="staff-account-requests-title">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="staff-account-requests-title" className="section-title">Requests for this site</h2>
          <p className="mt-1 text-sm text-zinc-600">Operators and System Administrators with access to this site can view these requests.</p>
        </div>
        {data&&data.totalPages>0&&<p className="text-sm text-zinc-600">Page {data.page} of {data.totalPages}</p>}
      </div>
      {!online&&!data?<div role="status" className="panel border-l-2 border-l-amber-600 p-5 text-sm leading-6 text-zinc-700">Connect to view account requests. This list is not saved on this device.</div>:!data?.requests.length?<Empty title="No account requests yet">New requests will appear here after you save them.</Empty>:<ul className="grid gap-3" aria-label="Staff account requests">
        {data.requests.map(item=><li key={item.id} className="panel min-w-0 border-l-2 border-l-sky-700 p-4 sm:p-5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-words text-base font-semibold text-zinc-900">{item.displayName}</h3>
              <p className="mt-1 break-all text-sm text-zinc-600">{item.email}</p>
            </div>
            <Badge tone={item.state==="failed"?"danger":item.state==="queued"?"warning":item.state==="active"?"green":"neutral"}>{statusLabels[item.state]}</Badge>
          </div>
          <div className="mt-4 flex min-w-0 flex-wrap gap-x-5 gap-y-2 border-t border-zinc-100 pt-3 text-sm text-zinc-600">
            <span>{item.siteAccess==="read-only"?"Read-only site access":"Can make changes at this site"}</span>
            {item.requestedRole==="head-service-centre"&&<span>Requested Head appointment</span>}
            <span>Requested {dateTime(item.createdAt, site.timeZone)}</span>
          </div>
          {item.remoteState==="delivery_uncertain"&&<p className="mt-2 text-sm text-amber-800">Delivery needs review in shared Auth.</p>}
          {item.remoteState==="manual_review"&&<p className="mt-2 text-sm text-amber-800">Identity conflict needs review.</p>}
          {item.latestAction&&<p role="status">Invitation {item.latestAction.action}: {item.latestAction.state}</p>}
          {item.latestAction!==undefined&&item.state==="invitation-issued"&&["invitation_sent","delivery_uncertain"].includes(item.remoteState??'')&&
            !["queued","processing","failed"].includes(item.latestAction?.state??'')&&site.roleCodes.includes("vmms-operator")&&
            <InvitationActions id={item.id} revision={item.revision} canResend={item.latestAction?.action!=="resend"}/>}
          {item.state==="invitation-issued"&&item.remoteState==="enrolled"&&site.roleCodes.includes("vmms-operator")&&
            <ActivateAccount id={item.id} revision={item.revision} name={item.displayName} head={item.requestedRole==="head-service-centre"}/>}
        </li>)}
      </ul>}
      {data&&data.totalPages>1&&<nav className="mt-5 flex flex-wrap items-center justify-between gap-3" aria-label="Account request pages">
        <Button type="button" variant="secondary" disabled={page<=1} onClick={()=>setPage(value=>Math.max(1,value-1))}><ArrowLeft className="size-4" aria-hidden="true"/>Previous page</Button>
        <Button type="button" variant="secondary" disabled={page>=data.totalPages} onClick={()=>setPage(value=>Math.min(data.totalPages,value+1))}>Next page<ArrowRight className="size-4" aria-hidden="true"/></Button>
      </nav>}
    </section>
    {site.roleCodes.includes("vmms-operator")&&<StaffAccountAudit/>}
  </>;
}
