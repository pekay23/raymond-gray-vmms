ALTER TABLE public.remuneration_periods
  ADD COLUMN prepared_by uuid REFERENCES public.staff_users(id);
ALTER TABLE public.remuneration_periods ALTER COLUMN prepared_by SET NOT NULL;
CREATE POLICY remuneration_period_prepare ON public.remuneration_periods FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND prepared_by=nullif(current_setting('app.actor_id',true),'')::uuid
  AND state='draft' AND approved_by IS NULL AND locked_by IS NULL
  AND policy_revision_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=remuneration_periods.organisation_id
      AND g.site_id=remuneration_periods.site_id
      AND g.staff_user_id=remuneration_periods.prepared_by
      AND g.capability='payroll.period.prepare'
      AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
GRANT INSERT ON public.remuneration_periods TO vmms_runtime;
