-- No policy, grant or approval is seeded. Existing policies lack G2 requirements.
ALTER TABLE public.vehicle_technical_policy_packages ADD COLUMN g2_requirements jsonb
  CHECK (g2_requirements IS NULL OR jsonb_typeof(g2_requirements)='object');

ALTER TABLE public.work_order_technical_scope_reviews ADD CONSTRAINT technical_review_scope_identity
 UNIQUE(organisation_id,site_id,work_order_id,scope_revision_id,id);
CREATE TABLE public.work_order_g2_decisions (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, work_order_id uuid NOT NULL,
 technical_review_id uuid NOT NULL,
 scope_revision_id uuid NOT NULL, stage text NOT NULL CHECK(stage IN ('price','dispatch')),
 actor_id uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL, grant_revision integer NOT NULL,
 work_order_version integer NOT NULL CHECK(work_order_version>0), snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 2000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,work_order_id,scope_revision_id,stage),
 FOREIGN KEY(organisation_id,site_id,work_order_id,scope_revision_id)
   REFERENCES public.work_order_scope_revisions(organisation_id,site_id,work_order_id,id),
 FOREIGN KEY(organisation_id,site_id,work_order_id,scope_revision_id,technical_review_id)
   REFERENCES public.work_order_technical_scope_reviews(organisation_id,site_id,work_order_id,scope_revision_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.work_order_g2_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_g2_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY g2_decision_read ON public.work_order_g2_decisions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY g2_decision_insert ON public.work_order_g2_decisions FOR INSERT WITH CHECK
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND actor_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM public.staff_authority_grants g WHERE g.organisation_id=work_order_g2_decisions.organisation_id
  AND g.site_id=work_order_g2_decisions.site_id AND g.id=work_order_g2_decisions.grant_id
  AND g.staff_user_id=work_order_g2_decisions.actor_id AND g.grant_revision=work_order_g2_decisions.grant_revision
  AND g.capability=CASE work_order_g2_decisions.stage WHEN 'price' THEN 'work-order.review-scope-price'
    ELSE 'work-order.dispatch-authorized-scope' END
  AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
REVOKE ALL ON public.work_order_g2_decisions FROM PUBLIC;
GRANT SELECT,INSERT ON public.work_order_g2_decisions TO vmms_runtime;
CREATE TRIGGER g2_decisions_immutable BEFORE UPDATE OR DELETE ON public.work_order_g2_decisions
 FOR EACH ROW EXECUTE FUNCTION public.reject_work_order_scope_revision_mutation();

-- Lock an exact recorded grant while checking its current revision and revocation.
CREATE FUNCTION public.lock_g2_grant(cap text, person uuid, grant_id uuid DEFAULT NULL, revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('work-order.review-technical-scope','work-order.review-scope-price','work-order.dispatch-authorized-scope','work-order.execute-authorized-scope','technical.policy.draft','technical.policy.approve','technical.policy.withdraw','work-order.complete-technical','work-order.inspect-post-release')
   THEN RAISE EXCEPTION 'Unsupported G2 capability'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('g2-grant:'||nullif(current_setting('app.organisation_id',true),'')||':'||nullif(current_setting('app.site_id',true),'')||':'||person||':'||cap,0));
 IF grant_id IS NULL AND cap NOT IN ('work-order.execute-authorized-scope','work-order.complete-technical') AND person<>nullif(current_setting('app.actor_id',true),'')::uuid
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
REVOKE ALL ON FUNCTION public.lock_g2_grant(text,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_g2_grant(text,uuid,uuid,integer) TO vmms_runtime;

CREATE FUNCTION public.lock_g2_active_staff(person uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id
 JOIN public.sites site ON site.id=m.site_id
 WHERE m.user_id=person AND m.site_id=nullif(current_setting('app.site_id',true),'')::uuid
   AND site.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND m.active AND m.can_write AND u.active FOR SHARE OF m,u;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.lock_g2_active_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_g2_active_staff(uuid) TO vmms_runtime;

-- Registry writers serialize new revisions and revocations with G2 decisions.
CREATE FUNCTION public.serialize_g2_registry_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r record; key text;
BEGIN
 IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
 IF TG_TABLE_NAME='staff_authority_grants' THEN
   key:='g2-grant:'||r.organisation_id||':'||r.site_id||':'||r.staff_user_id||':'||r.capability;
 ELSE
   key:='g2-qualification:'||r.organisation_id||':'||r.site_id||':'||r.staff_user_id||':'||r.qualification_code;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(key,0));
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.serialize_g2_registry_change() FROM PUBLIC;
CREATE TRIGGER serialize_g2_grants BEFORE INSERT OR UPDATE OR DELETE ON public.staff_authority_grants
 FOR EACH ROW EXECUTE FUNCTION public.serialize_g2_registry_change();
CREATE TRIGGER serialize_g2_qualifications BEFORE INSERT OR UPDATE OR DELETE ON public.staff_qualifications
 FOR EACH ROW EXECUTE FUNCTION public.serialize_g2_registry_change();

CREATE FUNCTION public.lock_g2_qualification(person uuid, code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('g2-qualification:'||
  nullif(current_setting('app.organisation_id',true),'')||':'||nullif(current_setting('app.site_id',true),'')||
  ':'||person||':'||code,0));
 RETURN public.lock_current_vehicle_task_qualification(person,code);
END $$;
REVOKE ALL ON FUNCTION public.lock_g2_qualification(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_g2_qualification(uuid,text) TO vmms_runtime;

DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('||
 prior||' OR action = ''vehicle-technical-policy-read-prepared'')';
END $$;
