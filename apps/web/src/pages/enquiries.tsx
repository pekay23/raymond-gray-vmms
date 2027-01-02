import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, request, sitePath } from '../api';
import { Button, Failure, FormError, Loading, dateTime, useOnline } from '../ui';
import { siteDateTimeInputToInstant, instantToSiteDateTimeInput } from '../formatting';
import { useStaff } from '../workspace';
import { requestKindLabels, relationshipLabels } from './request-kinds';

const channels = {
  phone: 'Phone', email: 'Email', 'walk-in': 'Walk-in', referral: 'Referral',
  whatsapp: 'WhatsApp', web: 'Website', other: 'Other',
};
const states = {open:'Open', linked:'Linked to requests', closed:'Closed'};
const actions = {
  create: 'Save enquiry', contacts: 'Add correspondence', promote: 'Create draft request',
  link: 'Link existing request', claim: 'Take responsibility', assign: 'Reassign follow-up',
  close: 'Close enquiry', reopen: 'Reopen enquiry',
};
type Action = keyof typeof actions;
const id = z.string().uuid();
const contact = z.object({channel:z.string(), contactIdentifier:z.string(), message:z.string()});
const row = contact.extend({
  id, version:z.number(), status:z.enum(['open','linked','closed']),
  assignedTo:id.nullable(), assignedToName:z.string().nullable(), lastContactAt:z.string(),
  nextAction:z.string().nullable(), callbackDueAt:z.string().nullable(),
  requestId:id.nullable(), reference:z.string().nullable(), closeReason:z.string().nullable(),
});
const pagination = z.object({page:z.number(), pageSize:z.number(), total:z.number()});
const queue = pagination.extend({items:z.array(row)});
const detail = row.extend({...pagination.shape, events:z.array(contact.extend({
  recordedAt:z.string(), actorName:z.string().nullable(),
}))});
const receipt = row.pick({id:true, version:true, requestId:true, reference:true});
type Row = z.infer<typeof row>;
type Editor = {action:'create'} | {action:Exclude<Action,'create'>; source:Row};
const assignments = pagination.extend({items:z.array(z.object({id, displayName:z.string()}))});
const requests = z.object({totalPages:z.number(),items:z.array(z.object({
  id, reference:z.string(), concern:z.string(), reportedVehicle:z.string().nullable(),
}))});
function channelName(key:string) {
  return Object.entries(channels).find(([value])=>key===value)?.[1] ?? key;
}
function options(labels:Record<string,string>) {
  return Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>);
}

function Pager({page,pages,change}:{page:number; pages:number; change:(value:number)=>void}) {
  if (pages<=1 && page===1) return null;
  return <div className="flex flex-wrap items-center gap-3">
    <Button type="button" variant="secondary" disabled={page===1} onClick={()=>change(page-1)}>Previous page</Button>
    <span>Page {page} of {Math.max(pages,1)}</span>
    <Button type="button" variant="secondary" disabled={page>=pages} onClick={()=>change(page+1)}>Next page</Button>
  </div>;
}

function Summary({item}:{item:Row}) {
  const {site}=useStaff();
  const due=item.callbackDueAt;
  return <div className="space-y-1 text-sm">
    <p>{channelName(item.channel)} · {item.contactIdentifier} · {states[item.status]}</p>
    <p className="whitespace-pre-wrap">{item.message}</p>
    <p>Last contact {dateTime(item.lastContactAt,site.timeZone)} · {item.assignedToName ?? 'No named owner'}</p>
    {item.status==='closed' ? <p>Reason for closure · {item.closeReason}</p> : <>
      <p>{item.nextAction || 'No follow-up recorded'}{due && <> · <strong>{Date.parse(due)<Date.now()?'Overdue':'Due'} {dateTime(due,site.timeZone)}</strong></>}</p>
      {item.reference && <p>Request reference <strong>{item.reference}</strong></p>}
    </>}
  </div>;
}

