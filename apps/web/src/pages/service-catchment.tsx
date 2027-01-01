import { useEffect,useRef,useState } from 'react';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError,request,sitePath } from '../api';
import { Button,Failure,FormError,Loading,useOnline } from '../ui';
import { useStaff } from '../workspace';
import { OperatingHoursEditor,TariffEditor,type Hours } from './catchment-policy-editors';
import {CatchmentAdminFields,JourneyLegEditor,type AdminAction} from './catchment-command-editors';

const receipt=z.object({id:z.uuid(),version:z.number().int()});
const policyList=z.object({items:z.array(z.object({id:z.uuid(),kind:z.enum(['zone','tariff']),payload:z.unknown(),approved:z.boolean().nullable(),reason:z.string().nullable()}))});
const projection=z.object({request:z.object({case_id:z.uuid().nullable(),version:z.number().nullable(),state:z.string().nullable()}),
 quotes:z.array(z.object({id:z.uuid(),revision:z.number(),approval_id:z.uuid().nullable(),snapshot:z.object({
   input:z.object({pickup:z.object({address:z.string(),point:z.object({lat:z.number(),lng:z.number()}).nullable()}),
    destination:z.object({address:z.string(),point:z.object({lat:z.number(),lng:z.number()}).nullable()}).nullable()}),
   decision:z.object({classification:z.string(),reason:z.string()}),
   price:z.object({currency:z.string(),totalMinor:z.string(),validUntil:z.string(),lines:z.array(z.object({code:z.string(),amountMinor:z.string()}))})
 }).optional()})),progress:z.array(z.object({kind:z.string()})),
 reviews:z.array(z.object({id:z.uuid(),quote_id:z.uuid(),equipment_reference:z.string()})),
 actuals:z.array(z.object({id:z.uuid(),snapshot:z.unknown()}))});
const money=(minor:string)=>`GHS ${(Number(minor)/100).toFixed(2)}`;

