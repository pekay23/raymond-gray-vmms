-- Pay periods remain empty until a separate approved calculation posts statements.
-- Runtime can only advance an already approved period to locked.
CREATE POLICY remuneration_period_lock ON public.remuneration_periods
  FOR UPDATE
  USING (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND state='approved'
    AND EXISTS (
      SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=remuneration_periods.organisation_id
        AND g.site_id=remuneration_periods.site_id
        AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND g.capability='payroll.period.lock'
        AND g.revoked_at IS NULL
        AND g.valid_from<=clock_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
    )
  )
  WITH CHECK (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND state='locked'
    AND locked_by=nullif(current_setting('app.actor_id',true),'')::uuid
    AND locked_at IS NOT NULL
  );
GRANT UPDATE (state,locked_by,locked_at) ON public.remuneration_periods TO vmms_runtime;
