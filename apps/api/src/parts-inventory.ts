import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { lockAdvisoryRoots,runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership,recordSensitiveRead } from './sensitive-read-audit.js';

const text=(max:number,min=1)=>z.string().trim().min(min).max(max);
const quantity=z.string().regex(/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/).refine(v=>/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/.test(v)&&scaled(v)>0n,'Quantity must be positive.');
const units=['piece','set','pack','m','L','kg'] as const;
const unit=z.enum(units);
const reason=text(1500,5);
export const supplierInput=z.union([
 z.object({partyId:uuid,reason}).strict(),
 z.object({name:text(160,2),reason}).strict(),
]);
export const receiptInput=z.object({
 supplierId:uuid,proposalId:uuid,proposalRevision:z.number().int().positive(),quantity,unit,
 serial:text(120).nullable(),supplierLot:text(120).nullable(),documentReference:text(160),
 receivedAt:z.iso.datetime({offset:true}),replacesId:uuid.nullable(),reason,
}).strict();
export const movementInput=z.object({
 receiptId:uuid,kind:z.enum(['release','reserve','unreserve','issue','return','reverse-receipt']),quantity,
 reservationId:uuid.nullable(),workOrderId:uuid.nullable(),taskId:uuid.nullable(),
 evidenceReference:text(500).nullable(),reason,
}).strict();
function scaled(v:string):bigint {
 const [whole,fraction='']=v.split('.');
 return BigInt(whole!)*1000n+BigInt(fraction.padEnd(3,'0'));
}
function fail(code:string,message:string):never {throw new ApiError(409,code,message);}
function serialKey(v:string) {return v.trim().toUpperCase();}
function validUnit(q:string,u:string) {
 if(['piece','set','pack'].includes(u)&&scaled(q)%1000n!==0n)fail('WHOLE_UNITS_REQUIRED','Countable parts require whole units.');
}
const eligible=['head-service-centre','parts-inventory','parts-logistics'];
const readers=[...eligible,'quality-inspector','ev-team-lead','ice-team-lead','supervisor'];
async function roles(c:PoolClient,_s:Scope,allowed:string[],excludeTechnician=false) {
 const r=await c.query('SELECT public.lock_parts_role_placements() AS placements');
 const placements=r.rows[0].placements as {id:string;role_code:string;revision:number}[];
 const codes=placements.map(x=>String(x.role_code));
 if((excludeTechnician&&codes.includes('technician-engineer-trainee'))||!codes.some(x=>allowed.includes(x)))
  throw new ApiError(403,'PARTS_ROLE_REQUIRED','Your current role cannot perform this inventory action.');
 return placements.filter(x=>allowed.includes(String(x.role_code))).map(x=>({placementId:x.id,role:x.role_code,revision:x.revision}));
}
async function releaseGrant(c:PoolClient) {
 const r=await c.query('SELECT public.lock_parts_release_grant() AS g');
 if(!r.rows[0]?.g)throw new ApiError(403,'PARTS_RELEASE_GRANT_REQUIRED','A current independent parts-release grant is required.');
 return r.rows[0].g as {id:string;grant_revision:number};
}
const result=z.object({id:uuid});
const root=async(c:PoolClient,s:Scope,id:string,type:string)=>c.query(
 'INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,$4)',[id,s.organisationId,s.siteId,type]);