export function Enquiries({onRequest}:{onRequest:(id:string)=>void}) {
  const {site,session}=useStaff();
  const [visible,setVisible]=useState(false);
  const [reportOpen,setReportOpen]=useState(false);
  const reporting=site.roleCodes.includes('head-service-centre') && reportOpen;
  const [status,setStatus]=useState<Row['status']>('open');
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<string>();
  const [historyPage,setHistoryPage]=useState(1);
  const [editor,setEditor]=useState<Editor>();
  const [notice,setNotice]=useState('');
  const cache=useQueryClient();
  const online=useOnline();
  const base=sitePath(site.id)+'/enquiries';
  const list=useQuery({
    queryKey:['enquiries',site.id,'list',status,page], enabled:visible&&!selected&&!editor&&!reporting,
    queryFn:()=>request(`${base}?status=${status}&page=${page}&pageSize=10`,queue),
  });
  const record=useQuery({
    queryKey:['enquiries',site.id,'detail',selected,historyPage], enabled:visible&&!!selected&&!editor,
    queryFn:()=>request(`${base}/${selected}?page=${historyPage}&pageSize=10`,detail),
  });
  function choose(id?:string) {
    setNotice('');
    setSelected(id);
    setHistoryPage(1);
  }
  function saved(result:z.infer<typeof receipt>) {
    choose(result.id);
    setEditor(undefined);
    setNotice(result.reference ? `Saved against ${result.reference}. No job or dispatch was authorised.` :
      editor?.action==='create' ? 'Enquiry recorded. Availability is pending review.' : 'Enquiry updated.');
    void cache.invalidateQueries({queryKey:['enquiries',site.id]});
    void cache.invalidateQueries({queryKey:['service-requests',site.id]});
    void cache.invalidateQueries({queryKey:['request-detail',site.id]});
  }
  function edit(source:Row,action:Exclude<Action,'create'>) {
    return <Button type="button" variant="secondary" onClick={()=>{setNotice('');setEditor({source,action});}}>{actions[action]}</Button>;
  }
  function view(item:z.infer<typeof detail>) {
    return <div className="space-y-4">
      <Summary item={item}/>
      <div className="flex flex-wrap gap-2">
        {item.requestId && <Button onClick={()=>{setVisible(false);onRequest(item.requestId!);}}>View linked request</Button>}
        {site.canWrite && (item.status==='closed' ? edit(item,'reopen') : <>
          {edit(item,'contacts')}
          {item.status==='open' && <>{edit(item,'link')}{edit(item,'promote')}{edit(item,'close')}</>}
          {item.assignedTo!==session.user.id && edit(item,'claim')}{edit(item,'assign')}
        </>)}
      </div>
      <h3 className="font-semibold">Correspondence history</h3>
      <ol className="divide-y divide-zinc-200">{item.events.map((entry,i)=>
        <li className="py-2" key={i}>
          <p className="text-sm">{dateTime(entry.recordedAt,site.timeZone)} · {entry.actorName || 'Name unavailable'} · {channelName(entry.channel)} · {entry.contactIdentifier}</p>
          <p className="whitespace-pre-wrap">{entry.message}</p>
        </li>)}</ol>
      <Pager page={item.page} pages={Math.ceil(item.total/item.pageSize)} change={setHistoryPage}/>
    </div>;
  }

  return <section className="panel mt-5 space-y-4 p-5 [overflow-wrap:anywhere]" aria-label="Customer enquiries">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold">Customer enquiries</h2>
        <p className="text-sm">Record first contact even when the service is unknown.</p></div>
      {!editor && <div className="flex flex-wrap gap-2">
        {!selected && site.roleCodes.includes('head-service-centre') &&
          <Button variant="secondary" onClick={()=>{setVisible(true);setReportOpen(!reporting);}}>{reporting?'Show enquiry queue':'Enquiry report'}</Button>}
        {site.canWrite && !selected && <Button onClick={()=>{setVisible(true);setReportOpen(false);setEditor({action:'create'});}}>New enquiry</Button>}
        {visible && selected && <Button variant="secondary" onClick={()=>choose()}>Back to enquiries</Button>}
        <Button variant="secondary" aria-expanded={visible} onClick={()=>{setVisible(!visible);setReportOpen(false);}}>{visible?'Hide enquiries':'Show enquiries'}</Button>
      </div>}
    </div>
    {visible && <>
      {!online && <p role="status">Offline. Reconnect to save. Keep this page open to retain your entries.</p>}
      {notice && <p role="status">{notice}</p>}
      {editor ? <EnquiryForm editor={editor} saved={saved} cancel={()=>setEditor(undefined)}/> :
        reporting ? <EnquiryReport/> : selected ? record.isPending ? <Loading label="Loading enquiry"/> : record.isError ?
          <Failure error={record.error} retry={()=>void record.refetch()}/> : view(record.data) :
        <>
          <label>Show enquiries by status<select value={status} onChange={event=>{setPage(1);setStatus(row.shape.status.parse(event.target.value));}}>{options(states)}</select></label>
          {list.isPending ? <Loading label="Loading enquiries"/> : list.isError ? <Failure error={list.error} retry={()=>void list.refetch()}/> :
            <>
              {!list.data.items.length && <p>No enquiries on this page. Check another status or record a first contact.</p>}
              <ul className="divide-y divide-zinc-200">{list.data.items.map(item=>
                <li className="space-y-2 py-3" key={item.id}>
                  <Summary item={item}/>
                  <Button variant="secondary" onClick={()=>choose(item.id)}>Review enquiry from {item.contactIdentifier}</Button>
                </li>)}</ul>
              <Pager page={page} pages={Math.ceil(list.data.total/list.data.pageSize)} change={setPage}/>
            </>}
        </>}
    </>}
  </section>;
}

