import { useEffect,useState } from 'react';

const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
type Window={startMinute:number;endMinute:number};
export type Hours={timeZone:string;weekly:(Window&{day:number})[];exceptions:{date:string;intervals:Window[]}[]};
const time=(n:number)=>Number.isInteger(n)&&n>=0&&n<1440?String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'):'';
const minute=(s:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):-1;
function WindowFields({value,onChange,onRemove}:{value:Window;onChange:(v:Window)=>void;onRemove:()=>void}){
 return <div className="flex flex-wrap gap-2 items-end">
 <label>Start<input type="time" required value={time(value.startMinute)} onChange={e=>onChange({...value,startMinute:minute(e.target.value)})}/></label>
 <label>End<input type="time" required={value.endMinute!==1440} disabled={value.endMinute===1440} value={time(value.endMinute)} onChange={e=>onChange({...value,endMinute:minute(e.target.value)})}/></label>
 <label><input type="checkbox" checked={value.endMinute===1440} onChange={e=>onChange({...value,endMinute:e.target.checked?1440:-1})}/> Ends at midnight</label>
 <button type="button" onClick={onRemove}>Remove window</button></div>;
}
export function OperatingHoursEditor({value,onChange}:{value:Hours;onChange:(h:Hours)=>void}){
 const [day,setDay]=useState(1);
 return <fieldset className="space-y-3"><legend>Proposed operating hours</legend>
 <p>Only these windows permit dispatch. Days without windows are closed. Split overnight hours at midnight. Date exceptions replace the weekly schedule.</p>
 <label>Time zone<input required value={value.timeZone} onChange={e=>onChange({...value,timeZone:e.target.value})}/></label>
 {value.weekly.map((w,i)=><div key={i}><strong>{days[w.day]}</strong><WindowFields value={w}
  onChange={v=>onChange({...value,weekly:value.weekly.map((x,j)=>j===i?{...v,day:w.day}:x)})}
  onRemove={()=>onChange({...value,weekly:value.weekly.filter((_,j)=>j!==i)})}/></div>)}
 <label>Day<select value={day} onChange={e=>setDay(Number(e.target.value))}>{days.map((d,i)=><option key={d} value={i}>{d}</option>)}</select></label>
 <button type="button" onClick={()=>onChange({...value,weekly:[...value.weekly,{day,startMinute:-1,endMinute:-1}]})}>Add weekly window</button>
 {value.exceptions.map((ex,i)=><fieldset key={i}><legend>Date exception</legend>
 <label>Date<input type="date" required value={ex.date} onChange={e=>onChange({...value,exceptions:value.exceptions.map((x,j)=>j===i?{...x,date:e.target.value}:x)})}/></label>
 <p>No windows means closed on this date.</p>
 {ex.intervals.map((w,k)=><WindowFields key={k} value={w} onChange={v=>onChange({...value,exceptions:value.exceptions.map((x,j)=>j===i?{...x,intervals:x.intervals.map((a,b)=>b===k?v:a)}:x)})}
 onRemove={()=>onChange({...value,exceptions:value.exceptions.map((x,j)=>j===i?{...x,intervals:x.intervals.filter((_,b)=>b!==k)}:x)})}/>)}
 <button type="button" onClick={()=>onChange({...value,exceptions:value.exceptions.map((x,j)=>j===i?{...x,intervals:[...x.intervals,{startMinute:-1,endMinute:-1}]}:x)})}>Add exception window</button>
 <button type="button" onClick={()=>onChange({...value,exceptions:value.exceptions.filter((_,j)=>i!==j)})}>Remove exception</button></fieldset>)}
 <button type="button" onClick={()=>onChange({...value,exceptions:[...value.exceptions,{date:'',intervals:[]}]})}>Add date exception</button>
 </fieldset>;
}
const hundredths=(s:string)=>/^(0|[1-9]\d{0,12})(\.\d{1,2})?$/.test(s)?(BigInt(s.split('.')[0]!)*100n+BigInt((s.split('.')[1]??'').padEnd(2,'0'))).toString():null;
const display=(s:unknown)=>typeof s==='string'?(Number(s)/100).toFixed(2):'';
const kinds=['roadside','home','workplace','mobile-service','mobile-repair','recovery'];
const legs=['base-pickup','loaded','return'];
type Premium={id:string;days:number[];startMinute:number;endMinute:number;holiday:boolean;kind:string;value:string};
type Extra={code:string;amount:string};
export function TariffEditor({initial,draft,onChange,onDraft}:{initial?:Record<string,unknown>;draft?:Record<string,unknown>;onChange:(s:string)=>void;onDraft:(v:Record<string,unknown>)=>void}){
 const p=initial??{};
 const [v,setV]=useState<Record<string,string>>(()=>draft?.v as Record<string,string>??({
  service:String(p.service??''),vehicleClass:String(p.vehicleClass??''),equipmentClass:String(p.equipmentClass??''),
  payerAccountId:String(p.payerAccountId??''),from:String(p.effectiveFrom??''),until:String(p.effectiveUntil??''),
  minutes:String(p.validMinutes??''),base:display(p.baseMinor),perKm:display(p.perKmMinor),timeZone:String(p.timeZone??'Africa/Accra'),
  inboundKind:(p.inboundPremium as {kind:string}|null)?.kind??'',inboundValue:display((p.inboundPremium as {value:string}|null)?.value),
  taxMode:p.taxBps===null?'none':p.taxBps===undefined?'':'rate',tax:display(p.taxBps),stacking:String(p.stacking??''),reason:''
 }));
 const [selected,setSelected]=useState<string[]>(()=>draft?.selected as string[]??(Array.isArray(p.legs)?p.legs as string[]:[]));
 const [bands,setBands]=useState<Premium[]>(()=>draft?.bands as Premium[]??(Array.isArray(p.timePremiums)?(p.timePremiums as Premium[]).map(x=>({...x,value:display(x.value)})):[]));
 const [extras,setExtras]=useState<Extra[]>(()=>draft?.extras as Extra[]??Object.entries((p.extras??{}) as Record<string,string>).map(([code,amount])=>({code,amount:display(amount)})));
 useEffect(()=>{onDraft({v,selected,bands,extras});},[v,selected,bands,extras,onDraft]);
 useEffect(()=>{
  const base=hundredths(v.base??''),per=hundredths(v.perKm??''),tax=hundredths(v.tax??''),inbound=hundredths(v.inboundValue??'');
  if(!v.service||!v.vehicleClass||!v.equipmentClass||!v.from||!v.reason||!v.minutes||!base||!per||!selected.length||
    !v.timeZone||!v.stacking||!v.taxMode||(v.taxMode==='rate'&&!tax)||(v.inboundKind&&!inbound)||
    bands.some(b=>!b.id||!b.days.length||b.startMinute<0||b.endMinute<=b.startMinute||!hundredths(b.value))||
    extras.some(e=>!e.code||!hundredths(e.amount))||new Set(extras.map(e=>e.code)).size!==extras.length){onChange('');return;}
  onChange(JSON.stringify({kind:'tariff',reason:v.reason,payload:{currency:'GHS',service:v.service,vehicleClass:v.vehicleClass,
   equipmentClass:v.equipmentClass,payerAccountId:v.payerAccountId||null,effectiveFrom:v.from,effectiveUntil:v.until||null,
   validMinutes:Number(v.minutes),baseMinor:base,perKmMinor:per,legs:selected,
   inboundPremium:v.inboundKind?{kind:v.inboundKind,value:inbound}:null,
   timePremiums:bands.map(b=>({...b,value:hundredths(b.value)})),timeZone:v.timeZone,premiumBasis:'base-and-mileage',
   stacking:v.stacking,extras:Object.fromEntries(extras.map(e=>[e.code,hundredths(e.amount)])),
   taxBps:v.taxMode==='rate'?tax:null,rounding:'half-up-minor'}}));
 },[v,selected,bands,extras,onChange]);
 const set=(k:string,value:string)=>setV(old=>({...old,[k]:value}));
 const field=(k:string,label:string,type='text',required=true)=><label>{label}<input required={required} type={type} value={v[k]??''} onChange={e=>set(k,e.target.value)}/></label>;
 const select=(k:string,label:string,options:string[])=><label>{label}<select required value={v[k]??''} onChange={e=>set(k,e.target.value)}><option value="">Choose</option>{options.map(x=><option key={x} value={x}>{x}</option>)}</select></label>;
 const band=(i:number,change:Partial<Premium>)=>setBands(old=>old.map((b,j)=>i===j?{...b,...change}:b));
 return <fieldset className="space-y-3"><legend>Proposed GHS tariff</legend>
 <p>Enter Finance-approved values for review. No amounts are supplied automatically. Blank payer means customer tariff.</p>
 {select('service','Service',kinds)}{field('vehicleClass','Vehicle class')}{field('equipmentClass','Equipment class')}
 {field('payerAccountId','Insurer account ID, if applicable','text',false)}
 {field('from','Effective from (ISO date with offset)')}{field('until','Effective until (ISO date with offset)','text',false)}
 {field('minutes','Quote validity in minutes','number')}{field('base','Base charge (GHS)')}{field('perKm','Per kilometre (GHS)')}
 <fieldset><legend>Billable road legs</legend>{legs.map(l=><label key={l}><input type="checkbox" checked={selected.includes(l)} onChange={e=>setSelected(old=>e.target.checked?[...old,l]:old.filter(x=>x!==l))}/> {l}</label>)}</fieldset>
 <label>Inbound premium<select value={v.inboundKind??''} onChange={e=>set('inboundKind',e.target.value)}><option value="">None</option><option value="fixed">Fixed GHS</option><option value="percent">Percent</option></select></label>
 {v.inboundKind&&field('inboundValue','Inbound premium amount')}
 {field('timeZone','Time zone')}{select('stacking','Premium overlap',['all','single'])}
 {bands.map((b,i)=><fieldset key={i}><legend>Time premium</legend>
 <label>Code<input required value={b.id} onChange={e=>band(i,{id:e.target.value})}/></label>
 {days.map((d,n)=><label key={d}><input type="checkbox" checked={b.days.includes(n)} onChange={e=>band(i,{days:e.target.checked?[...b.days,n]:b.days.filter(x=>x!==n)})}/> {d}</label>)}
 <WindowFields value={b} onChange={w=>band(i,w)} onRemove={()=>setBands(old=>old.filter((_,j)=>i!==j))}/>
 <label><input type="checkbox" checked={b.holiday} onChange={e=>band(i,{holiday:e.target.checked})}/> Holiday only</label>
 <label>Kind<select value={b.kind} onChange={e=>band(i,{kind:e.target.value})}><option value="fixed">Fixed GHS</option><option value="percent">Percent</option></select></label>
 <label>Amount<input required value={b.value} onChange={e=>band(i,{value:e.target.value})}/></label></fieldset>)}
 <button type="button" onClick={()=>setBands(old=>[...old,{id:'',days:[],startMinute:-1,endMinute:-1,holiday:false,kind:'fixed',value:''}])}>Add time premium</button>
 {extras.map((x,i)=><div key={i}><label>Extra code<input required value={x.code} onChange={e=>setExtras(old=>old.map((a,j)=>i===j?{...a,code:e.target.value}:a))}/></label>
 <label>Amount (GHS)<input required value={x.amount} onChange={e=>setExtras(old=>old.map((a,j)=>i===j?{...a,amount:e.target.value}:a))}/></label>
 <button type="button" onClick={()=>setExtras(old=>old.filter((_,j)=>i!==j))}>Remove extra</button></div>)}
 <button type="button" onClick={()=>setExtras(old=>[...old,{code:'',amount:''}])}>Add extra</button>
 {select('taxMode','Tax treatment',['none','rate'])}{v.taxMode==='rate'&&field('tax','Tax percent')}
 <p>Rounding uses half-up to the nearest pesewa.</p>{field('reason','Proposal reason')}
 </fieldset>;
}