/** Existing staff panel styling and keyboard-accessible coordinate entry. */
export function CatchmentRequest({requestId}:{requestId:string}){
 const {site}=useStaff(),online=useOnline(),cache=useQueryClient();
 const base=sitePath(site.id)+'/service-catchment';
 const [expanded,setExpanded]=useState(false);
 const query=useQuery({queryKey:['catchment',site.id,requestId],queryFn:()=>request(base+'/requests/'+requestId,projection),enabled:expanded&&online,retry:false});
 const [lookup,setLookup]=useState(''),[matches,setMatches]=useState<{address:string;point:{lat:number;lng:number}}[]>([]);
 const [pickup,setPickup]=useState({lat:'',lng:''}),[destination,setDestination]=useState({lat:'',lng:''}),[pin,setPin]=useState<'pickup'|'destination'>('pickup');
 const geocode=useMutation({mutationFn:()=>request(base+'/locations/geocode',z.object({matches:z.array(z.object({address:z.string(),point:z.object({lat:z.number(),lng:z.number()})})),reviewRequired:z.boolean()}),
   {method:'POST',body:{address:lookup}}),onSuccess:r=>setMatches(r.matches)});
 const p=(pin==='pickup'?pickup:destination),setPinValue=pin==='pickup'?setPickup:setDestination;
 return <section className="space-y-3 border-t border-zinc-200 pt-4"><Button type="button" variant="secondary" onClick={()=>setExpanded(!expanded)}>{expanded?'Close recovery review':'Service area and recovery'}</Button>
 {expanded&&<>{query.isPending?<Loading label="Loading recovery details"/>:query.isError?<Failure error={query.error} retry={()=>void query.refetch()}/>:<>
 <p role="status">Recovery state · {query.data.request.state??'No quotation recorded'}</p>
 {query.data.quotes.map(q=><article key={q.id} className="panel p-3"><h3>Quotation {q.revision}</h3>
 {q.snapshot&&<><p>{q.snapshot.decision.reason}</p><p>{q.snapshot.input.pickup.address} → {q.snapshot.input.destination?.address??'No destination'}</p>
 <ul>{q.snapshot.price.lines.map((l,i)=><li key={i}>{l.code} · {money(l.amountMinor)}</li>)}</ul><p>Total {money(q.snapshot.price.totalMinor)} · Valid until {q.snapshot.price.validUntil}</p></>}
 <p>{q.approval_id?'Payer approval recorded':'Payer approval required'}</p><p className="break-all text-sm">Quote {q.id}</p></article>)}
 <DirectRequestReview base={base} requestId={requestId}/>
 {query.data.progress.length>0&&<p>Progress · {query.data.progress.map(x=>x.kind).join(', ')}</p>}
 {query.data.reviews.map(r=><p key={r.id} className="break-all">Safety review {r.id} · {r.equipment_reference}</p>)}
 {query.data.actuals.map(a=><p key={a.id} className="break-all">Actuals {a.id}</p>)}
 <details><summary>Location review</summary><div className="space-y-3">
 <label>Address to find<input value={lookup} onChange={e=>{setLookup(e.target.value);setMatches([]);}}/></label>
 <Button type="button" disabled={!online||!lookup.trim()||geocode.isPending} onClick={()=>geocode.mutate()}>Find address</Button><FormError error={geocode.error}/>
 {matches.map((m,i)=><Button key={i} type="button" variant="secondary" onClick={()=>setPinValue({lat:String(m.point.lat),lng:String(m.point.lng)})}>{m.address}</Button>)}
 <p>Confirm the address and correct coordinates manually when a match is uncertain.</p>
 <label>Pin to edit<select value={pin} onChange={e=>setPin(e.target.value as typeof pin)}><option value="pickup">Pickup</option><option value="destination">Destination</option></select></label>
 <label>Latitude<input type="number" step="any" min="-90" max="90" value={p.lat} onChange={e=>setPinValue({...p,lat:e.target.value})}/></label>
 <label>Longitude<input type="number" step="any" min="-180" max="180" value={p.lng} onChange={e=>setPinValue({...p,lng:e.target.value})}/></label>
 <PinMap point={p} onChange={setPinValue}/>

 </div></details>
 {site.canWrite&&<CatchmentCommand base={base} pickup={pickup} destination={destination} requestId={requestId} caseId={query.data.request.case_id} version={query.data.request.version} online={online} onSaved={()=>void cache.invalidateQueries({queryKey:['catchment',site.id,requestId]})}/>}
 </>}</>}
 </section>;
}
function DirectRequestReview({base,requestId}:{base:string;requestId:string}){
 const {site}=useStaff(),online=useOnline(),cache=useQueryClient();
 const schema=z.object({revision:z.number().int(),reviewed:z.boolean(),consents:z.array(z.object({decision:z.enum(['accept','callback']),quote_id:z.uuid().nullable(),reference:z.string()})),submission:z.object({
  service:z.string(),condition:z.string(),pickup:z.object({address:z.string(),point:z.object({lat:z.number(),lng:z.number()}).nullable()}),
  destination:z.object({address:z.string()}).nullable(),destinationAgreement:z.boolean()
 })});
 const data=useQuery({queryKey:['catchment-v2-review',site.id,requestId],enabled:online,retry:false,queryFn:async()=>{
  try{return await request(base+'/v2-requests/'+requestId,schema);}catch(e){if(e instanceof ApiError&&e.status===404)return null;throw e;}
 }});
 const [evidence,setEvidence]=useState(''),[reason,setReason]=useState('');
 const attempt=useRef<{text:string;id:string}|null>(null);
 const save=useMutation({mutationFn:()=>{
  const body={revision:data.data!.revision,evidenceId:evidence,reason},text=JSON.stringify(body);
  if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
  return request(base+'/v2-requests/'+requestId+'/review',receipt,{method:'POST',body,commandId:attempt.current.id});
 },onSuccess:()=>{attempt.current=null;setEvidence('');setReason('');void cache.invalidateQueries({queryKey:['catchment-v2-review',site.id,requestId]});}});
 if(data.isError)return <Failure error={data.error} retry={()=>void data.refetch()}/>;
 if(!data.data)return null;
 const d=data.data;
 return <section className="panel space-y-3 p-3"><h3>Vehicle Services request · revision {d.revision}</h3>
 <p>{d.submission.service} · {d.submission.condition}</p><p>Pickup {d.submission.pickup.address}</p>
 <p>Destination {d.submission.destination?.address??'Not provided'}</p>
 <p>{d.reviewed?'Staff review recorded':'Verify the account, locations and requested service before quoting.'}</p>
 {d.consents.map(c=><p key={c.reference} className="break-all">Customer {c.decision} intent · quote {c.quote_id??'none'} · reference {c.reference}. Verify payer evidence before dispatch.</p>)}
 {!d.reviewed&&site.canWrite&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();save.mutate();}}>
 <label>Accepted review evidence ID<input required value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
 <label>Review reason<input required value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <FormError error={save.error}/><Button disabled={!online||save.isPending}>Record revision review</Button></form>}</section>;
}
type Pin={lat:string;lng:string};
function PinMap({point,onChange}:{point:Pin;onChange:(p:Pin)=>void}){
 const valid=point.lat!==''&&point.lng!==''&&Math.abs(Number(point.lat))<=90&&Math.abs(Number(point.lng))<=180;
 if(!valid)return <p className="text-sm">Enter coordinates or select an address to show the local coordinate map.</p>;
 const lat=Number(point.lat),lng=Number(point.lng),span=0.1;
 return <div><p className="text-sm">Local coordinate map · Select a point to correct the pin, or use the coordinate fields.</p>
 <svg viewBox="0 0 360 180" role="img" aria-label="Local coordinate map centred on selected pin" className="w-full max-w-md border"
 onClick={e=>{const box=e.currentTarget.getBoundingClientRect();const x=(e.clientX-box.left)/box.width,y=(e.clientY-box.top)/box.height;
 onChange({lat:String(Math.max(-90,Math.min(90,lat+(0.5-y)*span))),lng:String(Math.max(-180,Math.min(180,lng+(x-0.5)*span*2)))});}}>
 <rect width="360" height="180" fill="#e2e8f0"/>{Array.from({length:13},(_,i)=><path key={i} d={`M ${i*30} 0 V 180`} stroke="#94a3b8"/>)}{Array.from({length:7},(_,i)=><path key={i} d={`M 0 ${i*30} H 360`} stroke="#94a3b8"/>)}
 <circle cx="180" cy="90" r="6" fill="#1d4ed8"/></svg></div>;
}
const actionHelp:Record<string,string>={
 'payer-approval':'Include quoteId, evidenceId and reason.',
 'insurer-approval':'Use the authorised insurer identity and its accepted payer evidence.',
 'safety-review':'Include quoteId, operatorId, qualificationId, equipmentReference, evidenceId and reason.',
 dispatch:'Include reviewId, availabilityEvidenceId and reason.',
 progress:'Include kind, evidenceId and reason. Record arrival, recovered and destination in order.',
 actuals:'Include quoteId, legs, evidenceId and reason.',
 'actuals-approval':'Include actualId, evidenceId and reason.',
 complete:'Include actualId, evidenceId and reason.'
};
function CatchmentCommand({base,requestId,caseId,version,online,onSaved,pickup,destination}:{base:string;requestId:string;caseId:string|null;version:number|null;online:boolean;onSaved:()=>void;pickup:Pin;destination:Pin}){
 const [action,setAction]=useState('quotes'),[body,setBody]=useState(''),[error,setError]=useState('');
 const [legEditorVersion,setLegEditorVersion]=useState(0);
 const [fields,setFields]=useState<Record<string,string>>({});
 const [verified,setVerified]=useState(false);
 const capturedAt=useRef(new Date().toISOString());
 // Any edit invalidates the earlier location and agreement attestation.
 useEffect(()=>{setVerified(false);},[fields,pickup,destination,action]);
 const field=(name:string,label:string,required=true)=><label key={name}>{label}<input required={required} value={fields[name]??''} onChange={e=>setFields(v=>({...v,[name]:e.target.value}))}/></label>;
 const attempt=useRef<{text:string;id:string}|null>(null);
 const save=useMutation({mutationFn:()=>{
   let value:Record<string,unknown>;
   if(action==='location-reviews'){
     const location=(address:string,p:Pin)=>({address,point:p.lat!==''&&p.lng!==''?{lat:Number(p.lat),lng:Number(p.lng)}:null,
       source:'manual',capturedAt:new Date().toISOString(),confidence:'uncertain',evidence:null});
     value={requestId,zoneId:fields.zoneId||null,pickup:location(fields.pickupAddress??'',pickup),
       destination:fields.destinationAddress?location(fields.destinationAddress,destination):null,evidenceId:fields.evidenceId,reason:fields.reason};
   }else if(action==='quotes'){
     if(!verified)throw new Error('Verification required');
     const point=(p:Pin)=>p.lat!==''&&p.lng!==''?{lat:Number(p.lat),lng:Number(p.lng)}:null;
     const location=(address:string,p:Pin)=>({address,point:point(p),source:'manual',capturedAt:capturedAt.current,confidence:'verified',evidence:fields.locationEvidence});
     value={zoneId:fields.zoneId,tariffId:fields.tariffId,kind:fields.kind,recoveryRequestId:fields.kind==='recovery'?(fields.recoveryRequestId||null):null,payerKind:fields.payerKind,payerPartyId:fields.payerPartyId,
       customerAccountId:fields.accountId||null,membershipId:fields.membershipId||null,destinationAgreed:verified,
       pickup:location(fields.pickupAddress??'',pickup),destination:fields.destinationAddress?location(fields.destinationAddress,destination):null,
       pickupRoadEstimateId:fields.pickupRoad||null,destinationRoadEstimateId:fields.destinationRoad||null,
       vehicleClass:fields.vehicleClass,equipmentClass:fields.equipmentClass,legs:JSON.parse(body),holiday:fields.holiday==='yes'?true:fields.holiday==='no'?false:null,
       extras:(fields.extras??'').split(',').map(x=>x.trim()).filter(Boolean),evidenceId:fields.evidenceId,reason:fields.reason};
   }else if(action==='insurer-payer'){
     value={accessId:fields.accessId,reason:fields.reason};
   }else{
     value={evidenceId:fields.evidenceId,reason:fields.reason};
     if(['payer-approval','insurer-approval','safety-review','actuals'].includes(action))value.quoteId=fields.quoteId;
     if(action==='safety-review')Object.assign(value,{operatorId:fields.operatorId,qualificationId:fields.qualificationId,equipmentReference:fields.equipmentReference});
     if(action==='dispatch')value={reviewId:fields.reviewId,availabilityEvidenceId:fields.availabilityEvidenceId,reason:fields.reason};
     if(action==='progress')value.kind=fields.progressKind;
     if(action==='actuals')value.legs=JSON.parse(body);
     if(action==='actuals-approval'||action==='complete')value.actualId=fields.actualId;
   }
   if(action==='quotes'){value.requestId=requestId;value.expectedVersion=version;}
   else if(action!=='location-reviews'&&action!=='insurer-payer') value.expectedVersion=version;
   const path=action==='insurer-payer'?base+'/requests/'+requestId+'/insurer-payer':action==='quotes'||action==='location-reviews'?base+'/'+action:base+'/cases/'+caseId+'/'+action;
   const text=JSON.stringify({path,value});
   if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
   return request(path,receipt,{method:'POST',body:value,commandId:attempt.current.id});
 },onSuccess:()=>{attempt.current=null;setBody('');setLegEditorVersion(v=>v+1);setError('');onSaved();},onError:e=>setError(e instanceof ApiError?e.message:'Check the required details and connection. Retry unchanged to recover a lost response.')});
 return <details><summary>Record an authorised action</summary><form className="space-y-3" onSubmit={e=>{e.preventDefault();setError('');save.mutate();}}>
 <p>Use verified evidence and approved policy IDs. The server checks your current authority and the case version.</p>
 <label>Action<select value={action} onChange={e=>{setAction(e.target.value);setBody('');setLegEditorVersion(v=>v+1);}}>{['quotes','location-reviews','insurer-payer','payer-approval','insurer-approval','safety-review','dispatch','progress','actuals','actuals-approval','complete'].map(a=><option key={a} value={a} disabled={!caseId&&a!=='quotes'&&a!=='location-reviews'&&a!=='insurer-payer'}>{a.replaceAll('-',' ')}</option>)}</select></label>
 {action==='insurer-payer'?<>{field('accessId','Existing authorised insurer access ID')}{field('reason','Reason')}</>:action==='quotes'?<>
 <label>Service<select required value={fields.kind??''} onChange={e=>setFields(v=>({...v,kind:e.target.value}))}><option value="">Choose service</option>
 {['roadside','home','workplace','mobile-service','mobile-repair','recovery'].map(k=><option key={k} value={k}>{k.replaceAll('-',' ')}</option>)}</select></label>
 {fields.kind==='recovery'&&field('recoveryRequestId','Existing recovery proposal ID')}
 <label>Payer type<select required value={fields.payerKind??''} onChange={e=>setFields(v=>({...v,payerKind:e.target.value}))}><option value="">Choose payer</option><option value="customer">Customer</option><option value="insurer">Insurer</option></select></label>
 {field('zoneId','Approved zone ID')}{field('tariffId','Approved tariff ID')}{field('payerPartyId','Payer party ID')}
 {field('accountId','Verified customer account ID',false)}{field('membershipId','Membership ID',false)}
 {field('pickupAddress','Pickup address')}{field('destinationAddress','Agreed destination address',false)}
 <p>Set pickup and destination coordinates in Location review above.</p>
 {field('locationEvidence','Location verification reference')}{field('vehicleClass','Vehicle class')}{field('equipmentClass','Equipment class')}
 {field('pickupRoad','Approved manual route ID to pickup from reference, if required',false)}
 {field('destinationRoad','Approved manual route ID to destination from reference, if required',false)}
 <label>Holiday calendar<select value={fields.holiday??''} onChange={e=>setFields(v=>({...v,holiday:e.target.value}))}><option value="">Unknown</option><option value="yes">Holiday</option><option value="no">Not a holiday</option></select></label>
 <JourneyLegEditor key={legEditorVersion} onChange={setBody}/>
 <p>Use the approved tariff’s billable legs. For manual legs, enter the approved route ID.</p>
 {field('extras','Approved extra codes, comma separated',false)}{field('evidenceId','Accepted review evidence ID')}{field('reason','Reason')}
 <label><input type="checkbox" checked={verified} onChange={e=>{setVerified(e.target.checked);capturedAt.current=new Date().toISOString();}}/> I verified the locations, account, route and destination agreement where required.</label>
 </>:action==='location-reviews'?<>{field('zoneId','Approved zone ID, if known',false)}{field('pickupAddress','Reported pickup address')}{field('destinationAddress','Reported destination address, if known',false)}{field('evidenceId','Accepted evidence ID')}{field('reason','Reason for review')}</>:<>
 <p>{actionHelp[action]}</p>
 {['payer-approval','insurer-approval','safety-review','actuals'].includes(action)&&field('quoteId','Current quote ID')}
 {action==='safety-review'&&<>{field('operatorId','Operator staff ID')}{field('qualificationId','Current qualification ID')}{field('equipmentReference','Suitable equipment reference')}</>}
 {action==='dispatch'?<>{field('reviewId','Technical review ID')}{field('availabilityEvidenceId','Accepted availability evidence ID')}</>:field('evidenceId','Accepted evidence ID')}
 {action==='progress'&&<label>Progress<select required value={fields.progressKind??''} onChange={e=>setFields(v=>({...v,progressKind:e.target.value}))}><option value="">Choose progress</option>
 {['arrival','recovered','destination','delay-escalation','customer-contact'].map(k=><option key={k} value={k}>{k.replaceAll('-',' ')}</option>)}</select></label>}
 {action==='actuals'&&<JourneyLegEditor key={legEditorVersion} onChange={setBody}/>}
 {['actuals-approval','complete'].includes(action)&&field('actualId','Latest actuals ID')}
 {field('reason','Reason')}
 </>}
 {error&&<p role="alert">{error}</p>}<FormError error={save.error}/><Button disabled={!online||save.isPending||(['quotes','actuals'].includes(action)&&!body)}>Record action</Button>
 </form></details>;
}
export function CatchmentPolicies(){
 const {site}=useStaff(),online=useOnline(),cache=useQueryClient(),base=sitePath(site.id)+'/service-catchment';
 const [open,setOpen]=useState(false);
 const list=useQuery({queryKey:['catchment-policies',site.id],queryFn:()=>request(base+'/policies',policyList),enabled:online&&open,retry:false});
 const [body,setBody]=useState(''),[decision,setDecision]=useState(''),[error,setError]=useState(''),[kind,setKind]=useState<'zone'|'tariff'>('zone');
 const [supersedes,setSupersedes]=useState('');
 const [initial,setInitial]=useState<Record<string,unknown>|undefined>(),[editorKey,setEditorKey]=useState(0);
 const [draftInitial,setDraftInitial]=useState<Record<string,unknown>|undefined>(),[draftState,setDraftState]=useState<Record<string,unknown>>({});
 const [decisionApproved,setDecisionApproved]=useState(''),[decisionEvidence,setDecisionEvidence]=useState(''),[decisionReason,setDecisionReason]=useState('');
 const attempt=useRef<{text:string;id:string}|null>(null);
 const draftSave=useMutation({mutationFn:()=>{
   const value={kind,editorState:draftState,replaces:supersedes||null,reason:'Save incomplete policy configuration for review'};
   const text=JSON.stringify(value);
   if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
   return request(base+'/policy-drafts',receipt,{method:'POST',body:value,commandId:attempt.current.id});
 },onSuccess:()=>{attempt.current=null;void cache.invalidateQueries({queryKey:['catchment-policies',site.id]});}});
 const save=useMutation({mutationFn:()=>{
   const path=decision?base+'/policies/'+decision+'/decision':base+'/policies';
   const parsed=decision?{approved:decisionApproved==='yes',evidenceId:decisionEvidence,reason:decisionReason}:JSON.parse(body) as Record<string,unknown>;
   const value=!decision&&supersedes?{...parsed,supersedesId:supersedes.trim()}:parsed, text=JSON.stringify({path,value});
   if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
   return request(path,receipt,{method:'POST',body:value,commandId:attempt.current.id});
 },onSuccess:()=>{attempt.current=null;setBody('');setDecision('');setSupersedes('');setInitial(undefined);setDraftInitial(undefined);setEditorKey(k=>k+1);setDecisionApproved('');setDecisionEvidence('');setDecisionReason('');setError('');void cache.invalidateQueries({queryKey:['catchment-policies',site.id]});},onError:()=>setError('Check the details and retry unchanged if the response was lost.')});
 return <details className="panel mt-4 p-4" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Catchment and tariff policies</summary>
 {open&&<>
 {list.isPending?<Loading label="Loading policies"/>:list.isError?<Failure error={list.error} retry={()=>void list.refetch()}/>:list.data.items.length===0?<p>No policies have been proposed.</p>:list.data.items.map(p=><article key={p.id} className="py-2"><p className="break-all">{p.kind} · {p.id} · {(p.payload as {draft?:boolean})?.draft?'Draft':p.approved===null?'Awaiting decision':p.approved?'Approved':'Declined'}</p><details><summary>Policy details</summary><pre className="overflow-auto">{JSON.stringify(p.payload,null,2)}</pre></details>
 {site.canWrite&&(p.payload as {draft?:boolean})?.draft&&<button type="button" onClick={()=>{
  const d=p.payload as {editorState:Record<string,unknown>;replaces:string|null};setDecision('');setKind(p.kind);setInitial(undefined);
  setDraftInitial(d.editorState);setSupersedes(d.replaces??'');setBody('');setEditorKey(k=>k+1);
 }}>Resume draft</button>}
 {site.canWrite&&p.approved&&<button type="button" onClick={()=>{setDecision('');setKind(p.kind);setInitial(p.payload as Record<string,unknown>);setDraftInitial(undefined);setSupersedes(p.id);setBody('');setEditorKey(k=>k+1);}}>Create revision</button>}</article>)}
 {site.canWrite&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();save.mutate();}}><label>Decision for proposal ID, leave blank to propose<input value={decision} onChange={e=>{setDecision(e.target.value);setBody('');setInitial(undefined);setDraftInitial(undefined);setEditorKey(k=>k+1);}}/></label>
 {!decision&&<label>Policy type<select value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setBody('');setInitial(undefined);setDraftInitial(undefined);setSupersedes('');setEditorKey(k=>k+1);}}><option value="zone">Catchment zone</option><option value="tariff">Tariff</option></select></label>}
 {!decision&&<label>Replaces approved proposal ID (optional)<input value={supersedes} onChange={e=>setSupersedes(e.target.value)}/></label>}
 {!decision?(kind==='zone'?<ZoneEditor key={editorKey} initial={initial} draft={draftInitial} onChange={setBody} onDraft={setDraftState}/>:<TariffEditor key={editorKey} {...(initial?{initial}:{})} {...(draftInitial?{draft:draftInitial}:{})} onChange={setBody} onDraft={setDraftState}/>):<>
 <label>Decision<select required value={decisionApproved} onChange={e=>setDecisionApproved(e.target.value)}><option value="">Choose</option><option value="yes">Approve</option><option value="no">Decline</option></select></label>
 <label>Accepted evidence ID<input required value={decisionEvidence} onChange={e=>setDecisionEvidence(e.target.value)}/></label>
 <label>Reason<input required value={decisionReason} onChange={e=>setDecisionReason(e.target.value)}/></label>
 </>}
 {!decision&&<><button type="button" disabled={!online||draftSave.isPending} onClick={()=>draftSave.mutate()}>Save incomplete draft</button>
 {draftSave.isSuccess&&<p role="status">Draft saved. Resume it from the policy list.</p>}<FormError error={draftSave.error}/></>}
 {error&&<p role="alert">{error}</p>}<FormError error={save.error}/><Button disabled={!online||save.isPending||(!decision&&!body)}>Save policy action</Button></form>}</>}</details>;
}
export function CatchmentInsurer(){
 const {site}=useStaff(),online=useOnline(),base=sitePath(site.id)+'/service-catchment';
 const [access,setAccess]=useState(''),[kind,setKind]=useState(''),[concern,setConcern]=useState(''),[id,setId]=useState(''),[selected,setSelected]=useState('');
 const [quoteId,setQuoteId]=useState(''),[evidenceId,setEvidenceId]=useState(''),[reason,setReason]=useState('');
 const attempt=useRef<{text:string;id:string}|null>(null);
 const save=useMutation({mutationFn:()=>{
  const body={accessId:access,kind,concern},text=JSON.stringify(body);
  if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
  return request(base+'/referrals',receipt,{method:'POST',body,commandId:attempt.current.id});
 },onSuccess:r=>{attempt.current=null;setSelected(r.id);setId(r.id);setConcern('');}});
 const tracking=useQuery({queryKey:['catchment-insurer',site.id,selected],enabled:online&&z.uuid().safeParse(selected).success,
  queryFn:()=>request(base+'/insurer-requests/'+selected,z.object({request:z.object({id:z.uuid(),case_id:z.uuid().nullable(),version:z.number().nullable(),state:z.string().nullable()}),
    quotes:z.array(z.object({id:z.uuid(),revision:z.number(),price:z.object({totalMinor:z.string(),validUntil:z.string(),lines:z.array(z.object({code:z.string(),amountMinor:z.string()}))}).optional()})),
    progress:z.array(z.object({kind:z.string()}))})),retry:false});
 const approvalAttempt=useRef<{text:string;id:string}|null>(null);
 const approval=useMutation({mutationFn:()=>{
   const current=tracking.data?.request;
   if(!current?.case_id||!current.version)throw new Error('A current case is required.');
   const body={expectedVersion:current.version,quoteId,evidenceId,reason},text=JSON.stringify(body);
   if(!approvalAttempt.current||approvalAttempt.current.text!==text)approvalAttempt.current={text,id:crypto.randomUUID()};
   return request(base+'/cases/'+current.case_id+'/insurer-approval',receipt,{method:'POST',body,commandId:approvalAttempt.current.id});
 },onSuccess:()=>{approvalAttempt.current=null;setQuoteId('');setReason('');void tracking.refetch();}});
 return <details className="panel mt-4 p-4"><summary>Insurer referrals and tracking</summary>
 <form className="space-y-3" onSubmit={e=>{e.preventDefault();save.mutate();}}>
 <label>Authorised account access ID<input required value={access} onChange={e=>setAccess(e.target.value)}/></label>
 <label>Service<select required value={kind} onChange={e=>setKind(e.target.value)}><option value="">Choose service</option>{['roadside','home','workplace','mobile-service','mobile-repair','recovery'].map(k=><option key={k} value={k}>{k.replaceAll('-',' ')}</option>)}</select></label>
 <label>Referral details<textarea required value={concern} onChange={e=>setConcern(e.target.value)}/></label>
 <FormError error={save.error}/><Button disabled={!online||save.isPending||!site.canWrite}>Submit referral</Button></form>
 <form className="space-y-3" onSubmit={e=>{e.preventDefault();setSelected(id);}}>
 <label>Referral ID<input required value={id} onChange={e=>setId(e.target.value)}/></label>
 <Button disabled={!online||!z.uuid().safeParse(id).success}>Track referral</Button></form>
 {selected&&(tracking.isPending?<Loading label="Loading referral"/>:tracking.isError?<Failure error={tracking.error} retry={()=>void tracking.refetch()}/>:<>
 <p role="status">{tracking.data.request.state??'Awaiting review'}</p>
 {tracking.data.quotes.map(q=><article key={q.id}><p>Quote {q.revision} · {q.id}{q.price?' · '+money(q.price.totalMinor):''}</p>
 {q.price&&<><ul>{q.price.lines.map((l,i)=><li key={i}>{l.code} · {money(l.amountMinor)}</li>)}</ul><p>Valid until {q.price.validUntil}</p></>}</article>)}
 {tracking.data.request.state==='quoted'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();approval.mutate();}}>
 <label>Quote ID<input required value={quoteId} onChange={e=>setQuoteId(e.target.value)}/></label>
 <label>Accepted consent evidence ID<input required value={evidenceId} onChange={e=>setEvidenceId(e.target.value)}/></label>
 <label>Approval reason<input required value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <FormError error={approval.error}/><Button disabled={!online||approval.isPending}>Record insurer approval</Button></form>}
 <p>{tracking.data.progress.map(p=>p.kind).join(', ')}</p></>)}</details>;
}
function PolygonEditor({value,onChange}:{value:string;onChange:(v:string)=>void}){
 let points:{lat:string|number;lng:string|number}[]=[];
 try {const parsed=JSON.parse(value||'[]') as unknown;if(Array.isArray(parsed))points=parsed as typeof points;}catch{/* Invalid older draft can be cleared below. */}
 const save=(p:typeof points)=>onChange(p.length?JSON.stringify(p):'');
 const update=(i:number,key:'lat'|'lng',v:string)=>save(points.map((p,j)=>i===j?{...p,[key]:v}:p));
 return <fieldset className="space-y-2"><legend>Optional boundary polygon</legend>
 <p>Add at least three vertices in boundary order. Leave empty to use the distance boundary alone.</p>
 {points.map((p,i)=><div key={i} className="flex flex-wrap gap-2">
 <label>Vertex {i+1} latitude<input type="number" step="any" value={p.lat} onChange={e=>update(i,'lat',e.target.value)}/></label>
 <label>Vertex {i+1} longitude<input type="number" step="any" value={p.lng} onChange={e=>update(i,'lng',e.target.value)}/></label>
 <button type="button" onClick={()=>save(points.filter((_,j)=>i!==j))}>Remove vertex</button></div>)}
 <button type="button" onClick={()=>save([...points,{lat:'',lng:''}])}>Add boundary vertex</button>
 {value&&!points.length&&<button type="button" onClick={()=>onChange('')}>Clear invalid polygon</button>}
 </fieldset>;
}
function ZoneEditor({onChange,initial,draft,onDraft}:{onChange:(body:string)=>void;initial:Record<string,unknown>|undefined;draft:Record<string,unknown>|undefined;onDraft:(v:Record<string,unknown>)=>void}){
 const ref=initial?.reference as {lat:number;lng:number}|undefined;
 const [values,setValues]=useState<Record<string,string>>(()=>draft?.values as Record<string,string>??({lat:String(ref?.lat??''),lng:String(ref?.lng??''),
  method:String(initial?.method??''),boundary:String(initial?.boundary??''),tolerance:String(initial?.boundaryToleranceMetres??''),
  from:String(initial?.effectiveFrom??''),until:String(initial?.effectiveUntil??''),terms:String(initial?.operatingTerms??''),reason:''}));
 const [vertices,setVertices]=useState(()=>draft?.vertices as string??(initial?.polygon?JSON.stringify(initial.polygon,null,2):''));
 const [hours,setHours]=useState<Hours>(()=>draft?.hours as Hours??(initial?.operatingHours as Hours|undefined)??{timeZone:'Africa/Accra',weekly:[],exceptions:[]});
 useEffect(()=>{onDraft({values,vertices,hours});},[values,vertices,hours,onDraft]);
 const update=(name:string,value:string)=>setValues(old=>({...old,[name]:value}));
 useEffect(()=>{
  try{
   const v=values,reference={lat:Number(v.lat),lng:Number(v.lng)};
   if(!v.lat||!v.lng||!v.method||!v.boundary||!v.tolerance||!v.from||!v.terms||!v.reason||!hours.weekly.length||
    hours.weekly.some(w=>w.startMinute<0||w.endMinute<=w.startMinute)||hours.exceptions.some(e=>!e.date||e.intervals.some(w=>w.startMinute<0||w.endMinute<=w.startMinute))){onChange('');return;}
   const rawPoints=vertices.trim()?JSON.parse(vertices) as {lat:string|number;lng:string|number}[]:null;
   if(rawPoints&&(rawPoints.length<3||rawPoints.some(p=>p.lat===''||p.lng===''))){onChange('');return;}
   const points=rawPoints?.map(p=>({lat:Number(p.lat),lng:Number(p.lng)}))??null;
   onChange(JSON.stringify({kind:'zone',payload:{reference,method:v.method,boundary:v.boundary,radiusMetres:40000,
    polygon:points,boundaryToleranceMetres:Number(v.tolerance),effectiveFrom:v.from,effectiveUntil:v.until||null,operatingTerms:v.terms,operatingHours:hours},reason:v.reason}));
  }catch{onChange('');}
 },[values,vertices,hours,onChange]);
 const field=(name:string,label:string,type='text',required=true)=><label>{label}<input required={required} type={type}
  step={type==='number'?'any':undefined} value={values[name]??''} onChange={e=>update(name,e.target.value)}/></label>;
 return <fieldset className="space-y-3"><legend className="font-semibold">Proposed catchment and operating policy</legend>
 <p>Local service is limited to the approved boundary. Verified Accra-based customers may request inbound recovery to an agreed destination inside it, subject to safety, availability and an approved tariff. Uncertain locations require review. No dispatch outside approved hours.</p>
 {field('lat','Reference latitude','number')}{field('lng','Reference longitude','number')}
 <PinMap point={{lat:values.lat??'',lng:values.lng??''}} onChange={p=>setValues(old=>({...old,...p}))}/>
 <BoundaryPreview lat={values.lat??''} lng={values.lng??''} polygon={vertices}/>
 <label>Measurement method<select required value={values.method??''} onChange={e=>update('method',e.target.value)}><option value="">Choose method</option><option value="radial">Radial distance</option><option value="road">Road distance</option></select></label>
 <label>Boundary treatment<select required value={values.boundary??''} onChange={e=>update('boundary',e.target.value)}><option value="">Choose treatment</option><option value="review">Manual review</option><option value="inclusive">Include exact boundary</option><option value="exclusive">Exclude exact boundary</option></select></label>
 {field('tolerance','Review tolerance in metres','number')}
 <PolygonEditor value={vertices} onChange={setVertices}/>
 <p>The boundary is limited to the 40 km launch catchment.</p>
 <OperatingHoursEditor value={hours} onChange={setHours}/>
 {field('from','Effective from, ISO date and time with offset')}{field('until','Effective until, if agreed','text',false)}
 {field('terms','Operating terms reference')}{field('reason','Proposal reason')}
 </fieldset>;
}
export function CatchmentAdministration(){
 const {site}=useStaff(),online=useOnline(),base=sitePath(site.id)+'/service-catchment';
 const [action,setAction]=useState<AdminAction>('accounts'),[body,setBody]=useState<unknown|null>(null),[id,setId]=useState(''),[saved,setSaved]=useState('');
 const [editorVersion,setEditorVersion]=useState(0);
 const attempt=useRef<{text:string;id:string}|null>(null);
 const hints:Record<string,string>={
  'v2-review':'revision, evidenceId, reason',
  accounts:'partyId, vehicleId, registeredAddress, accraBased, evidenceId, reason',
  memberships:'accountId, packageReference, services, benefitMinor, allowedUses, effectiveFrom, effectiveUntil, evidenceId, reason',
  'manual-routes':'from, to, metres, evidenceId, reason',
  'insurer-access':'actorId, partyId, vehicleId, evidenceId, reason',
  'accounts/revoke':'reason','memberships/revoke':'reason','insurer-access/revoke':'reason'
 };
 const save=useMutation({mutationFn:()=>{
  const path=action==='v2-review'?base+'/v2-requests/'+id+'/review':action.endsWith('/revoke')?base+'/'+action.split('/')[0]+'/'+id+'/revoke':base+'/'+action;
  if(!body)throw new Error('Complete the required fields.');
  const value=body,text=JSON.stringify({path,value});
  if(!attempt.current||attempt.current.text!==text)attempt.current={text,id:crypto.randomUUID()};
  return request(path,receipt,{method:'POST',body:value,commandId:attempt.current.id});
 },onSuccess:r=>{attempt.current=null;setSaved(r.id);setBody(null);setEditorVersion(v=>v+1);}});
 return <details className="panel mt-4 p-4"><summary>Account, membership and route administration</summary>
 <form className="space-y-3" onSubmit={e=>{e.preventDefault();setSaved('');save.mutate();}}>
 <label>Action<select value={action} onChange={e=>{setAction(e.target.value as AdminAction);setBody(null);setEditorVersion(v=>v+1);setId('');setSaved('');}}>{Object.keys(hints).map(k=><option key={k} value={k}>{k.replaceAll('-',' ')}</option>)}</select></label>
 {(action.endsWith('/revoke')||action==='v2-review')&&<label>Record ID<input required value={id} onChange={e=>setId(e.target.value)}/></label>}
 <p>Use verified records and accepted evidence. Changes require the current site authority.</p>
 <CatchmentAdminFields key={editorVersion} action={action} onChange={setBody}/>
 <FormError error={save.error}/>{saved&&<p role="status" className="break-all">Saved record {saved}</p>}
 <Button disabled={!online||!site.canWrite||save.isPending||!body}>Record action</Button></form></details>;
}
function BoundaryPreview({lat,lng,polygon}:{lat:string;lng:string;polygon:string}){
 if(!lat||!lng||Math.abs(Number(lat))>90||Math.abs(Number(lng))>180)return null;
 const y=Number(lat),x=Number(lng),scale=111195*Math.cos(y*Math.PI/180);
 if(!Number.isFinite(y)||!Number.isFinite(x)||scale<1000)return null;
 const metresPerPixel=500;
 let vertices:{lat:number;lng:number}[]=[];
 try{
  const parsed=z.array(z.object({lat:z.number(),lng:z.number()})).safeParse(JSON.parse(polygon||'[]'));
  if(parsed.success)vertices=parsed.data;
 }catch{/* Incomplete polygon remains unplotted. */}
 const points=vertices.map(p=>`${180+(p.lng-x)*scale/metresPerPixel},${120-(p.lat-y)*111195/metresPerPixel}`).join(' ');
 return <figure><svg viewBox="0 0 360 240" role="img" aria-label="Proposed reference point and 40 kilometre catchment schematic" className="w-full max-w-md border">
 <rect width="360" height="240" fill="#e2e8f0"/>
 {Array.from({length:13},(_,i)=><path key={i} d={`M ${i*30} 0 V 240`} stroke="#94a3b8"/>)}
 {Array.from({length:9},(_,i)=><path key={i} d={`M 0 ${i*30} H 360`} stroke="#94a3b8"/>)}
 <circle cx="180" cy="120" r="80" stroke="#1d4ed8" strokeWidth="2" fill="#dbeafe" fillOpacity=".5"/>
 {vertices.length>=3&&<polygon points={points} fill="none" stroke="#334155" strokeWidth="2"/>}
 <circle cx="180" cy="120" r="4" fill="#1d4ed8"/></svg>
 <figcaption className="text-sm">Proposed 40 km reference radius and polygon, where provided. Coordinate schematic.</figcaption></figure>;
}