function SelectRequest() {
  const {site}=useStaff();
  const [page,setPage]=useState(1);
  const list=useQuery({
    queryKey:['service-requests',site.id,'enquiry-link',page],
    queryFn:()=>request(`${sitePath(site.id)}/service-requests?filter=all&page=${page}`,requests),
  });
  if (list.isPending) return <Loading label="Loading open service requests"/>;
  if (list.isError) return <Failure error={list.error} retry={()=>void list.refetch()}/>;
  return <fieldset key={page} className="min-w-0 space-y-3">
    <legend>Open service requests</legend>
    {list.data.items.length===0 && <p>No open requests found. Check the enquiry before creating a draft.</p>}
    {list.data.items.map(item=><label key={item.id}>
      <input type="radio" name="requestId" value={item.id} required/> {item.reference} · {item.reportedVehicle || 'Vehicle unknown'} · {item.concern}
    </label>)}
    <Pager page={page} pages={list.data.totalPages} change={setPage}/>
    <label><input type="checkbox" required/> I verified the customer and matched this enquiry to the selected service.</label>
  </fieldset>;
}

function Assignee({current}:{current:string|null}) {
  const [page,setPage]=useState(1);
  const {site}=useStaff();
  const staff=useQuery({
    queryKey:['enquiries',site.id,'assignees',page],
    queryFn:()=>request(sitePath(site.id)+'/enquiries/assignees?page='+page,assignments),
  });
  if (staff.isPending) return <Loading label="Loading staff for follow-up"/>;
  if (staff.isError) return <Failure error={staff.error} retry={()=>void staff.refetch()}/>;
  return <><label>New follow-up owner<select key={page} name="assigneeId" required defaultValue="">
    <option value="">Select a staff member</option>
    {staff.data.items.map(person=><option key={person.id} value={person.id} disabled={person.id===current}>{person.displayName}</option>)}
  </select></label><Pager page={page} pages={Math.ceil(staff.data.total/staff.data.pageSize)} change={setPage}/></>;
}

function ContactFields({source}:{source?:Row|undefined}) {
  const {site}=useStaff();
  const [channel,setChannel]=useState(source?.channel || 'phone');
  const [due,setDue]=useState(source?.callbackDueAt ? instantToSiteDateTimeInput(source.callbackDueAt,site.timeZone) : '');
  return <>
    <p>Use reported details only. Never record passwords, sign-in codes or card numbers.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Enquiry channel<select name="channel" value={channel} onChange={e=>setChannel(e.target.value)}>{options(channels)}</select></label>
      <label>{channel==='email'?'Sender email':'Contact name, phone or identifier'}
        <input key={channel} name="contactIdentifier" type={channel==='email'?'email':'text'} required maxLength={320}
          defaultValue={source?.channel===channel ? source.contactIdentifier : ''}/>
      </label>
    </div>
    {channel==='email' && <p>Include the subject and thread reference with the message. Keep attachments in the approved mailbox pending secure evidence intake.</p>}
    <label>Customer message or call notes<textarea required name="message" rows={4} maxLength={4000}/></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Missing details or next step<input name="nextAction" required={!!due} defaultValue={source?.nextAction ?? ''} maxLength={1000}/></label>
      <label>Follow-up due ({site.timeZone})<input type="datetime-local" name="callbackDueAt" value={due} onChange={event=>setDue(event.target.value)}/></label>
    </div>
  </>;
}

