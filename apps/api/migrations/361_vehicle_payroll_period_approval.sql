ALTER TABLE public.remuneration_periods ADD COLUMN approval_grant_id uuid,
  ADD COLUMN approval_grant_revision integer;
ALTER TABLE public.remuneration_periods
  ADD CONSTRAINT remuneration_period_approval_grant_fk FOREIGN KEY (organisation_id,site_id,approval_grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  ADD CONSTRAINT remuneration_period_approval_snapshot CHECK (
    state='draft' OR (approval_grant_id IS NOT NULL AND approval_grant_revision>0)) NOT VALID;
CREATE POLICY remuneration_period_approve ON public.remuneration_periods FOR UPDATE
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND state='draft')
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND state='approved'
    AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid
    AND approval_grant_id IS NOT NULL AND approval_grant_revision>0);
GRANT UPDATE (state,approved_by,approved_at,approval_grant_id,approval_grant_revision) ON public.remuneration_periods TO vmms_runtime;
CREATE FUNCTION public.lock_vehicle_payroll_approve_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='payroll.period.approve'
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM public.staff_authority_grants newer
      WHERE newer.organisation_id=g.organisation_id AND newer.site_id=g.site_id
        AND newer.staff_user_id=g.staff_user_id AND newer.capability=g.capability
        AND newer.grant_revision>g.grant_revision)
  ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_vehicle_payroll_approve_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_payroll_approve_grant() TO vmms_runtime;
CREATE POLICY remuneration_statements_approval_read ON public.remuneration_statement_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=remuneration_statement_revisions.organisation_id
      AND g.site_id=remuneration_statement_revisions.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability='payroll.period.approve'
      AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
