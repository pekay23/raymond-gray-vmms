-- Technical review is an independent, non-dispatch decision.
ALTER TABLE public.work_order_scope_payer_responses
  ADD CONSTRAINT payer_response_scope_identity UNIQUE
    (organisation_id,site_id,work_order_id,scope_revision_id,id);
CREATE TABLE public.work_order_technical_scope_reviews (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  scope_revision_id uuid NOT NULL,
  payer_response_id uuid NOT NULL,
  scope_digest text NOT NULL CHECK (scope_digest ~ '^[0-9a-f]{64}$'),
  policy_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES public.staff_users(id),
  grant_id uuid NOT NULL,
  grant_revision integer NOT NULL CHECK (grant_revision > 0),
  qualification_id uuid NOT NULL,
  qualification_revision integer NOT NULL CHECK (qualification_revision > 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,work_order_id,scope_revision_id),
  FOREIGN KEY (organisation_id,site_id,work_order_id,scope_revision_id)
    REFERENCES public.work_order_scope_revisions(organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id,scope_revision_id,payer_response_id)
    REFERENCES public.work_order_scope_payer_responses(organisation_id,site_id,work_order_id,scope_revision_id,id),
  FOREIGN KEY (organisation_id,site_id,policy_id)
    REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,qualification_id)
    REFERENCES public.staff_qualifications(organisation_id,site_id,id)
);
ALTER TABLE public.work_order_technical_scope_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_technical_scope_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY technical_scope_review_site ON public.work_order_technical_scope_reviews
  FOR SELECT
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY technical_scope_review_insert ON public.work_order_technical_scope_reviews
  FOR INSERT
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND reviewer_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=work_order_technical_scope_reviews.organisation_id
        AND g.site_id=work_order_technical_scope_reviews.site_id AND g.id=grant_id
        AND g.staff_user_id=work_order_technical_scope_reviews.reviewer_id
        AND g.grant_revision=work_order_technical_scope_reviews.grant_revision
        AND g.capability='work-order.review-technical-scope' AND g.revoked_at IS NULL
        AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
REVOKE ALL ON public.work_order_technical_scope_reviews FROM PUBLIC;
GRANT SELECT,INSERT ON public.work_order_technical_scope_reviews TO vmms_runtime;
CREATE TRIGGER technical_scope_reviews_immutable BEFORE UPDATE OR DELETE
  ON public.work_order_technical_scope_reviews FOR EACH ROW
  EXECUTE FUNCTION public.reject_work_order_scope_revision_mutation();

CREATE FUNCTION public.lock_g2_technical_review_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='work-order.review-technical-scope'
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
REVOKE ALL ON FUNCTION public.lock_g2_technical_review_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_g2_technical_review_grant() TO vmms_runtime;
