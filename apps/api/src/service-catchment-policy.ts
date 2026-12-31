import { z } from 'zod';
import { ApiError } from './errors.js';

const decimal = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);
export const pointSchema = z.object({ lat:z.number().min(-90).max(90), lng:z.number().min(-180).max(180) }).strict();
export const locationSchema = z.object({
  address:z.string().trim().min(1).max(500), point:pointSchema.nullable(),
  source:z.enum(['geocoder','customer-pin','manual']), capturedAt:z.iso.datetime({offset:true}),
  confidence:z.enum(['verified','uncertain']), evidence:z.string().trim().min(1).max(500).nullable(),
}).strict();
const intervalSchema=z.object({startMinute:z.number().int().min(0).max(1439),endMinute:z.number().int().min(1).max(1440)}).strict();
function disjoint(intervals:{startMinute:number;endMinute:number}[]){
  const ordered=[...intervals].sort((a,b)=>a.startMinute-b.startMinute);
  return ordered.every((v,i)=>v.endMinute>v.startMinute&&(!i||ordered[i-1]!.endMinute<=v.startMinute));
}
export const operatingHoursSchema=z.object({
  timeZone:z.string().min(1).max(80),
  weekly:z.array(intervalSchema.extend({day:z.number().int().min(0).max(6)})).min(1).max(70),
  exceptions:z.array(z.object({date:z.iso.date(),intervals:z.array(intervalSchema).max(10)}).strict()).max(366)
}).strict().superRefine((h,c)=>{
  try { new Intl.DateTimeFormat('en',{timeZone:h.timeZone}); } catch { c.addIssue({code:'custom',message:'Invalid time zone.'}); }
  if(Array.from({length:7},(_,day)=>day).some(day=>!disjoint(h.weekly.filter(v=>v.day===day)))||
    h.exceptions.some(e=>!disjoint(e.intervals))||new Set(h.exceptions.map(e=>e.date)).size!==h.exceptions.length)
    c.addIssue({code:'custom',message:'Operating intervals must be valid and non-overlapping.'});
});
export type OperatingHours=z.infer<typeof operatingHoursSchema>;
/** Missing schedules fail closed. Exceptions replace the entire local date. */
export function isCatchmentOperatingOpen(hours:OperatingHours|undefined,at:Date):boolean{
  if(!hours||!Number.isFinite(at.getTime()))return false;
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:hours.timeZone,weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at);
  const part=(type:string)=>parts.find(p=>p.type===type)?.value??'';
  const date=part('year')+'-'+part('month')+'-'+part('day');
  const day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(part('weekday'));
  const minute=Number(part('hour'))*60+Number(part('minute'));
  const intervals=hours.exceptions.find(e=>e.date===date)?.intervals??hours.weekly.filter(v=>v.day===day);
  return intervals.some(v=>minute>=v.startMinute&&minute<v.endMinute);
}
export const catchmentPolicySchema = z.object({
  reference:pointSchema, method:z.enum(['radial','road']), boundary:z.enum(['inclusive','exclusive','review']),
  radiusMetres:z.literal(40000), polygon:z.array(pointSchema).min(3).nullable(),
  boundaryToleranceMetres:z.number().int().nonnegative(),
  effectiveFrom:z.iso.datetime({offset:true}), effectiveUntil:z.iso.datetime({offset:true}).nullable(),
  operatingTerms:z.string().trim().min(1).max(1000),
  operatingHours:operatingHoursSchema.optional(),
}).strict().refine(p=>!p.effectiveUntil||Date.parse(p.effectiveUntil)>Date.parse(p.effectiveFrom),'Invalid effective period.')
  .refine(p=>!p.polygon||validPolygon(p.reference,p.polygon),'Use a simple, non-degenerate boundary within the reference radius.');