const lock=(c:PoolClient,s:Scope,key:string)=>lockAdvisoryRoots(c,[`parts-inventory:${s.organisationId}:${key}`]);
const mutation=(id:string,type:string,reason:string,next:unknown)=>({aggregateId:id,aggregateType:type,version:1,previous:{},next,reason});
export async function associateSupplier(db:Database,s:Scope,key:string,raw:unknown) {
 const i=supplierInput.parse(raw);
 let authority:unknown;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'parts.supplier-associated',targetAggregateId:key,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lock(c,s,'suppliers'),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');authority=await roles(c,s,eligible,true);},
  apply:async c=>{
   let partyId:string,name:string;
   if('partyId' in i) {
    const r=await c.query('SELECT id,display_name FROM public.parties WHERE organisation_id=$1 AND id=$2',[s.organisationId,i.partyId]);
    if(!r.rowCount)throw new ApiError(404,'PARTY_NOT_FOUND','The supplier party was not found.');
    partyId=i.partyId;name=r.rows[0].display_name;
   } else {
    partyId=crypto.randomUUID();name=i.name;
    await c.query("INSERT INTO public.parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation',$3)",[partyId,s.organisationId,name]);
   }
   const exists=await c.query('SELECT 1 FROM public.parts_site_suppliers WHERE organisation_id=$1 AND site_id=$2 AND party_id=$3',[s.organisationId,s.siteId,partyId]);
   if(exists.rowCount)fail('SUPPLIER_ASSOCIATED','This supplier is already associated with this site.');
   await root(c,s,key,'parts-site-supplier');
   await c.query(`INSERT INTO public.parts_site_suppliers(id,organisation_id,site_id,party_id,display_name,associated_by,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[key,s.organisationId,s.siteId,partyId,name,s.actorId,i.reason]);
   return mutation(key,'parts-site-supplier',i.reason,{partyId,name,authority});
  },project:async()=>({id:key})});
}
export const supplierStatusInput=z.object({expectedRevision:z.number().int().positive(),state:z.enum(['active','inactive']),reason}).strict();
export async function updateSupplier(db:Database,s:Scope,key:string,id:string,raw:unknown) {
 const i=supplierStatusInput.parse(raw);let authority:unknown;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'parts.supplier-status-changed',targetAggregateId:id,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lock(c,s,'suppliers'),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');authority=await roles(c,s,eligible,true);},
  apply:async c=>{
   const r=await c.query(`SELECT coalesce(max(v.revision),1)::int AS revision,
    coalesce((array_agg(v.state ORDER BY v.revision DESC) FILTER(WHERE v.revision IS NOT NULL))[1],'active') AS state
    FROM public.parts_site_suppliers s LEFT JOIN public.parts_supplier_status_revisions v
    ON v.organisation_id=s.organisation_id AND v.site_id=s.site_id AND v.supplier_id=s.id
    WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.id=$3 GROUP BY s.id`,[s.organisationId,s.siteId,id]);
   if(!r.rowCount)throw new ApiError(404,'SUPPLIER_NOT_FOUND','Site supplier not found.');
   const current=r.rows[0];
   if(current.revision!==i.expectedRevision||current.state===i.state)fail('STALE_SUPPLIER','Refresh the supplier status before updating.');
   await c.query(`INSERT INTO public.parts_supplier_status_revisions
    (organisation_id,site_id,supplier_id,revision,state,recorded_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [s.organisationId,s.siteId,id,current.revision+1,i.state,s.actorId,i.reason]);
   return {aggregateId:id,aggregateType:'parts-site-supplier',version:current.revision+1,
    previous:{state:current.state},next:{state:i.state,roleAuthority:authority},reason:i.reason};
  },project:async()=>({id})});
}
export async function readSupplier(db:Database,s:Scope,requestId:string,id:string) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await roles(c,s,eligible,true);
  const r=await c.query(`SELECT s.id,s.display_name AS name,coalesce(v.revision,1) AS revision,coalesce(v.state,'active') AS state
   FROM public.parts_site_suppliers s LEFT JOIN LATERAL (SELECT revision,state FROM public.parts_supplier_status_revisions x
   WHERE x.organisation_id=s.organisation_id AND x.site_id=s.site_id AND x.supplier_id=s.id ORDER BY revision DESC LIMIT 1) v ON true
   WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.id=$3`,[s.organisationId,s.siteId,id]);
  if(!r.rowCount)throw new ApiError(404,'SUPPLIER_NOT_FOUND','Site supplier not found.');
  await recordSensitiveRead(c,s,'parts-inventory-read-prepared',1,requestId);
  return z.object({id:uuid,name:z.string(),revision:z.number().int().positive(),state:z.enum(['active','inactive'])}).parse(r.rows[0]);
 });
}
export async function receiveParts(db:Database,s:Scope,key:string,raw:unknown) {
 let roleAuthority:unknown;
 const i=receiptInput.parse(raw);validUnit(i.quantity,i.unit);
 if(Date.parse(i.receivedAt)>Date.now())fail('FUTURE_RECEIPT','A receipt cannot be recorded in the future.');
 if(i.serial&&(i.unit!=='piece'||scaled(i.quantity)!==1000n))fail('SERIAL_UNIT','A serial identifies exactly one piece.');
 return runStaffCommand(db,{scope:s,commandId:key,operation:'parts.goods-received',targetAggregateId:key,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[
   `parts-inventory:${s.organisationId}:suppliers`,
   ...(i.serial?[`parts-serial:${s.organisationId}:${serialKey(i.serial)}`]:[]),
   ...(i.replacesId?[`parts-inventory:${s.organisationId}:${i.replacesId}`]:[])]),
  authorize:async(c,m)=>{if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');roleAuthority=await roles(c,s,eligible,true);},
  apply:async c=>{
   const args=[s.organisationId,s.siteId];
   const supplier=await c.query(`SELECT 1 FROM public.parts_site_suppliers s
    WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.id=$3 AND coalesce((SELECT state FROM public.parts_supplier_status_revisions v
    WHERE v.organisation_id=s.organisation_id AND v.site_id=s.site_id AND v.supplier_id=s.id ORDER BY revision DESC LIMIT 1),'active')='active'`,[...args,i.supplierId]);
   const proposal=await c.query(`SELECT 1 FROM public.parts_catalogue_proposal_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND proposal_id=$3 AND revision=$4`,[...args,i.proposalId,i.proposalRevision]);
   if(!supplier.rowCount||!proposal.rowCount)fail('RECEIPT_REFERENCE','Choose a site supplier and exact catalogue revision.');
   let previousSerial:string|null=null;
   if(i.replacesId) {
    const old=await c.query(`SELECT r.serial_id,EXISTS(SELECT 1 FROM public.parts_stock_movements m
      WHERE m.organisation_id=r.organisation_id AND m.site_id=r.site_id AND m.receipt_id=r.id AND m.kind='reverse-receipt') reversed
      FROM public.parts_goods_receipts r WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3`,[...args,i.replacesId]);
    if(!old.rows[0]?.reversed)fail('REPLACEMENT_REQUIRES_REVERSAL','Reverse the original quarantined receipt first.');
    const replacement=await c.query('SELECT 1 FROM public.parts_goods_receipts WHERE organisation_id=$1 AND site_id=$2 AND replaces_id=$3',[...args,i.replacesId]);
    if(replacement.rowCount)fail('ALREADY_REPLACED','This receipt already has a replacement.');
    previousSerial=old.rows[0].serial_id;
    if(previousSerial&&!i.serial)fail('SERIAL_REQUIRED','A serialized replacement must retain its serial.');
   }
   let serialId:string|null=null;
   if(i.serial) {
    const normalized=serialKey(i.serial);
    if(normalized.length>120)fail('SERIAL_LENGTH','The normalized serial must be at most 120 characters.');
    const existing=await c.query('SELECT id FROM public.parts_serials WHERE organisation_id=$1 AND site_id=$2 AND serial_key=$3',[...args,normalized]);
    if(existing.rowCount) {
     serialId=existing.rows[0].id;
     if(!i.replacesId||serialId!==previousSerial)fail('DUPLICATE_SERIAL','This serial already exists. Use a replacement of its reversed receipt.');
    } else {
     serialId=crypto.randomUUID();
     const inserted=await c.query(`INSERT INTO public.parts_serials(id,organisation_id,site_id,serial_key)
      VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,serial_key) DO NOTHING RETURNING id`,[serialId,...args,normalized]);
     if(!inserted.rowCount)fail('DUPLICATE_SERIAL','This serial already exists in the organisation.');
    }
   }
   await root(c,s,key,'parts-goods-receipt');
   await c.query(`INSERT INTO public.parts_goods_receipts(id,organisation_id,site_id,supplier_id,proposal_id,proposal_revision,
    quantity,unit,serial_id,supplier_lot,document_reference,received_at,received_by,reason,replaces_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [key,...args,i.supplierId,i.proposalId,i.proposalRevision,i.quantity,i.unit,serialId,i.supplierLot,i.documentReference,i.receivedAt,s.actorId,i.reason,i.replacesId]);
   return mutation(key,'parts-goods-receipt',i.reason,{state:'quarantined',quantity:i.quantity,unit:i.unit,replacesId:i.replacesId,roleAuthority});
  },project:async()=>({id:key})});
}
type MovementRow={kind:string;quantity:string;reservation_id:string|null;work_order_id:string|null;task_id:string|null;actor_id:string};
function balances(rows:MovementRow[],initial:string) {
 let quarantine=scaled(initial),available=0n,reserved=0n,issued=0n;
 for(const r of rows) {
  const q=scaled(r.quantity);
  switch(r.kind){
   case 'release':quarantine-=q;available+=q;break;
   case 'reserve':available-=q;reserved+=q;break;
   case 'unreserve':reserved-=q;available+=q;break;
   case 'issue':reserved-=q;issued+=q;break;
   case 'return':issued-=q;quarantine+=q;break;
   case 'reverse-receipt':quarantine=0n;available=0n;break;
  }
 }
 return {quarantine,available,reserved,issued};
}
export async function moveParts(db:Database,s:Scope,key:string,raw:unknown) {
 const i=movementInput.parse(raw);
 let roleAuthority:unknown;
 return runStaffCommand(db,{scope:s,commandId:key,operation:'parts.stock-'+i.kind,targetAggregateId:key,payload:i,responseSchema:result,
  lockSerializationRoots:c=>lock(c,s,i.receiptId),
  authorize:async(c,m)=>{
   if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Write access is required.');
   if(i.kind==='release')roleAuthority=await roles(c,s,['quality-inspector'],true);
   else roleAuthority=await roles(c,s,eligible,true);
  },
  apply:async c=>{
   const args=[s.organisationId,s.siteId,i.receiptId];
   const receipt=await c.query('SELECT quantity::text,unit,received_by FROM public.parts_goods_receipts WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args);
   if(!receipt.rowCount)throw new ApiError(404,'RECEIPT_NOT_FOUND','Receipt not found.');
   const rec=receipt.rows[0] as {quantity:string;unit:string;received_by:string};
   validUnit(i.quantity,rec.unit);
   const all=await c.query(`SELECT kind,quantity::text,reservation_id,work_order_id,task_id,actor_id
    FROM public.parts_stock_movements WHERE organisation_id=$1 AND site_id=$2 AND receipt_id=$3
    ORDER BY recorded_at,id`,args);
   const rows=all.rows as MovementRow[],b=balances(rows,rec.quantity),q=scaled(i.quantity);
   let authority:{id:string;grant_revision:number}|null=null;
   let order=i.workOrderId,task=i.taskId;
   if(['release','reverse-receipt'].includes(i.kind)&&(i.reservationId||order||task))fail('INVALID_LINK','This action cannot be linked to a reservation or work order.');
   if(i.kind==='reserve'&&i.reservationId)fail('INVALID_LINK','A new reservation cannot reference another reservation.');
   if(['unreserve','issue','return'].includes(i.kind)&&(order||task))fail('INVALID_LINK','The work order is taken from the reservation.');
   if(i.kind==='release') {
    authority=await releaseGrant(c);
    if(!i.evidenceReference)fail('INSPECTION_REQUIRED','Record independent inspection evidence.');
    if(rec.received_by===s.actorId||rows.some(r=>r.kind==='return'&&r.actor_id===s.actorId))
     throw new ApiError(403,'INDEPENDENT_INSPECTION_REQUIRED','The receiver or returner cannot release their own parts.');
    if(q>b.quarantine)fail('INSUFFICIENT_QUARANTINE','Not enough quarantined quantity.');
   } else if(i.kind==='reverse-receipt') {
    if(q!==scaled(rec.quantity)||b.reserved!==0n||b.issued!==0n||b.quarantine+b.available!==q)
     fail('REVERSAL_UNAVAILABLE','Return issued parts and cancel reservations before reversing the full receipt.');
   } else if(i.kind==='reserve') {
    if(!order||i.reservationId)fail('WORK_ORDER_REQUIRED','Choose a work order for the reservation.');
    const target=await c.query('SELECT 1 FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[s.organisationId,s.siteId,order]);
    if(!target.rowCount)fail('WORK_ORDER_REQUIRED','Choose a work order at this site.');
    if(task) {
     const t=await c.query('SELECT 1 FROM public.tasks WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND id=$4',[s.organisationId,s.siteId,order,task]);
     if(!t.rowCount)fail('TASK_REQUIRED','The task must belong to the selected work order.');
    }
    if(q>b.available)fail('INSUFFICIENT_AVAILABLE','Not enough released stock to reserve.');
   } else {
    if(!i.reservationId)fail('RESERVATION_REQUIRED','Choose an existing reservation.');
    const reserve=await c.query(`SELECT quantity::text,work_order_id,task_id FROM public.parts_stock_movements
     WHERE organisation_id=$1 AND site_id=$2 AND receipt_id=$3 AND id=$4 AND kind='reserve'`,[...args,i.reservationId]);
    if(!reserve.rowCount)fail('RESERVATION_REQUIRED','Reservation not found for this receipt.');
    const r=reserve.rows[0];order=r.work_order_id;task=r.task_id;
    let remaining=scaled(r.quantity),issued=0n;
    for(const m of rows.filter(x=>x.reservation_id===i.reservationId)) {
     if(m.kind==='issue'){remaining-=scaled(m.quantity);issued+=scaled(m.quantity);}
     if(m.kind==='unreserve')remaining-=scaled(m.quantity);
     if(m.kind==='return')issued-=scaled(m.quantity);
    }
    if(i.kind==='return'?q>issued:q>remaining)fail('INSUFFICIENT_RESERVATION','Quantity exceeds the outstanding reservation or issue.');
   }
   if(!['reserve','unreserve','issue','return'].includes(i.kind)){order=null;task=null;}
   await root(c,s,key,'parts-stock-movement');
   await c.query(`INSERT INTO public.parts_stock_movements(id,organisation_id,site_id,receipt_id,kind,quantity,
    reservation_id,work_order_id,task_id,actor_id,reason,evidence_reference,grant_id,grant_revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [key,...args,i.kind,i.quantity,i.kind==='reserve'?null:i.reservationId,order,task,s.actorId,i.reason,
     i.evidenceReference,authority?.id??null,authority?.grant_revision??null]);
   return mutation(key,'parts-stock-movement',i.reason,{receiptId:i.receiptId,kind:i.kind,quantity:i.quantity,grantId:authority?.id??null,roleAuthority});
  },project:async()=>({id:key})});
}
const inventoryItem=z.object({
 id:uuid,partNumber:z.string(),description:z.string(),supplier:z.string(),documentReference:z.string(),
 quantity:z.string(),unit:z.string(),serial:z.string().nullable(),supplierLot:z.string().nullable(),reversed:z.boolean(),
 receivedAt:z.date().transform(d=>d.toISOString()),recordedBy:z.string(),
 quarantine:z.string(),available:z.string(),reserved:z.string(),issued:z.string(),
});
const inventoryView=z.object({items:z.array(inventoryItem),page:z.number().int().positive(),totalPages:z.number().int().nonnegative(),
 canManage:z.boolean(),canRelease:z.boolean()});
const baseArgs=(s:Scope)=>[s.organisationId,s.siteId];
export async function readInventory(db:Database,s:Scope,requestId:string,page:number) {
 return scoped(db,s,async c=>{
  const writable=await requireActiveReadMembership(c,s);await roles(c,s,readers);
  let canManage=false,canRelease=false;
  if(writable){
   try{await roles(c,s,eligible,true);canManage=true;}catch(e){if(!(e instanceof ApiError&&e.status===403))throw e;}
   try{await roles(c,s,['quality-inspector'],true);await releaseGrant(c);canRelease=true;}catch(e){if(!(e instanceof ApiError&&e.status===403))throw e;}
  }
  const args=baseArgs(s);
  const count=await c.query('SELECT count(*)::int n FROM public.parts_goods_receipts WHERE organisation_id=$1 AND site_id=$2',args);
  const totalPages=Math.ceil(Number(count.rows[0].n)/25),current=Math.min(page,Math.max(1,totalPages));
  const rows=await c.query(`SELECT r.id,p.manufacturer_part_number AS "partNumber",p.description,
   s.display_name AS supplier,r.document_reference AS "documentReference",r.quantity::text,r.unit,
   serial.serial_key AS serial,r.supplier_lot AS "supplierLot",r.received_at AS "receivedAt",u.display_name AS "recordedBy",
   EXISTS(SELECT 1 FROM public.parts_stock_movements rev WHERE rev.organisation_id=r.organisation_id AND rev.site_id=r.site_id
    AND rev.receipt_id=r.id AND rev.kind='reverse-receipt') AS reversed,
   (r.quantity+coalesce(m.q,0))::text AS quarantine,coalesce(m.a,0)::text AS available,
   coalesce(m.r,0)::text AS reserved,coalesce(m.i,0)::text AS issued
   FROM public.parts_goods_receipts r
   JOIN public.parts_catalogue_proposal_revisions p ON p.organisation_id=r.organisation_id AND p.site_id=r.site_id
    AND p.proposal_id=r.proposal_id AND p.revision=r.proposal_revision
   JOIN public.parts_site_suppliers s ON s.organisation_id=r.organisation_id AND s.site_id=r.site_id AND s.id=r.supplier_id
   LEFT JOIN public.parts_serials serial ON serial.organisation_id=r.organisation_id AND serial.site_id=r.site_id AND serial.id=r.serial_id
   JOIN public.staff_users u ON u.id=r.received_by
   LEFT JOIN LATERAL (SELECT
    sum(CASE WHEN kind IN ('release','reverse-receipt') THEN -quantity WHEN kind='return' THEN quantity ELSE 0 END) q,
    sum(CASE WHEN kind='release' OR kind='unreserve' THEN quantity WHEN kind='reserve' THEN -quantity ELSE 0 END) a,
    sum(CASE WHEN kind='reserve' THEN quantity WHEN kind IN ('unreserve','issue') THEN -quantity ELSE 0 END) r,
    sum(CASE WHEN kind='issue' THEN quantity WHEN kind='return' THEN -quantity ELSE 0 END) i
    FROM public.parts_stock_movements x WHERE x.organisation_id=r.organisation_id AND x.site_id=r.site_id AND x.receipt_id=r.id) m ON true
   WHERE r.organisation_id=$1 AND r.site_id=$2 ORDER BY r.recorded_at DESC,r.id OFFSET $3 LIMIT 25`,[...args,(current-1)*25]);
  await recordSensitiveRead(c,s,'parts-inventory-read-prepared',rows.rowCount??0,requestId);
  const items=rows.rows.map(r=>r.reversed?{...r,quarantine:'0',available:'0',reserved:'0',issued:'0'}:r);
  return inventoryView.parse({items,page:current,totalPages,canManage,canRelease});
 });
}
const historyItem=z.object({id:uuid,kind:z.string(),quantity:z.string(),reservationId:uuid.nullable(),
 workOrderId:uuid.nullable(),workOrderReference:z.string().nullable(),reason:z.string(),evidenceReference:z.string().nullable(),
 actor:z.string(),recordedAt:z.date().transform(d=>d.toISOString())});
export async function readStockHistory(db:Database,s:Scope,requestId:string,receiptId:string,page:number) {
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await roles(c,s,readers);
  const args=[...baseArgs(s),receiptId];
  const found=await c.query('SELECT 1 FROM public.parts_goods_receipts WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args);
  if(!found.rowCount)throw new ApiError(404,'RECEIPT_NOT_FOUND','Receipt not found.');
  const count=await c.query('SELECT count(*)::int n FROM public.parts_stock_movements WHERE organisation_id=$1 AND site_id=$2 AND receipt_id=$3',args);
  const totalPages=Math.ceil(Number(count.rows[0].n)/25),current=Math.min(page,Math.max(1,totalPages));
  const r=await c.query(`SELECT m.id,m.kind,m.quantity::text,m.reservation_id AS "reservationId",
   m.work_order_id AS "workOrderId",w.reference AS "workOrderReference",m.reason,m.evidence_reference AS "evidenceReference",
   u.display_name AS actor,m.recorded_at AS "recordedAt" FROM public.parts_stock_movements m
   JOIN public.staff_users u ON u.id=m.actor_id LEFT JOIN public.work_orders w
   ON w.organisation_id=m.organisation_id AND w.site_id=m.site_id AND w.id=m.work_order_id
   WHERE m.organisation_id=$1 AND m.site_id=$2 AND m.receipt_id=$3
   ORDER BY m.recorded_at DESC,m.id DESC OFFSET $4 LIMIT 25`,[...args,(current-1)*25]);
  await recordSensitiveRead(c,s,'parts-inventory-read-prepared',r.rowCount??0,requestId);
  return z.object({items:z.array(historyItem),page:z.number().int().positive(),totalPages:z.number().int().nonnegative(),
   })
   .parse({items:r.rows,page:current,totalPages});
 });
}

