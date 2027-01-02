-- Permit the dedicated G5 financial projection audit action without changing existing actions.
DO $migration$ DECLARE prior text; BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
    WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
  ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
  EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
    ||prior||' OR action=''vehicle-g5-settlement-read-prepared'')';
END $migration$;

-- Grant the columns required by the settlement read and its existing RLS
-- policies. Audit access is insert-only and forced RLS checks actor and site.
DO $grant$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT SELECT (id,organisation_id,code,name) ON public.sites TO vmms_cf_runtime;
    GRANT SELECT (user_id,site_id,active) ON public.memberships TO vmms_cf_runtime;
    GRANT SELECT (organisation_id,site_id,staff_user_id,capability,grant_revision,id,revoked_at,valid_from,valid_until)
      ON public.staff_authority_grants TO vmms_cf_runtime;
    GRANT SELECT (id,organisation_id,site_id,work_order_id,state,total_minor,currency_code,payer_party_id)
      ON public.vehicle_invoice_revisions TO vmms_cf_runtime;
    GRANT SELECT (id,organisation_id,site_id,invoice_revision_id,amount_minor)
      ON public.vehicle_payment_allocations TO vmms_cf_runtime;
    GRANT SELECT (organisation_id,site_id,allocation_id,amount_minor,refund_id)
      ON public.vehicle_refund_postings TO vmms_cf_runtime;
    GRANT SELECT (organisation_id,site_id,allocation_id,amount_minor)
      ON public.vehicle_refund_credit_notes TO vmms_cf_runtime;
    GRANT SELECT (id,organisation_id,site_id,allocation_id)
      ON public.vehicle_refund_proposals TO vmms_cf_runtime;
    GRANT EXECUTE ON FUNCTION public.vehicle_refund_readable(boolean),
      public.vehicle_ledger_can_read(), public.vehicle_document_access(),
      public.head_finance_totals_definer(), public.payroll_calculation_access(),
      public.lock_vehicle_operation_grant(text) TO vmms_cf_runtime;
    GRANT INSERT (organisation_id,site_id,actor_id,action,projection_revision,result_count,request_id)
      ON public.sensitive_read_events TO vmms_cf_runtime;
    IF NOT has_column_privilege('vmms_cf_runtime','public.sensitive_read_events','action','INSERT') THEN
      RAISE EXCEPTION 'Migration identity cannot grant scoped G5 audit insertion';
    END IF;
  END IF;
END $grant$;