export type CatchmentPolicy = z.infer<typeof catchmentPolicySchema>;
export type Location = z.infer<typeof locationSchema>;
export const serviceKindSchema = z.enum(['roadside','home','workplace','mobile-service','mobile-repair','recovery']);
export type ServiceKind = z.infer<typeof serviceKindSchema>;
export type Zone = 'inside'|'outside'|'review';

function radialMetres(a:z.infer<typeof pointSchema>,b:z.infer<typeof pointSchema>) {
  const rad=(v:number)=>v*Math.PI/180;
  const h=Math.sin(rad(b.lat-a.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(b.lng-a.lng)/2)**2;
  return 6371000*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
function validPolygon(reference:z.infer<typeof pointSchema>,v:z.infer<typeof pointSchema>[]) {
  if(v.some(p=>radialMetres(reference,p)>40000)||new Set(v.map(p=>p.lat+','+p.lng)).size!==v.length)return false;
  const cross=(a:typeof reference,b:typeof reference,c:typeof reference)=>(b.lng-a.lng)*(c.lat-a.lat)-(b.lat-a.lat)*(c.lng-a.lng);
  let area=0;
  for(let i=0;i<v.length;i++){
    const a=v[i]!,b=v[(i+1)%v.length]!;
    area+=a.lng*b.lat-b.lng*a.lat;
    for(let j=i+1;j<v.length;j++){
      if(j===i+1||(i===0&&j===v.length-1))continue;
      const c=v[j]!,d=v[(j+1)%v.length]!;
      if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0&&
        Math.max(Math.min(a.lat,b.lat),Math.min(c.lat,d.lat))<=Math.min(Math.max(a.lat,b.lat),Math.max(c.lat,d.lat))&&
        Math.max(Math.min(a.lng,b.lng),Math.min(c.lng,d.lng))<=Math.min(Math.max(a.lng,b.lng),Math.max(c.lng,d.lng)))return false;
    }
  }
  return Math.abs(area)>1e-12;
}
// Local planar polygon test. Boundary distance uses a local metric approximation.
function polygonZone(p:z.infer<typeof pointSchema>, vertices:z.infer<typeof pointSchema>[], tolerance:number, boundary:CatchmentPolicy['boundary']):Zone {
  let inside=false, nearest=Infinity;
  const scale=111195, xscale=scale*Math.cos(p.lat*Math.PI/180);
  for(let i=0,j=vertices.length-1;i<vertices.length;j=i++){
    const a=vertices[j]!, b=vertices[i]!;
    if((a.lat>p.lat)!==(b.lat>p.lat) && p.lng<(b.lng-a.lng)*(p.lat-a.lat)/(b.lat-a.lat)+a.lng) inside=!inside;
    const ax=(a.lng-p.lng)*xscale, ay=(a.lat-p.lat)*scale, bx=(b.lng-p.lng)*xscale, by=(b.lat-p.lat)*scale;
    const dx=bx-ax,dy=by-ay, t=Math.max(0,Math.min(1, -(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));
    nearest=Math.min(nearest,Math.hypot(ax+t*dx,ay+t*dy));
  }
  if(nearest<0.000001)return boundary==='review'?'review':boundary==='inclusive'?'inside':'outside';
  if(nearest<=tolerance) return 'review';
  return inside?'inside':'outside';
}
/** Road metres must come from a trusted server route or an approved manual measurement. */
export function classifyLocation(policy:CatchmentPolicy, location:Location, roadMetres:number|null=null):Zone {
  if(!location.point||location.confidence!=='verified'||!location.evidence) return 'review';
  const distance=policy.method==='radial'?radialMetres(policy.reference,location.point):roadMetres;
  if(distance===null||!Number.isFinite(distance)||distance<0) return 'review';
  const delta=distance-policy.radiusMetres;
  if(Math.abs(delta)<=policy.boundaryToleranceMetres) {
    if(policy.boundary==='review'||delta!==0) return 'review';
    if(policy.polygon && polygonZone(location.point,policy.polygon,policy.boundaryToleranceMetres,policy.boundary)==='outside') return 'outside';
    return policy.boundary==='inclusive'?'inside':'outside';
  }
  const radial:Zone=delta<0?'inside':'outside';
  if(radial==='outside'||!policy.polygon) return radial;
  return polygonZone(location.point,policy.polygon,policy.boundaryToleranceMetres,policy.boundary);
}
export function eligibility(input:{
  kind:ServiceKind; pickup:Zone; destination:Zone; verifiedAccraAccount:boolean;
  destinationAgreed:boolean;
}) {
  if(input.pickup==='review'||(input.kind==='recovery'&&input.destination==='review'))
    return {classification:'manual-review',reason:'Location needs dispatch review.'} as const;
  if(input.pickup==='inside'&&(input.kind!=='recovery'||input.destination==='inside'))
    return {classification:'local',reason:'Within the approved service area. Entitlement is checked separately.'} as const;
  if(input.kind==='recovery'&&input.pickup==='outside'&&input.destination==='inside'&&input.verifiedAccraAccount&&input.destinationAgreed)
    return {classification:'inbound-exception',reason:'Inbound recovery requires availability, safety review and the approved premium.'} as const;
  return {classification:'ineligible',reason:'This journey is outside the approved service area or inbound exception.'} as const;
}

export const tariffSchema=z.object({
  currency:z.literal('GHS'), service:serviceKindSchema, vehicleClass:z.string().min(1).max(80),
  equipmentClass:z.string().min(1).max(80), payerAccountId:z.uuid().nullable(),
  effectiveFrom:z.iso.datetime({offset:true}), effectiveUntil:z.iso.datetime({offset:true}).nullable(),
  validMinutes:z.number().int().positive().max(10080),
  baseMinor:decimal, perKmMinor:decimal,
  legs:z.array(z.enum(['base-pickup','loaded','return'])).min(1).max(3),
  inboundPremium:z.object({kind:z.enum(['fixed','percent']),value:decimal}).strict().nullable(),
  timePremiums:z.array(z.object({id:z.string().min(1),days:z.array(z.number().int().min(0).max(6)).min(1),
    startMinute:z.number().int().min(0).max(1439),endMinute:z.number().int().min(1).max(1440),
    holiday:z.boolean(),kind:z.enum(['fixed','percent']),value:decimal}).strict()).max(20),
  timeZone:z.string().min(1).max(80), premiumBasis:z.literal('base-and-mileage'),
  stacking:z.enum(['all','single']), extras:z.record(z.string().min(1),decimal),
  taxBps:decimal.nullable(), rounding:z.literal('half-up-minor'),
}).strict().superRefine((t,c)=>{
  if(new Set(t.legs).size!==t.legs.length||new Set(t.timePremiums.map(p=>p.id)).size!==t.timePremiums.length||t.timePremiums.some(p=>p.id==='inbound'))
    c.addIssue({code:'custom',message:'Duplicate legs or premiums.'});
  if(t.timePremiums.some(p=>p.endMinute<=p.startMinute)) c.addIssue({code:'custom',message:'Time bands must end after they start.'});
  if(t.effectiveUntil&&Date.parse(t.effectiveUntil)<=Date.parse(t.effectiveFrom)) c.addIssue({code:'custom',message:'Invalid effective period.'});
  try { new Intl.DateTimeFormat('en',{timeZone:t.timeZone}); } catch { c.addIssue({code:'custom',message:'Invalid time zone.'}); }
  if(t.taxBps!==null&&BigInt(t.taxBps)>10000n) c.addIssue({code:'custom',message:'Invalid tax basis points.'});
});
export type Tariff=z.infer<typeof tariffSchema>;
export const journeyLegSchema=z.object({
  kind:z.enum(['base-pickup','loaded','return']), from:pointSchema,to:pointSchema,
  metres:decimal, source:z.enum(['road-route','approved-manual']), evidence:z.string().min(1).max(500),
}).strict();
export type JourneyLeg=z.infer<typeof journeyLegSchema>;
const round=(n:bigint,d:bigint)=>(n+d/2n)/d;
/** All inputs are server-owned approved snapshots, never client prices or distances. */
export function calculateQuote(input:{
  tariff:Tariff; legs:JourneyLeg[]; inbound:boolean; at:Date; holiday:boolean|null;
  benefitMinor:string; benefitReference:string|null; extras:string[];
}) {
  const t=tariffSchema.parse(input.tariff);
  const at=input.at.getTime();
  if(!Number.isFinite(at)||at<Date.parse(t.effectiveFrom)||(t.effectiveUntil&&at>=Date.parse(t.effectiveUntil)))
    throw new ApiError(409,'TARIFF_INACTIVE','An effective approved tariff is required.');
  const legs=z.array(journeyLegSchema).parse(input.legs);
  if(new Set(legs.map(l=>l.kind)).size!==legs.length||legs.length!==t.legs.length||legs.some(l=>!t.legs.includes(l.kind)))
    throw new ApiError(409,'INVALID_LEGS','Provide each approved billable leg exactly once.');
  if(new Set(input.extras).size!==input.extras.length) throw new ApiError(409,'DUPLICATE_EXTRA','Duplicate additional charge.');
  const lines:{code:string;amountMinor:string}[]=[];
  const add=(code:string,n:bigint)=>lines.push({code,amountMinor:n.toString()});
  const base=BigInt(t.baseMinor);
  add('base',base);
  let mileage=0n;
  for(const l of legs){const amount=round(BigInt(l.metres)*BigInt(t.perKmMinor),1000n);mileage+=amount;add('leg:'+l.kind,amount);}
  const basis=base+mileage;
  const premiums:{id:string;kind:'fixed'|'percent';value:string}[]=[];
  if(input.inbound){
    if(!t.inboundPremium) throw new ApiError(409,'PREMIUM_REQUIRED','An approved inbound premium is required.');
    premiums.push({id:'inbound',...t.inboundPremium});
  }
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:t.timeZone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(input.at);
  const part=(type:string)=>parts.find(p=>p.type===type)?.value??'';
  const day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(part('weekday'));
  const minute=Number(part('hour'))*60+Number(part('minute'));
  if(input.holiday===null&&t.timePremiums.some(p=>p.holiday)) throw new ApiError(409,'CALENDAR_REVIEW','Approved holiday calendar required.');
  for(const p of t.timePremiums) if(p.days.includes(day)&&minute>=p.startMinute&&minute<p.endMinute&&(!p.holiday||input.holiday)) premiums.push(p);
  if(t.stacking==='single'&&premiums.length>1) throw new ApiError(409,'PREMIUM_OVERLAP','Applicable premiums require review.');
  for(const p of premiums) add('premium:'+p.id,p.kind==='fixed'?BigInt(p.value):round(basis*BigInt(p.value),10000n));
  for(const code of input.extras){
    if(!Object.hasOwn(t.extras,code)) throw new ApiError(409,'EXTRA_NOT_APPROVED','Additional charge is not approved.');
    add('extra:'+code,BigInt(t.extras[code]!));
  }
  let subtotal=lines.reduce((n,l)=>n+BigInt(l.amountMinor),0n);
  const benefit=BigInt(decimal.parse(input.benefitMinor));
  if(benefit>subtotal||(benefit>0n&&!input.benefitReference)) throw new ApiError(409,'INVALID_BENEFIT','A valid approved benefit is required.');
  if(benefit){add('benefit',-benefit);subtotal-=benefit;}
  const tax=t.taxBps===null?0n:round(subtotal*BigInt(t.taxBps),10000n);
  if(t.taxBps!==null) add('tax',tax);
  return {currency:'GHS' as const,lines,totalMinor:(subtotal+tax).toString(),
    validUntil:new Date(Math.min(at+t.validMinutes*60000,t.effectiveUntil?Date.parse(t.effectiveUntil):Infinity)).toISOString()};
}
