-- External booking claims are preserved without asserting VIN, payer or consent authority.
ALTER TABLE public.platform_vehicle_booking_links
  ADD CONSTRAINT platform_vehicle_booking_links_site_id_unique UNIQUE (organisation_id,site_id,id);
CREATE TABLE public.platform_vehicle_booking_reported_facts (
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  booking_link_id uuid NOT NULL,
  reported_vin text CHECK (reported_vin IS NULL OR length(reported_vin) <= 32),
  reported_year integer CHECK (reported_year BETWEEN 1886 AND 2200),
  reported_powertrain text CHECK (reported_powertrain IS NULL OR length(reported_powertrain) <= 80),
  reported_mileage_km integer CHECK (reported_mileage_km BETWEEN 0 AND 10000000),
  reported_mobility text CHECK (reported_mobility IN ('mobile','immobile','unknown')),
  reported_safety_risks text CHECK (reported_safety_risks IS NULL OR length(reported_safety_risks) <= 2000),
  reported_location text CHECK (reported_location IS NULL OR length(reported_location) <= 500),
  reported_payer text CHECK (reported_payer IS NULL OR length(reported_payer) <= 500),
  reported_consent_reference text CHECK (reported_consent_reference IS NULL OR length(reported_consent_reference) <= 160),
  reported_consent_scope text CHECK (reported_consent_scope IS NULL OR length(reported_consent_scope) <= 500),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organisation_id,site_id,booking_link_id),
  FOREIGN KEY (organisation_id,site_id,booking_link_id)
    REFERENCES public.platform_vehicle_booking_links(organisation_id,site_id,id)
);
ALTER TABLE public.platform_vehicle_booking_reported_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_vehicle_booking_reported_facts FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_booking_reported_facts_scope ON public.platform_vehicle_booking_reported_facts
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.platform_vehicle_booking_reported_facts FROM PUBLIC;
GRANT SELECT,INSERT ON public.platform_vehicle_booking_reported_facts TO vmms_runtime;
