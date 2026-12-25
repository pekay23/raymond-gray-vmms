-- Independent Vehicle Services source boundary. Empty by default; no grant is provisioned.
CREATE TABLE public.vehicle_services_booking_links (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL, site_id uuid NOT NULL,
  external_booking_id text NOT NULL CHECK (length(btrim(external_booking_id)) BETWEEN 1 AND 160),
  external_booking_reference text NOT NULL CHECK (external_booking_reference ~ '^RGVS-[0-9]{5,12}$'),
  service_code text NOT NULL CHECK (service_code IN ('routine-service','repair','diagnostics','roadside','recovery','inspection','ev-hybrid','workshop','insurer-assessment')),
  request_id uuid NOT NULL,
  applied_revision integer NOT NULL CHECK (applied_revision>0),
  applied_body_sha256 text NOT NULL CHECK (applied_body_sha256 ~ '^[a-f0-9]{64}$'),
  reported_facts jsonb NOT NULL CHECK (jsonb_typeof(reported_facts)='object'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organisation_id,site_id,external_booking_id),
  UNIQUE(organisation_id,site_id,external_booking_reference),
  UNIQUE(organisation_id,site_id,request_id),
  FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_services_booking_deliveries (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, delivery_id uuid NOT NULL,
  external_booking_id text NOT NULL,
  source_revision integer NOT NULL CHECK (source_revision>0),
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('created','already-applied','needs-review')),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organisation_id,site_id,delivery_id),
  FOREIGN KEY(organisation_id,site_id,external_booking_id)
    REFERENCES public.vehicle_services_booking_links(organisation_id,site_id,external_booking_id)
);
CREATE INDEX vehicle_services_booking_revision
  ON public.vehicle_services_booking_deliveries(organisation_id,site_id,external_booking_id,source_revision);
ALTER TABLE public.vehicle_services_booking_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_services_booking_links FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_services_booking_links_scope ON public.vehicle_services_booking_links
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
ALTER TABLE public.vehicle_services_booking_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_services_booking_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_services_booking_deliveries_scope ON public.vehicle_services_booking_deliveries
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_services_booking_links,public.vehicle_services_booking_deliveries FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_services_booking_links,public.vehicle_services_booking_deliveries TO vmms_runtime;

-- Preserve the current reviewed grant-lock implementation and existing capability allow-list.
CREATE OR REPLACE FUNCTION public.lock_vehicle_operation_grant(capability_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF capability_name NOT IN ('platform.booking.intake','platform.booking.tracking','partner.claim.review','partner.claim.settle','partner.agreement.approve','partner.manager.assign','platform.transfer.review','finance.report.read','finance.invoice.read','finance.policy.approve','finance.source.propose','finance.source.approve',
    'invoice.check','invoice.issue','payment.allocate','receipt.issue','schedule.reservation.create',
    'payment.verify','ev.assessment.draft','ev.assessment.issue','vehicle-services.booking.intake','vehicle-services.booking.tracking') THEN
    RAISE EXCEPTION 'Unsupported vehicle operation capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
    WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability=capability_name
    ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND OR selected.revoked_at IS NOT NULL OR selected.valid_from>clock_timestamp()
     OR (selected.valid_until IS NOT NULL AND selected.valid_until<=clock_timestamp()) THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(selected);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_operation_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_operation_grant(text) TO vmms_runtime;
