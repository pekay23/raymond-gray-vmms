import {useEffect,useState} from 'react';
import {z} from 'zod';

const services=['roadside','home','workplace','mobile-service','mobile-repair','recovery'] as const;
const kinds=['base-pickup','loaded','return'] as const;
const uuid=z.uuid();
const text=z.string().trim().min(1);
const instant=z.iso.datetime({offset:true});
const coordinate=z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)});
const leg=z.object({kind:z.enum(kinds),from:coordinate,to:coordinate,metres:z.string().regex(/^(0|[1-9][0-9]{0,14})$/),
 source:z.enum(['road-route','approved-manual']),evidence:text});
export type AdminAction='accounts'|'memberships'|'manual-routes'|'insurer-access'|'accounts/revoke'|'memberships/revoke'|'insurer-access/revoke'|'v2-review';
const schemas={
 accounts:z.object({partyId:uuid,vehicleId:uuid,registeredAddress:text,accraBased:z.boolean(),evidenceId:uuid,reason:text}),
 memberships:z.object({accountId:uuid,packageReference:text,services:z.array(z.enum(services)).min(1),
  benefitMinor:z.string().regex(/^(0|[1-9][0-9]{0,14})$/),allowedUses:z.number().int().min(0).max(100000),
  effectiveFrom:instant,effectiveUntil:instant,evidenceId:uuid,reason:text}),
 'manual-routes':z.object({from:coordinate,to:coordinate,metres:z.number().int().min(0).max(100000000),evidenceId:uuid,reason:text}),
 'insurer-access':z.object({actorId:uuid,partyId:uuid,vehicleId:uuid,evidenceId:uuid,reason:text}),
 'accounts/revoke':z.object({reason:text}),'memberships/revoke':z.object({reason:text}),
 'insurer-access/revoke':z.object({reason:text}),
 'v2-review':z.object({revision:z.number().int().positive(),evidenceId:uuid,reason:text})
};
export function buildCatchmentAdmin(action:AdminAction,v:Record<string,string>,selected:string[]){
 const point=(prefix:string)=>({lat:v[prefix+'Lat']===''?NaN:Number(v[prefix+'Lat']??NaN),lng:v[prefix+'Lng']===''?NaN:Number(v[prefix+'Lng']??NaN)});
 const number=(key:string)=>v[key]===undefined||v[key]===''?NaN:Number(v[key]);
 const common={reason:v.reason??'',evidenceId:v.evidenceId??''};
 let value:unknown;
 switch(action){
 case 'accounts':value={...common,partyId:v.partyId,vehicleId:v.vehicleId,registeredAddress:v.registeredAddress,accraBased:v.accraBased==='yes'};break;
 case 'memberships':value={...common,accountId:v.accountId,packageReference:v.packageReference,services:selected,
  benefitMinor:v.benefitMinor,allowedUses:number('allowedUses'),effectiveFrom:v.effectiveFrom,effectiveUntil:v.effectiveUntil};break;
 case 'manual-routes':value={...common,from:point('from'),to:point('to'),metres:number('metres')};break;
 case 'insurer-access':value={...common,actorId:v.actorId,partyId:v.partyId,vehicleId:v.vehicleId};break;
 case 'v2-review':value={...common,revision:number('revision')};break;
 default:value={reason:common.reason};
 }
 if(action==='accounts'&&!['yes','no'].includes(v.accraBased??''))return null;
 if(action==='memberships'&&(new Set(selected).size!==selected.length||
  !Number.isFinite(Date.parse(v.effectiveFrom??''))||Date.parse(v.effectiveUntil??'')<=Date.parse(v.effectiveFrom??'')))return null;
 const result=schemas[action].safeParse(value);
 return result.success?result.data:null;
}

