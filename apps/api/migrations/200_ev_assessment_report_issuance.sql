-- Enable scoped, command-controlled draft and issue writes. No report is issued by migration.
CREATE POLICY ev_cases_update ON public.ev_assessment_cases FOR UPDATE
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY ev_revisions_insert ON public.ev_assessment_revisions FOR INSERT
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.ev_assessment_cases c
      WHERE c.organisation_id=ev_assessment_revisions.organisation_id
        AND c.site_id=ev_assessment_revisions.site_id
        AND c.id=ev_assessment_revisions.case_id));
GRANT UPDATE ON public.ev_assessment_cases TO vmms_runtime;
GRANT INSERT ON public.ev_assessment_revisions TO vmms_runtime;
