import { formatCurrencyMinorUnits } from './formatting';

const uuidPattern=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export const isInternalId=(value:unknown):value is string=>typeof value==='string'&&uuidPattern.test(value.trim());
export function recordedMoney(value:unknown,currency:unknown):string {
 if(typeof value!=='string'||typeof currency!=='string')return 'Amount unavailable';
 try {
  const negative=value.startsWith('-'),amount=negative?value.slice(1):value;
  return (negative?'−':'')+formatCurrencyMinorUnits(amount,currency);
 } catch {return 'Amount unavailable';}
}
export function readableField(key:string) {
 const words=key.replace(/_/g,' ').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/\bminor\b/gi,'').trim();
 return words?words[0]!.toUpperCase()+words.slice(1):'Details';
}
/** Render review projections without exposing transport identifiers or raw JSON. */
export function RecordSummary({value,currency}:{value:unknown;currency?:string|undefined}) {
 if(Array.isArray(value))return <ul className="space-y-2">{value.map((v,i)=><li key={i}><RecordSummary value={v} currency={currency}/></li>)}</ul>;
 if(value&&typeof value==='object') {
  const obj=value as Record<string,unknown>;
  const code=typeof obj.currency==='string'?obj.currency:typeof obj.currency_code==='string'?obj.currency_code:currency;
  const entries=Object.entries(obj).filter(([key,v])=>{
   const normalized=key.replace(/_/g,' ').replace(/([a-z0-9])([A-Z])/g,'$1 $2');
   return !/(^| )(id|ids|by|snapshot hash|command key)$/i.test(normalized)&&!isInternalId(v)&&v!=null;
  });
  return entries.length?<dl className="grid gap-2 sm:grid-cols-2">{entries.map(([key,v])=><div key={key} className="min-w-0">
   <dt className="text-sm text-zinc-600">{readableField(key)}</dt>
   <dd className="break-words">{/(minor)$/i.test(key)?recordedMoney(v,code):<RecordSummary value={v} currency={code}/>}</dd>
  </div>)}</dl>:<span className="text-sm text-zinc-600">No displayable details</span>;
 }
 if(isInternalId(value))return <span>Reference unavailable</span>;
 return <span>{value==null?'Not recorded':String(value)}</span>;
}
