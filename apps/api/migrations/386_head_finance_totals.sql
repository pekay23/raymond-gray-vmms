-- Head access is limited to aggregate site totals. No financial action grants are created.
CREATE FUNCTION public.head_vehicle_finance_totals() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE org uuid:=nullif(current_setting('app.organisation_id',true),'')::uuid;
 site uuid:=nullif(current_setting('app.site_id',true),'')::uuid;
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 result jsonb;
BEGIN
 IF public.lock_membership(actor,site) IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.staff_role_placements p
 JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
 JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
 WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor
 AND p.role_code='head-service-centre' AND p.state='active' FOR SHARE OF p;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) INTO result FROM (
WITH latest AS (
    SELECT DISTINCT ON(invoice_id) invoice_id,id,state,currency_code,total_minor,created_at
    FROM vehicle_invoice_revisions WHERE organisation_id=org AND site_id=site
    ORDER BY invoice_id,revision DESC
   ), invoices AS (
    SELECT * FROM latest WHERE state='issued'
   ), allocated AS (
    SELECT a.invoice_revision_id,sum(a.amount_minor) AS amount
    FROM vehicle_payment_allocations a WHERE a.organisation_id=org AND a.site_id=site
    GROUP BY a.invoice_revision_id
   ), credits AS (
    SELECT a.invoice_revision_id,sum(c.amount_minor) AS amount
    FROM vehicle_refund_credit_notes c JOIN vehicle_payment_allocations a
      ON a.organisation_id=c.organisation_id AND a.site_id=c.site_id AND a.id=c.allocation_id
    WHERE c.organisation_id=org AND c.site_id=site GROUP BY a.invoice_revision_id
   ), totals AS (
    SELECT i.currency_code,count(*)::int AS invoice_count,sum(i.total_minor) AS gross_invoiced,
     sum(coalesce(c.amount,0)) AS credited,sum(i.total_minor-coalesce(c.amount,0)) AS invoiced,
     sum(coalesce(a.amount,0)-coalesce(c.amount,0)) AS allocated,
     sum(i.total_minor-coalesce(a.amount,0)) AS outstanding,
     sum(CASE WHEN i.created_at<clock_timestamp()-interval '30 days'
       THEN i.total_minor-coalesce(a.amount,0) ELSE 0 END) AS outstanding_over_30_days
    FROM invoices i LEFT JOIN allocated a ON a.invoice_revision_id=i.id
    LEFT JOIN credits c ON c.invoice_revision_id=i.id GROUP BY i.currency_code
   ), payments AS (
    SELECT currency_code,sum(amount_minor) AS verified
    FROM finance_verified_external_payments WHERE organisation_id=org AND site_id=site GROUP BY currency_code
   ), refunds AS (
    SELECT currency_code,sum(amount_minor) AS refunded FROM vehicle_refund_postings
    WHERE organisation_id=org AND site_id=site GROUP BY currency_code
   ) SELECT coalesce(t.currency_code,p.currency_code) AS currency,
     coalesce(t.invoice_count,0)::int AS "invoiceCount",coalesce(t.invoiced,0)::text AS "invoicedMinor",
     coalesce(t.gross_invoiced,0)::text AS "grossInvoicedMinor",coalesce(t.credited,0)::text AS "creditedMinor",
     coalesce(t.allocated,0)::text AS "allocatedMinor",coalesce(t.outstanding,0)::text AS "outstandingMinor",
     coalesce(t.outstanding_over_30_days,0)::text AS "outstandingOver30DaysMinor",
     coalesce(p.verified,0)::text AS "verifiedPaymentMinor",coalesce(r.refunded,0)::text AS "refundedMinor",
     (coalesce(p.verified,0)-coalesce(r.refunded,0))::text AS "netVerifiedPaymentMinor"
    FROM totals t FULL JOIN payments p USING(currency_code) LEFT JOIN refunds r USING(currency_code) ORDER BY currency
 ) t;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.head_vehicle_finance_totals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.head_vehicle_finance_totals() TO vmms_runtime;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
 GRANT EXECUTE ON FUNCTION public.head_vehicle_finance_totals() TO vmms_cf_runtime;
 END IF;
END $$;
-- FORCE RLS also applies to a non-superuser function owner. Only the definer
-- may read these rows for the guarded aggregate function. Runtime users retain
-- the existing per-record policies.
CREATE FUNCTION public.head_finance_totals_definer() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT current_user=pg_get_userbyid(proowner) FROM pg_proc
 WHERE oid='public.head_vehicle_finance_totals()'::regprocedure
$$;
REVOKE ALL ON FUNCTION public.head_finance_totals_definer() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.head_finance_totals_definer() TO vmms_runtime;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
 GRANT EXECUTE ON FUNCTION public.head_finance_totals_definer() TO vmms_cf_runtime;
 END IF;
END $$;
CREATE POLICY head_finance_totals_read ON public.vehicle_invoice_revisions FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.head_finance_totals_definer()
);
CREATE POLICY head_finance_totals_read ON public.vehicle_payment_allocations FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.head_finance_totals_definer()
);
CREATE POLICY head_finance_totals_read ON public.vehicle_refund_credit_notes FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.head_finance_totals_definer()
);
CREATE POLICY head_finance_totals_read ON public.finance_verified_external_payments FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.head_finance_totals_definer()
);
CREATE POLICY head_finance_totals_read ON public.vehicle_refund_postings FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.head_finance_totals_definer()
);
