-- Platform booking identities are retained alongside the operational request.
-- Empty by default. No public intake or integration credential is enabled here.
CREATE TABLE public.platform_vehicle_booking_links (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  source_system text NOT NULL CHECK (source_system='raymond-gray-platform'),
  external_booking_id text NOT NULL CHECK (length(btrim(external_booking_id)) BETWEEN 1 AND 160),
  service_code text NOT NULL CHECK (service_code IN
    ('routine-service','repair','diagnostics','roadside','recovery','inspection','ev-hybrid','workshop','insurer-assessment')),
  external_booking_reference text NOT NULL CHECK (external_booking_reference ~ '^RGV-[0-9]{5,12}$'),
  request_id uuid NOT NULL,
  applied_revision integer NOT NULL CHECK (applied_revision > 0),
  applied_body_sha256 text NOT NULL CHECK (applied_body_sha256 ~ '^[a-f0-9]{64}$'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,source_system,external_booking_id),
  UNIQUE (organisation_id,site_id,source_system,external_booking_reference),
  UNIQUE (organisation_id,site_id,request_id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,request_id)
    REFERENCES public.service_requests(organisation_id,site_id,id)
);

CREATE TABLE public.platform_vehicle_booking_deliveries (
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  source_system text NOT NULL CHECK (source_system='raymond-gray-platform'),
  external_booking_id text NOT NULL CHECK (length(btrim(external_booking_id)) BETWEEN 1 AND 160),
  source_revision integer NOT NULL CHECK (source_revision > 0),
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('created','already-applied','updated','needs-review','rejected')),
  request_id uuid,
  failure_code text CHECK (failure_code IS NULL OR length(failure_code) BETWEEN 1 AND 80),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organisation_id,site_id,delivery_id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,request_id)
    REFERENCES public.service_requests(organisation_id,site_id,id)
);

CREATE INDEX platform_vehicle_booking_deliveries_review
  ON public.platform_vehicle_booking_deliveries
    (organisation_id,site_id,received_at DESC)
  WHERE outcome IN ('needs-review','rejected');

ALTER TABLE public.platform_vehicle_booking_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_vehicle_booking_links FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_vehicle_booking_links_scope ON public.platform_vehicle_booking_links
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);

ALTER TABLE public.platform_vehicle_booking_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_vehicle_booking_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_vehicle_booking_deliveries_scope ON public.platform_vehicle_booking_deliveries
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);

REVOKE ALL ON public.platform_vehicle_booking_links, public.platform_vehicle_booking_deliveries FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.platform_vehicle_booking_links, public.platform_vehicle_booking_deliveries TO vmms_runtime;
