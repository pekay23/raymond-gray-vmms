-- Site policy and work-order permits are append-only. This migration grants no
-- staff qualification or authority and does not activate an HV policy.
CREATE TABLE public.hv_permit_history (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  aggregate_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('policy','permit')),
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (
    (kind='policy' AND state IN ('draft','approved','withdrawn')) OR
    (kind='permit' AND state IN ('proposed','issued','suspended','closed','revoked'))),
  technical_policy_id uuid NOT NULL,
  work_order_id uuid,
  actor_id uuid NOT NULL REFERENCES public.staff_users(id),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind='policy' AND work_order_id IS NULL) OR (kind='permit' AND work_order_id IS NOT NULL)),
  UNIQUE (organisation_id,site_id,aggregate_id,revision),
  FOREIGN KEY (organisation_id,site_id,aggregate_id) REFERENCES public.aggregate_roots(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,technical_policy_id) REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id)
);
CREATE INDEX hv_permit_history_lookup ON public.hv_permit_history
 (organisation_id,site_id,kind,technical_policy_id,work_order_id,aggregate_id,revision DESC);
ALTER TABLE public.hv_permit_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hv_permit_history FORCE ROW LEVEL SECURITY;
CREATE POLICY hv_permit_scope ON public.hv_permit_history
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND actor_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=hv_permit_history.organisation_id AND g.site_id=hv_permit_history.site_id
       AND g.staff_user_id=hv_permit_history.actor_id
       AND g.capability=CASE WHEN kind='policy' THEN CASE state
        WHEN 'draft' THEN 'technical.policy.draft' WHEN 'approved' THEN 'technical.policy.approve'
        WHEN 'withdrawn' THEN 'technical.policy.withdraw' END
       ELSE CASE state WHEN 'proposed' THEN 'hv.permit.issue' WHEN 'issued' THEN 'hv.permit.review'
        WHEN 'suspended' THEN 'hv.permit.suspend' WHEN 'closed' THEN 'hv.permit.close'
        WHEN 'revoked' THEN 'hv.permit.revoke' END END
       AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
       AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
       AND NOT EXISTS(SELECT 1 FROM public.staff_authority_grants newer
        WHERE newer.organisation_id=g.organisation_id AND newer.site_id=g.site_id
         AND newer.staff_user_id=g.staff_user_id AND newer.capability=g.capability
         AND newer.grant_revision>g.grant_revision)));
CREATE FUNCTION public.check_hv_permit_transition() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE prior public.hv_permit_history;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('hv-history:'||NEW.organisation_id||':'||NEW.site_id||':'||NEW.aggregate_id,0));
 SELECT * INTO prior FROM public.hv_permit_history WHERE organisation_id=NEW.organisation_id
  AND site_id=NEW.site_id AND aggregate_id=NEW.aggregate_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.revision<>1 OR (NEW.kind='policy' AND NEW.state<>'draft') OR (NEW.kind='permit' AND NEW.state<>'proposed') THEN
   RAISE EXCEPTION 'Invalid initial HV state' USING ERRCODE='23514';
  END IF;
 ELSE
  IF NEW.revision<>prior.revision+1 OR NEW.kind<>prior.kind
    OR NEW.technical_policy_id<>prior.technical_policy_id OR NEW.work_order_id IS DISTINCT FROM prior.work_order_id
    OR NOT ((NEW.kind='policy' AND ((prior.state='draft' AND NEW.state IN ('approved','withdrawn'))
      OR (prior.state='approved' AND NEW.state='withdrawn')))
     OR (NEW.kind='permit' AND ((prior.state='proposed' AND NEW.state IN ('issued','revoked'))
      OR (prior.state='issued' AND NEW.state IN ('suspended','closed','revoked'))
      OR (prior.state='suspended' AND NEW.state IN ('closed','revoked')))))
    OR (NEW.state IN ('approved','issued') AND NEW.actor_id=prior.actor_id) THEN
   RAISE EXCEPTION 'Invalid HV state transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_hv_permit_transition() FROM PUBLIC;
CREATE TRIGGER hv_permit_transition BEFORE INSERT ON public.hv_permit_history
 FOR EACH ROW EXECUTE FUNCTION public.check_hv_permit_transition();
REVOKE ALL ON public.hv_permit_history FROM PUBLIC;
GRANT SELECT,INSERT ON public.hv_permit_history TO vmms_runtime;
CREATE FUNCTION public.reject_hv_permit_history_mutation() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'HV permit history is immutable' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.reject_hv_permit_history_mutation() FROM PUBLIC;
CREATE TRIGGER hv_permit_history_immutable BEFORE UPDATE OR DELETE ON public.hv_permit_history
 FOR EACH ROW EXECUTE FUNCTION public.reject_hv_permit_history_mutation();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT SELECT,INSERT ON public.hv_permit_history TO vmms_cf_runtime;
 END IF;
END $$;

CREATE FUNCTION public.lock_hv_permit_grant(cap text, person uuid, grant_id uuid DEFAULT NULL, revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('hv.permit.issue','hv.permit.review','hv.permit.suspend','hv.permit.close','hv.permit.revoke')
   THEN RAISE EXCEPTION 'Unsupported G2 capability'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('g2-grant:'||nullif(current_setting('app.organisation_id',true),'')||':'||nullif(current_setting('app.site_id',true),'')||':'||person||':'||cap,0));
 IF grant_id IS NULL AND person<>nullif(current_setting('app.actor_id',true),'')::uuid
   THEN RAISE EXCEPTION 'Only own current grant may be selected'; END IF;
 SELECT x.* INTO g FROM public.staff_authority_grants x
 WHERE x.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND x.site_id=nullif(current_setting('app.site_id',true),'')::uuid
   AND x.staff_user_id=person AND x.capability=cap AND (grant_id IS NULL OR (x.id=grant_id AND x.grant_revision=revision))
   AND x.revoked_at IS NULL AND x.valid_from<=clock_timestamp()
   AND (x.valid_until IS NULL OR x.valid_until>clock_timestamp())
   AND NOT EXISTS(SELECT 1 FROM public.staff_authority_grants newer WHERE newer.organisation_id=x.organisation_id
    AND newer.site_id=x.site_id AND newer.staff_user_id=x.staff_user_id AND newer.capability=x.capability
    AND newer.grant_revision>x.grant_revision)
 ORDER BY x.grant_revision DESC,x.id LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_hv_permit_grant(text,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_hv_permit_grant(text,uuid,uuid,integer) TO vmms_runtime;

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.lock_hv_permit_grant(text,uuid,uuid,integer) TO vmms_cf_runtime;
 END IF;
END $$;
