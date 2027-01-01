import {scoped,type Database,type Scope} from './db.js';
import {ApiError} from './errors.js';
import {vehicleTaskClass} from './vehicle-task-class.js';
import {requireWorkOrderReadAccess} from './work-order-access.js';
import {assertG2Dispatch} from './g2-dispatch.js';
import {readG5InvoiceBalance,readG5Settlement} from './vehicle-g5-settlement.js';
import {recordSensitiveRead} from './sensitive-read-audit.js';

export async function readVehicleCloseoutWorkspace(pool:Database,scope:Scope,orderId:string,requestId:string) {
  await requireWorkOrderReadAccess(pool,scope);
  return scoped(pool,scope,async client=>{
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if(membership.rows[0]?.can_write==null)throw new ApiError(403,'SITE_FORBIDDEN','Active site membership is required.');
    const work=await client.query('SELECT version,service_kind,client_party_id FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
      [scope.organisationId,scope.siteId,orderId]);
    if(!work.rowCount)throw new ApiError(404,'NOT_FOUND','Work order not found.');
    const {version,service_kind}=work.rows[0];
    const taskClass=vehicleTaskClass(service_kind);
    const grants=await client.query(`SELECT public.lock_vehicle_closeout_grant('work-order.complete-technical') IS NOT NULL AS completion,
      public.lock_vehicle_closeout_grant('work-order.release-technical') IS NOT NULL AS release,
      public.lock_vehicle_inspection_grant() IS NOT NULL AS inspection,
      public.lock_g2_grant('work-order.inspect-post-release',current_setting('app.actor_id')::uuid) IS NOT NULL AS post,
      public.lock_vehicle_g5_grant() IS NOT NULL AS handover`);
    const authority=grants.rows[0] as {completion:boolean;release:boolean;inspection:boolean;post:boolean;handover:boolean};
    const canWrite=membership.rows[0].can_write===true;
    let policy:{id:string;inspectionRequired:boolean}|null=null;
    if(taskClass&&(authority.completion||authority.release||authority.inspection||authority.post||authority.handover)){
      const result=await client.query(`SELECT id,inspection_required,instruction_revision_id,inspection_schedule_revision_id
        FROM public.vehicle_technical_policy_packages WHERE organisation_id=$1 AND site_id=$2 AND task_class=$3 AND state='approved'`,
        [scope.organisationId,scope.siteId,taskClass]);
      const row=result.rows[0];
      if(row){
        const effective=await client.query('SELECT public.lock_effective_vehicle_policy_document($1) AS instruction, CASE WHEN $2::uuid IS NULL THEN true ELSE public.lock_effective_vehicle_policy_document($2) END AS schedule',
          [row.instruction_revision_id,row.inspection_schedule_revision_id]);
        if(effective.rows[0]?.instruction&&effective.rows[0]?.schedule)policy={id:row.id,inspectionRequired:row.inspection_required};
      }
    }
    let effectiveG2Available=false;
    try { const dispatch=await assertG2Dispatch(client,scope,orderId); effectiveG2Available=dispatch.kind==='repair'; }
    catch(error) { if(!(error instanceof ApiError))throw error; }
    const release=await client.query(`SELECT id FROM public.vehicle_technical_release_decisions
      WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND collection_zone_reference IS NOT NULL`,
      [scope.organisationId,scope.siteId,orderId]);
    const releaseId=release.rows[0]?.id??null;
    const canReviewHandover=canWrite&&authority.handover;
    // Displaying financial amounts requires a separate current invoice-read grant.
    const financialRead=canReviewHandover?await client.query(
      "SELECT public.lock_vehicle_operation_grant('finance.invoice.read') IS NOT NULL AS allowed"):null;
    const canReviewSettlement=financialRead?.rows[0]?.allowed===true;
    let invoices:{id:string;number:string}[]=[],handoverReady=false;
    const settlementReview:{invoiceId:string;number:string;balance:Awaited<ReturnType<typeof readG5InvoiceBalance>>}[]=[];
    let settlementReviewLimited=false;
    const handoverBlockers:{code:string;message:string}[]=[];
    const block=(code:string,message:string)=>handoverBlockers.push({code,message});
    if(canReviewHandover){
      if(!releaseId)block('TECHNICAL_RELEASE_REQUIRED','Record the technical release first.');
      else {
        const prior=await client.query('SELECT 1 FROM public.vehicle_g5_handover_decisions WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3',
          [scope.organisationId,scope.siteId,orderId]);
        if(prior.rowCount)block('HANDOVER_ALREADY_RECORDED','Commercial handover is already recorded.');
        const inspection=await client.query(`SELECT outcome,work_order_version FROM public.vehicle_post_release_inspections
          WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND release_id=$4
          ORDER BY work_order_version DESC LIMIT 1`,[scope.organisationId,scope.siteId,orderId,releaseId]);
        if(inspection.rows[0]?.outcome!=='passed'||inspection.rows[0]?.work_order_version!==version-1)
          block('POST_RELEASE_INSPECTION_REQUIRED','A current passing post-release inspection is required.');
        const holds=await client.query(`SELECT 1 FROM public.holds h WHERE h.organisation_id=$1 AND h.site_id=$2 AND h.work_order_id=$3
          AND NOT EXISTS (SELECT 1 FROM public.work_order_hold_resolutions r WHERE r.organisation_id=h.organisation_id
          AND r.site_id=h.site_id AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`,[scope.organisationId,scope.siteId,orderId]);
        if(holds.rowCount)block('SAFETY_HOLD_OPEN','Resolve safety holds before commercial handover.');
        const issued=await client.query(`SELECT id,number_text,total_minor,currency_code,payer_party_id FROM public.vehicle_invoice_revisions
          WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3 AND state='issued' ORDER BY number_text`,
          [scope.organisationId,scope.siteId,orderId]);
        invoices=issued.rows.map(r=>({id:r.id,number:r.number_text}));
        if(canReviewSettlement){
          settlementReviewLimited=issued.rows.length>20;
          for(const row of issued.rows.slice(0,20)){
            settlementReview.push({invoiceId:row.id,number:row.number_text,
              balance:await readG5InvoiceBalance(client,scope,row.id,row,work.rows[0].client_party_id)});
          }
          // The financial projection is returned only after its audit commits.
          await recordSensitiveRead(client,scope,'vehicle-g5-settlement-read-prepared',settlementReview.length,requestId);
        }
        if(!invoices.length)block('ISSUED_INVOICE_REQUIRED','An issued invoice is required.');
        else {
          try { await readG5Settlement(client,scope,orderId,invoices[0]!.id,work.rows[0].client_party_id); }
          catch(error) {
            if(!(error instanceof ApiError)||!['ISSUED_INVOICE_REQUIRED','PAYER_MISMATCH','MULTIPLE_INVOICES_REVIEW_REQUIRED','REFUND_PENDING','COMMERCIAL_BALANCE_OPEN'].includes(error.code))throw error;
            block(error.code,error.message);
          }
        }
      }
      handoverReady=handoverBlockers.length===0;
    }
    await client.query(`INSERT INTO public.work_order_read_events
      (id,organisation_id,site_id,work_order_id,actor_id,action,projection_revision,work_order_version,request_id)
      VALUES(gen_random_uuid(),$1,$2,$3,$4,'detail-read-prepared',1,$5,$6)`,
      [scope.organisationId,scope.siteId,orderId,scope.actorId,version,requestId]);
    return {version,taskClass,policy,effectiveG2Available,canComplete:canWrite&&authority.completion,canRelease:canWrite&&authority.release,
      canInspect:canWrite&&authority.inspection,canPostInspect:canWrite&&authority.post,releaseId,canReviewHandover,
      canReviewSettlement,settlementReview,settlementReviewLimited,handoverBlockers,canHandover:handoverReady,invoices};
  });
}