function DraftFields({source}:{source:Row}) {
  return <>
    <p>Use only reported information. After review, register a work order before quoting. A draft authorises no work, payment, booking or dispatch.</p>
    <label>Requested service<select name="requestKind" required defaultValue=""><option value="">Select the confirmed service</option>{options(requestKindLabels)}</select></label>
    <p>If the service is missing, leave the enquiry open and assign a follow-up.</p>
    <label>Service concern<textarea name="concern" rows={3} required maxLength={4000}/></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Reported caller name<input name="reportedContactName" maxLength={160}/></label>
      <label>Reported phone<input type="tel" name="reportedContactPhone" maxLength={80}
        defaultValue={source.channel==='phone' && source.contactIdentifier.length<=80 && /^[+\d ()-]+$/.test(source.contactIdentifier)?source.contactIdentifier:''}/></label>
      <label>Reported role<select name="reportedContactRelationship" defaultValue="unknown">{options(relationshipLabels)}</select></label>
      <label>Reported paying client<input name="reportedClient" maxLength={500}/></label>
      <label>Reported vehicle<input name="reportedVehicle" maxLength={500}/></label>
      <label>Preferred visit time<input name="preferredDropoffWindow" maxLength={240}/></label>
    </div>
    <label><input required type="checkbox"/> I checked for an existing request for this service.</label>
    <label>If the same contact has an open request for this service, explain why this is a separate request. Otherwise leave blank.
      <textarea name="distinctReason" maxLength={500}/>
    </label>
  </>;
}

function EnquiryForm({editor,saved,cancel}:{editor:Editor; saved:(result:z.infer<typeof receipt>)=>void; cancel:()=>void}) {
  const {site}=useStaff();
  const online=useOnline();
  const source=editor.action==='create' ? undefined : editor.source;
  const base=sitePath(site.id)+'/enquiries';
  const path=editor.action==='create' ? base : `${base}/${editor.source.id}/${editor.action}`;
  const cache=useQueryClient();
  const [validation,setValidation]=useState<Error>();
  const attempt=useRef<{commandId:string;body:Record<string,unknown>}|undefined>(undefined);
  const save=useMutation({
    networkMode:'always',
    mutationFn:(input:{commandId:string;body:Record<string,unknown>})=>request(path,receipt,{method:'POST',...input}),
    onSuccess:saved,
  });
  const uncertain=save.isError && (!(save.error instanceof ApiError) || !save.error.status || save.error.status>=500);
  const conflict=save.error instanceof ApiError && save.error.status===409 && save.error.code!=='DISTINCT_REASON_REQUIRED';
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!site.canWrite || !online || save.isPending || conflict) return;
    if (uncertain && attempt.current) {
      save.mutate(attempt.current);
      return;
    }
    setValidation(undefined);
    const fields=new FormData(event.currentTarget);
    const body:Record<string,unknown>=Object.fromEntries(Array.from(fields,([key,value])=>[key,String(value).trim() || null]));
    if (source) body.expectedVersion=source.version;
    if (editor.action==='link' && !body.requestId) return setValidation(new Error('Select an open request before linking.'));
    if (editor.action==='assign' && !body.assigneeId) return setValidation(new Error('Choose the staff member responsible for follow-up.'));
    if (body.callbackDueAt) {
      try { body.callbackDueAt=siteDateTimeInputToInstant(String(body.callbackDueAt),site.timeZone); }
      catch(error) { return setValidation(error instanceof Error ? error : new Error('Check the follow-up time.')); }
    }
    attempt.current={commandId:crypto.randomUUID(),body};
    save.mutate(attempt.current);
  }
  function back() {
    void cache.invalidateQueries({queryKey:['enquiries',site.id]});
    cancel();
  }
  return <form autoComplete="off" className="space-y-4" onSubmit={submit} aria-label={actions[editor.action]}>
    <h3 className="font-semibold">{editor.action==='create'?'First contact':actions[editor.action]}</h3>
    {source && <Summary item={source}/>}
    <fieldset className="min-w-0 space-y-3" disabled={save.isPending || uncertain || conflict}>
      {(editor.action==='create' || editor.action==='contacts') && <ContactFields source={source}/>}
      {editor.action==='claim' && <p>You will be responsible for following up on this enquiry.</p>}
      {editor.action==='promote' && <DraftFields source={editor.source}/>}
      {editor.action==='link' && <SelectRequest/>}
      {editor.action==='assign' && <Assignee current={editor.source.assignedTo}/>}
      {editor.action==='close' && <p>Record whether this was cancelled, spam or unconverted, and why.</p>}
      {['link','assign','close','reopen'].includes(editor.action) && <label>Reason for this change<textarea required name="reason" maxLength={500}/></label>}
    </fieldset>
    <FormError error={validation || save.error}/>
    {conflict && <p>Review the latest enquiry before making another change.</p>}
    {uncertain && <p>Retry this exact submission to check whether it was saved. Do not start a second enquiry.</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={!online || !site.canWrite || save.isPending || conflict}>
        {save.isPending?'Saving…':uncertain?'Retry this submission':actions[editor.action]}
      </Button>
      <Button type="button" variant="secondary" disabled={save.isPending} onClick={back}>{conflict || uncertain?'Return to review':'Cancel'}</Button>
    </div>
  </form>;
}

