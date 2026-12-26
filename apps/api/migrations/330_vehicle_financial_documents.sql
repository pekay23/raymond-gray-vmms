CREATE FUNCTION public.lock_vehicle_document_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('finance.document.prepare','finance.document.approve','finance.contact.verify','finance.document-send','finance.document.read','finance.document-deliver') THEN RAISE EXCEPTION 'Unsupported document capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability=cap ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_document_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_document_grant(text) TO vmms_runtime;
CREATE FUNCTION public.vehicle_document_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND capability IN ('finance.document.prepare','finance.document.approve','finance.contact.verify','finance.document-send','finance.document.read','finance.document-deliver')
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.vehicle_document_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_document_access() TO vmms_runtime;
CREATE TABLE public.vehicle_document_requests (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('profile','contact','document')),
 payload jsonb NOT NULL,proposed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,proposed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_document_decisions (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,request_id uuid NOT NULL,approved boolean NOT NULL,
 decided_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,
 PRIMARY KEY(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_document_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,decided_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_financial_artifacts (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,source_kind text NOT NULL CHECK(source_kind IN ('invoice','receipt')),
 source_id uuid NOT NULL,snapshot jsonb NOT NULL,pdf bytea NOT NULL,sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,source_kind,source_id),
 FOREIGN KEY(organisation_id,site_id,id) REFERENCES public.vehicle_document_requests(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_document_delivery_intents (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,artifact_id uuid NOT NULL,contact_id uuid NOT NULL,
 sender_reference text NOT NULL,requested_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(organisation_id,site_id,artifact_id,contact_id),UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,artifact_id) REFERENCES public.vehicle_financial_artifacts(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,contact_id) REFERENCES public.vehicle_document_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,requested_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_document_delivery_attempts (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,intent_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('delivered','failed')),provider_reference text NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id,intent_id) REFERENCES public.vehicle_document_delivery_intents(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX vehicle_document_delivered_once ON public.vehicle_document_delivery_attempts(organisation_id,site_id,intent_id) WHERE outcome='delivered';
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_document_requests','vehicle_document_decisions','vehicle_financial_artifacts','vehicle_document_delivery_intents','vehicle_document_delivery_attempts'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY document_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_document_access()) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_document_access())',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY document_invoice_source ON public.vehicle_invoice_revisions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_document_access());
CREATE POLICY document_receipt_source ON public.vehicle_receipts FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_document_access());
