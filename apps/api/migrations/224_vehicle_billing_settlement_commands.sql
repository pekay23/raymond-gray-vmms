CREATE POLICY vehicle_allocation_insert ON public.vehicle_payment_allocations FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND allocated_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.id=allocation_grant_id AND g.organisation_id=vehicle_payment_allocations.organisation_id
    AND g.site_id=vehicle_payment_allocations.site_id AND g.staff_user_id=allocated_by
    AND g.capability='payment.allocate' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_receipt_insert ON public.vehicle_receipts FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND issued_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.id=issue_grant_id AND g.organisation_id=vehicle_receipts.organisation_id
    AND g.site_id=vehicle_receipts.site_id AND g.staff_user_id=issued_by
    AND g.capability='receipt.issue' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
GRANT INSERT ON public.vehicle_payment_allocations,public.vehicle_receipts TO vmms_runtime;
