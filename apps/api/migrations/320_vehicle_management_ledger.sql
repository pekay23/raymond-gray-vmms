CREATE FUNCTION public.lock_vehicle_ledger_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('finance.management.prepare','finance.management.approve','finance.management.read') THEN RAISE EXCEPTION 'Unsupported ledger capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability=cap ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_ledger_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_ledger_grant(text) TO vmms_runtime;
CREATE FUNCTION public.vehicle_ledger_can_read() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND capability IN ('finance.management.prepare','finance.management.approve','finance.management.read')
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.vehicle_ledger_can_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_ledger_can_read() TO vmms_runtime;
CREATE TABLE public.vehicle_ledger_requests (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('account','journal','allocation','budget')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND length(payload::text)<=32000),
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,proposed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_ledger_decisions (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,request_id uuid NOT NULL,approved boolean NOT NULL,
 decided_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,reason text NOT NULL,
 PRIMARY KEY(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_ledger_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,decided_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_ledger_accounts (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,code text NOT NULL,
 class text NOT NULL CHECK(class IN ('asset','liability','equity','revenue','expense')),
 cost_behavior text CHECK(cost_behavior IN ('fixed','variable','direct')),request_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,code),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_ledger_requests(organisation_id,site_id,id),
 CHECK((class='expense')=(cost_behavior IS NOT NULL))
);
CREATE TABLE public.vehicle_ledger_journals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,request_id uuid NOT NULL,
 posting_date date NOT NULL,currency_code text NOT NULL,source_kind text NOT NULL,source_reference text NOT NULL,
 UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,source_kind,source_reference),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_ledger_requests(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_ledger_lines (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,journal_id uuid NOT NULL,line_no integer NOT NULL,
 account_id uuid NOT NULL,unit text NOT NULL CHECK(unit IN ('workshop','mobile','roadside-recovery','partner','parts','industrial','corporate')),
 debit_minor bigint NOT NULL CHECK(debit_minor>=0),credit_minor bigint NOT NULL CHECK(credit_minor>=0),
 CHECK((debit_minor>0)<>(credit_minor>0)),PRIMARY KEY(organisation_id,site_id,journal_id,line_no),
 FOREIGN KEY(organisation_id,site_id,journal_id) REFERENCES public.vehicle_ledger_journals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,account_id) REFERENCES public.vehicle_ledger_accounts(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_ledger_budgets (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,request_id uuid NOT NULL,unit text NOT NULL,
 account_id uuid NOT NULL,starts_on date NOT NULL,ends_on date NOT NULL,currency_code text NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>=0),budget_class text NOT NULL CHECK(budget_class IN ('capital','pre-opening','fixed','variable')),
 CHECK(ends_on>=starts_on),PRIMARY KEY(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_ledger_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,account_id) REFERENCES public.vehicle_ledger_accounts(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_ledger_requests','vehicle_ledger_decisions','vehicle_ledger_accounts','vehicle_ledger_journals','vehicle_ledger_lines','vehicle_ledger_budgets'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY ledger_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_ledger_can_read()) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_ledger_can_read())',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY ledger_invoice_source ON public.vehicle_invoice_revisions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_ledger_can_read());
CREATE POLICY ledger_payment_source ON public.finance_verified_external_payments FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_ledger_can_read());
CREATE POLICY ledger_credit_source ON public.vehicle_refund_credit_notes FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_ledger_can_read());
CREATE POLICY ledger_refund_source ON public.vehicle_refund_postings FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_ledger_can_read());
