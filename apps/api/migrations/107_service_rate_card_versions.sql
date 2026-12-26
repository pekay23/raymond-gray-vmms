-- Storage for reviewed service tariffs. Empty by default. This migration does
-- not publish a tariff, create a grant, or enable a billing route.
CREATE TABLE public.service_rate_card_versions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  service_code text NOT NULL CHECK (service_code IN ('routine-service','repair-callout','roadside-callout')),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  revision_number integer NOT NULL CHECK (revision_number > 0),
  state text NOT NULL CHECK (state IN ('draft','approved','withdrawn')),
  effective_from timestamptz NOT NULL,
  effective_until timestamptz,
  attendance_minor bigint NOT NULL CHECK (attendance_minor >= 0),
  included_minutes integer NOT NULL CHECK (included_minutes BETWEEN 0 AND 1440),
  additional_hour_minor bigint NOT NULL CHECK (additional_hour_minor >= 0),
  diagnostic_minor bigint NOT NULL CHECK (diagnostic_minor >= 0),
  approval_reference text,
  approval_grant_id uuid,
  approval_grant_revision integer CHECK (approval_grant_revision > 0),
  approved_by uuid REFERENCES public.staff_users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_until > effective_from),
  CHECK ((state='approved' AND approved_by IS NOT NULL AND approved_at IS NOT NULL
          AND approval_reference IS NOT NULL
          AND length(btrim(approval_reference)) BETWEEN 1 AND 500
          AND approval_grant_id IS NOT NULL AND approval_grant_revision IS NOT NULL)
      OR (state<>'approved' AND approved_by IS NULL AND approved_at IS NULL
          AND approval_reference IS NULL AND approval_grant_id IS NULL
          AND approval_grant_revision IS NULL)),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,service_code,currency_code,revision_number),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,approval_grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);

CREATE INDEX service_rate_card_versions_effective
  ON public.service_rate_card_versions
    (organisation_id,site_id,service_code,currency_code,effective_from DESC)
  WHERE state='approved';

ALTER TABLE public.service_rate_card_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_rate_card_versions FORCE ROW LEVEL SECURITY;

CREATE POLICY service_rate_card_versions_read
  ON public.service_rate_card_versions FOR SELECT USING (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND m.site_id=service_rate_card_versions.site_id AND m.active
    )
    AND EXISTS (
      SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=service_rate_card_versions.organisation_id
        AND g.site_id=service_rate_card_versions.site_id
        AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND g.capability='finance.rate-card.read'
        AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
        AND NOT EXISTS (
          SELECT 1 FROM public.staff_authority_grants newer
          WHERE newer.organisation_id=g.organisation_id
            AND newer.site_id=g.site_id
            AND newer.staff_user_id=g.staff_user_id
            AND newer.capability=g.capability
            AND newer.grant_revision>g.grant_revision
        )
    )
  );

CREATE FUNCTION public.reject_service_rate_card_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'service rate card versions are immutable';
END
$$;
REVOKE ALL ON FUNCTION public.reject_service_rate_card_change() FROM PUBLIC;
CREATE TRIGGER service_rate_card_versions_immutable
  BEFORE UPDATE OR DELETE ON public.service_rate_card_versions
  FOR EACH ROW EXECUTE FUNCTION public.reject_service_rate_card_change();

REVOKE ALL ON public.service_rate_card_versions FROM PUBLIC;
GRANT SELECT ON public.service_rate_card_versions TO vmms_runtime;