export const inventoryOptionQuery=z.object({
 kind:z.enum(['supplier','supplier-admin','proposal','order','reservation']),q:z.string().trim().max(120).default(''),
 page:z.coerce.number().int().min(1).max(10000).default(1),receiptId:uuid.optional(),
}).strict();
export async function readInventoryOptions(db:Database,s:Scope,requestId:string,raw:unknown) {
 const input=inventoryOptionQuery.parse(raw);
 if(input.kind==='reservation'&&!input.receiptId)fail('RECEIPT_REQUIRED','Choose a receipt.');
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);await roles(c,s,input.kind==='supplier-admin'?eligible:readers,input.kind==='supplier-admin');
  const queries={
   supplier:`SELECT s.id::text AS value,s.display_name AS label FROM public.parts_site_suppliers s
    WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.display_name ILIKE $3
    AND coalesce((SELECT state FROM public.parts_supplier_status_revisions v WHERE v.organisation_id=s.organisation_id
     AND v.site_id=s.site_id AND v.supplier_id=s.id ORDER BY revision DESC LIMIT 1),'active')='active' ORDER BY s.display_name,s.id`,
   'supplier-admin':`SELECT s.id::text AS value,s.display_name||' · '||coalesce((SELECT state FROM public.parts_supplier_status_revisions v
    WHERE v.organisation_id=s.organisation_id AND v.site_id=s.site_id AND v.supplier_id=s.id ORDER BY revision DESC LIMIT 1),'active') AS label
    FROM public.parts_site_suppliers s WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.display_name ILIKE $3 ORDER BY s.display_name,s.id`,
   proposal:`SELECT p.proposal_id::text||':'||p.revision AS value,p.manufacturer_part_number||' · '||p.description||' · Rev '||p.revision AS label
    FROM public.parts_catalogue_proposal_revisions p WHERE p.organisation_id=$1 AND p.site_id=$2
    AND (p.manufacturer_part_number||' '||p.description) ILIKE $3
    AND NOT EXISTS(SELECT 1 FROM public.parts_catalogue_proposal_revisions n WHERE n.organisation_id=p.organisation_id
      AND n.site_id=p.site_id AND n.proposal_id=p.proposal_id AND n.revision>p.revision)
    ORDER BY p.recorded_at DESC,p.proposal_id`,
   order:`SELECT id::text AS value,reference AS label FROM public.work_orders
    WHERE organisation_id=$1 AND site_id=$2 AND reference ILIKE $3 ORDER BY created_at DESC,id`,
   reservation:`SELECT m.id::text AS value,w.reference||' · Reserved '||(m.quantity-coalesce(x.used,0))::text||
    ' · Issued '||coalesce(x.issued,0)::text AS label FROM public.parts_stock_movements m
    JOIN public.work_orders w ON w.organisation_id=m.organisation_id AND w.site_id=m.site_id AND w.id=m.work_order_id
    LEFT JOIN LATERAL (SELECT sum(CASE WHEN kind IN ('issue','unreserve') THEN quantity ELSE 0 END) used,
      sum(CASE WHEN kind='issue' THEN quantity WHEN kind='return' THEN -quantity ELSE 0 END) issued
      FROM public.parts_stock_movements t WHERE t.organisation_id=m.organisation_id AND t.site_id=m.site_id AND t.reservation_id=m.id) x ON true
    WHERE m.organisation_id=$1 AND m.site_id=$2 AND m.receipt_id=$5 AND m.kind='reserve'
     AND (m.quantity-coalesce(x.used,0)>0 OR coalesce(x.issued,0)>0) AND w.reference ILIKE $3
    ORDER BY m.recorded_at DESC,m.id`,
  };
  // Keep the offset parameter in every query, including the reservation query.
  const args:unknown[]=[s.organisationId,s.siteId,'%'+input.q.replace(/[\\%_]/g,'\\$&')+'%',(input.page-1)*25];
  if(input.kind==='reservation')args.push(input.receiptId);
  const rows=await c.query(queries[input.kind]+' OFFSET $4 LIMIT 26',args);
  await recordSensitiveRead(c,s,'parts-inventory-read-prepared',Math.min(rows.rowCount??0,25),requestId);
  return {items:rows.rows.slice(0,25),hasNext:rows.rows.length>25};
 });
}