const reportSchema=pagination.extend({
  asOf:z.string(), items:z.array(z.object({
    status:row.shape.status,channel:z.string(),assignedTo:id,assignedToName:z.string(),
    enquiries:z.number(),overdue:z.number(),dueToday:z.number(),unscheduled:z.number(),
    oldestOverdueAt:z.string().nullable(),
  })),
});

function EnquiryReport() {
  const {site}=useStaff();
  const [page,setPage]=useState(1);
  const [filter,setFilter]=useState('');
  const [owner,setOwner]=useState<{id:string;name:string}>();
  const [invalid,setInvalid]=useState<Error>();
  const params=new URLSearchParams(filter);
  if (owner) params.set('assignedTo',owner.id);
  params.set('page',String(page));
  params.set('pageSize','10');
  const query=params.toString();
  const report=useQuery({
    queryKey:['enquiries',site.id,'report',query],retry:false,
    queryFn:()=>request(sitePath(site.id)+'/enquiries/report?'+query,reportSchema),
  });
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next=new URLSearchParams();
    const form=new FormData(event.currentTarget);
    try {
      for (const [key,input] of form) {
        const value=String(input);
        if (!value) continue;
        next.set(key,key==='from'||key==='until' ? siteDateTimeInputToInstant(value,site.timeZone) : value);
      }
      if (next.has('from') && next.has('until') && next.get('from')!>=next.get('until')!) {
        throw new Error('Choose an end time after the start time.');
      }
    } catch (error) {
      setInvalid(error instanceof Error ? error : new Error('Check the reporting period.'));
      return;
    }
    setInvalid(undefined);
    setFilter(next.toString());
    setPage(1);
  }
  return <section aria-label="Enquiry report" className="space-y-4">
    <h3 className="font-semibold">Enquiry report</h3>
    <p className="text-sm">Counts by first contact channel, current owner and status. A channel switch counts once. All times use {site.timeZone}.</p>
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>First contact channel<select name="channel"><option value="">All channels</option>{options(channels)}</select></label>
        <label>Enquiry status<select name="status"><option value="">All statuses</option>{options(states)}</select></label>
        <label>First contact from<input name="from" type="datetime-local"/></label>
        <label>First contact before<input name="until" type="datetime-local"/></label>
      </div>
      <FormError error={invalid}/>
      <div className="flex flex-wrap gap-2">
        <Button>Apply report filters</Button>
        <Button type="button" variant="secondary" disabled={report.isFetching} onClick={()=>void report.refetch()}>Refresh report</Button>
        {owner && <Button type="button" variant="secondary" onClick={()=>{setPage(1);setOwner(undefined);}}>Clear owner filter · {owner.name}</Button>}
      </div>
    </form>
    {report.isPending ? <Loading label="Loading enquiry report"/> : report.isError ?
      <Failure error={report.error} retry={()=>void report.refetch()}/> :
      <>
        <p role="status">As of {dateTime(report.data.asOf,site.timeZone)} · {report.data.total} groups</p>
        {!report.data.items.length && <p>No matching enquiries. Check your filters.</p>}
        <ul className="divide-y divide-zinc-200">{report.data.items.map(item=>
          <li key={item.assignedTo+item.channel+item.status} className="space-y-2 py-3">
            <p className="font-semibold">{channelName(item.channel)} · {states[item.status]} · {item.assignedToName}</p>
            <p>Enquiries {item.enquiries} · Overdue {item.overdue} · Due today {item.dueToday} · Unscheduled {item.unscheduled}</p>
            {item.oldestOverdueAt && <p>Oldest outstanding callback due {dateTime(item.oldestOverdueAt,site.timeZone)}</p>}
            {!owner && <Button variant="secondary" onClick={()=>{setPage(1);setOwner({id:item.assignedTo,name:item.assignedToName});}}>Only show {item.assignedToName}</Button>}
          </li>)}</ul>
        <Pager page={page} pages={Math.ceil(report.data.total/report.data.pageSize)} change={setPage}/>
      </>}
  </section>;
}