export function CatchmentAdminFields({action,onChange}:{action:AdminAction;onChange:(v:unknown|null)=>void}){
 const [values,setValues]=useState<Record<string,string>>({}),[selected,setSelected]=useState<string[]>([]);
 useEffect(()=>{onChange(buildCatchmentAdmin(action,values,selected));},[action,values,selected,onChange]);
 const update=(key:string,value:string)=>setValues(old=>({...old,[key]:value}));
 const field=(key:string,label:string,type='text',min?:number,max?:number)=><label key={key}>{label}
 <input required type={type} min={min} max={max} step={type==='number'?'any':undefined} value={values[key]??''} onChange={e=>update(key,e.target.value)}/></label>;
 const point=(key:string,label:string)=><fieldset className="space-y-2"><legend>{label}</legend>
 {field(key+'Lat','Latitude','number',-90,90)}{field(key+'Lng','Longitude','number',-180,180)}</fieldset>;
 return <>
 {action==='accounts'&&<>{field('partyId','Canonical customer party ID')}{field('vehicleId','Canonical vehicle ID')}
 {field('registeredAddress','Verified registered address')}
 <label>Verified Accra-based account<select required value={values.accraBased??''} onChange={e=>update('accraBased',e.target.value)}>
 <option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select></label></>}
 {action==='memberships'&&<>{field('accountId','Verified account ID')}{field('packageReference','Approved package reference')}
 <fieldset><legend>Included services</legend>{services.map(s=><label key={s}><input type="checkbox" checked={selected.includes(s)}
 onChange={e=>setSelected(old=>e.target.checked?[...old,s]:old.filter(x=>x!==s))}/> {s.replaceAll('-',' ')}</label>)}</fieldset>
 {field('benefitMinor','Approved benefit in pesewas')}{field('allowedUses','Allowed uses','number',0,100000)}
 {field('effectiveFrom','Effective from, ISO time with offset')}{field('effectiveUntil','Effective until, ISO time with offset')}</>}
 {action==='manual-routes'&&<>{point('from','Route origin')}{point('to','Route destination')}{field('metres','Documented road metres','number',0,100000000)}</>}
 {action==='insurer-access'&&<>{field('actorId','Insurer actor ID')}{field('partyId','Insured party ID')}{field('vehicleId','Insured vehicle ID')}</>}
 {action==='v2-review'&&field('revision','Request revision','number',1)}
 {!action.endsWith('/revoke')&&field('evidenceId','Accepted evidence ID')}
 {field('reason','Reason')}
 </>;
}

type PointFields={lat:string;lng:string};
type LegFields={kind:string;from:PointFields;to:PointFields;metres:string;source:string;evidence:string};
export function buildJourneyLegs(rows:LegFields[]){
 if(!rows.length||rows.length>3||new Set(rows.map(r=>r.kind)).size!==rows.length)return null;
 const point=(p:PointFields)=>({lat:p.lat===''?NaN:Number(p.lat),lng:p.lng===''?NaN:Number(p.lng)});
 const result=z.array(leg).safeParse(rows.map(r=>({...r,from:point(r.from),to:point(r.to)})));
 return result.success?result.data:null;
}
export function JourneyLegEditor({onChange}:{onChange:(v:string)=>void}){
 const [rows,setRows]=useState<LegFields[]>([]);
 useEffect(()=>{const result=buildJourneyLegs(rows);onChange(result?JSON.stringify(result):'');},[rows,onChange]);
 const update=(i:number,change:Partial<LegFields>)=>setRows(old=>old.map((r,j)=>i===j?{...r,...change}:r));
 const add=()=>setRows(old=>[...old,{kind:'',from:{lat:'',lng:''},to:{lat:'',lng:''},metres:'',source:'',evidence:''}]);
 return <fieldset className="space-y-3"><legend>Journey legs</legend>
 <p>Enter each approved billable road leg once. Record the road evidence or approved manual route ID.</p>
 {rows.map((r,i)=><fieldset key={i} className="space-y-2"><legend>Leg {i+1}</legend>
 <label>Leg type<select required value={r.kind} onChange={e=>update(i,{kind:e.target.value})}><option value="">Choose</option>
 {kinds.map(k=><option key={k} value={k}>{k.replaceAll('-',' ')}</option>)}</select></label>
 {(['from','to'] as const).map(side=><fieldset key={side}><legend>{side==='from'?'Origin':'Destination'}</legend>
 {(['lat','lng'] as const).map(axis=><label key={axis}>{axis==='lat'?'Latitude':'Longitude'}<input required type="number" step="any"
 min={axis==='lat'?-90:-180} max={axis==='lat'?90:180} value={r[side][axis]}
 onChange={e=>update(i,{[side]:{...r[side],[axis]:e.target.value}})}/></label>)}</fieldset>)}
 <label>Road metres<input required type="text" inputMode="numeric" value={r.metres} onChange={e=>update(i,{metres:e.target.value})}/></label>
 <label>Distance source<select required value={r.source} onChange={e=>update(i,{source:e.target.value})}>
 <option value="">Choose</option><option value="road-route">Road route</option><option value="approved-manual">Approved manual route</option></select></label>
 <label>Route evidence<input required value={r.evidence} onChange={e=>update(i,{evidence:e.target.value})}/></label>
 <button type="button" onClick={()=>setRows(old=>old.filter((_,j)=>i!==j))}>Remove leg</button></fieldset>)}
 <button type="button" disabled={rows.length>=3} onClick={add}>Add journey leg</button></fieldset>;
}
