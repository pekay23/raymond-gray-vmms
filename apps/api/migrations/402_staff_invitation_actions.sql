-- Isolated candidate. Review numbering against the catchment release before integration.
CREATE TABLE public.staff_invitation_actions (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('resend','cancel')),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','completed','failed')),
 requested_by uuid NOT NULL REFERENCES public.staff_users(id),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 lease_token uuid, lease_until timestamptz, retry_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 result_state text CHECK(result_state IN ('invitation_sent','delivery_uncertain','cancelled')),
 completed_at timestamptz, worker_principal text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.staff_account_provisioning_requests(organisation_id,site_id,id),
 CHECK ((state='processing')=(lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE UNIQUE INDEX staff_invitation_one_pending ON public.staff_invitation_actions(request_id) WHERE state IN ('queued','processing');
CREATE UNIQUE INDEX staff_invitation_one_resend ON public.staff_invitation_actions(request_id) WHERE action='resend';
ALTER TABLE public.staff_invitation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_invitation_actions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_invitation_actions FROM PUBLIC,vmms_runtime;
GRANT SELECT ON public.staff_invitation_actions TO vmms_runtime,vmms_identity_function_owner;
GRANT INSERT ON public.staff_invitation_actions TO vmms_identity_function_owner;
CREATE POLICY invitation_actions_scope ON public.staff_invitation_actions
 TO PUBLIC
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
GRANT SELECT,UPDATE ON public.staff_invitation_actions TO vmms_staff_account_function_owner;
CREATE POLICY invitation_actions_worker ON public.staff_invitation_actions TO vmms_staff_account_function_owner
 USING (pg_has_role(session_user,'vmms_staff_account_worker','member'))
 WITH CHECK (pg_has_role(session_user,'vmms_staff_account_worker','member'));
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT SELECT ON public.staff_invitation_actions TO vmms_cf_runtime;
 END IF;
END $$;

GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;
CREATE FUNCTION public.enqueue_staff_invitation_action(p_id uuid,p_request uuid,p_revision integer,p_action text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 org uuid:=nullif(current_setting('app.organisation_id',true),'')::uuid;
 site uuid:=nullif(current_setting('app.site_id',true),'')::uuid;
 r public.staff_account_provisioning_requests%ROWTYPE;
BEGIN
 IF actor IS NULL OR org IS NULL OR site IS NULL OR p_revision IS NULL OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('resend','cancel')
 OR NOT EXISTS(SELECT 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id AND u.active
   WHERE m.user_id=actor AND m.site_id=site AND m.active AND m.can_write)
 OR NOT EXISTS(SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles rp ON rp.code=p.role_code AND rp.active
   WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor AND p.role_code='vmms-operator' AND p.state='active')
 THEN RAISE EXCEPTION 'operator required' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.staff_account_provisioning_requests
   WHERE id=p_request AND organisation_id=org AND site_id=site FOR UPDATE;
 IF NOT FOUND OR r.revision<>p_revision OR r.state<>'invitation-issued'
 OR r.remote_state IS NULL OR r.remote_state NOT IN ('invitation_sent','delivery_uncertain')
 OR EXISTS(SELECT 1 FROM public.staff_verified_enrollments e WHERE e.request_id=r.id)
 OR EXISTS(SELECT 1 FROM public.staff_invitation_actions a WHERE a.request_id=r.id
    AND (a.state IN ('queued','processing') OR (a.action='resend' AND p_action='resend')))
 THEN RAISE EXCEPTION 'invitation changed or action unavailable' USING ERRCODE='40001'; END IF;
 INSERT INTO public.staff_invitation_actions(id,organisation_id,site_id,request_id,action,requested_by)
 VALUES(p_id,org,site,p_request,p_action,actor);
 UPDATE public.staff_account_provisioning_requests SET remote_state=NULL,revision=revision+1,updated_at=clock_timestamp()
 WHERE id=p_request;
 RETURN r.revision+1;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_staff_invitation_action(uuid,uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_staff_invitation_action(uuid,uuid,integer,text) TO vmms_runtime;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
 GRANT EXECUTE ON FUNCTION public.enqueue_staff_invitation_action(uuid,uuid,integer,text) TO vmms_cf_runtime;
END IF; END $$;
ALTER FUNCTION public.enqueue_staff_invitation_action(uuid,uuid,integer,text) OWNER TO vmms_identity_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;

GRANT vmms_staff_account_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_staff_account_function_owner;
CREATE FUNCTION public.claim_staff_invitation_action(p_seconds integer)
RETURNS TABLE(action_id uuid,request_id uuid,action text,lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.staff_invitation_actions%ROWTYPE;
BEGIN
 IF NOT pg_has_role(session_user,'vmms_staff_account_worker','member') OR p_seconds NOT BETWEEN 10 AND 600
 THEN RAISE EXCEPTION 'worker required' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.staff_invitation_actions q
 WHERE (q.state='queued' AND q.retry_at<=clock_timestamp()) OR (q.state='processing' AND q.lease_until<=clock_timestamp())
 ORDER BY q.created_at,q.id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.staff_invitation_actions q SET state='processing',attempts=q.attempts+1,
 lease_token=gen_random_uuid(),lease_until=clock_timestamp()+make_interval(secs=>p_seconds)
 WHERE q.id=a.id RETURNING q.* INTO a;
 RETURN QUERY SELECT a.id,a.request_id,a.action,a.lease_token;
END $$;
CREATE FUNCTION public.complete_staff_invitation_action(p_id uuid,p_lease uuid,p_result text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.staff_invitation_actions%ROWTYPE;
BEGIN
 IF NOT pg_has_role(session_user,'vmms_staff_account_worker','member')
 OR p_result IS NULL OR p_result NOT IN ('invitation_sent','delivery_uncertain','cancelled','retry','failed')
 THEN RAISE EXCEPTION 'invalid worker result' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.staff_invitation_actions q WHERE q.id=p_id AND q.state='processing' AND q.lease_token=p_lease FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF (a.action='cancel' AND p_result IN ('invitation_sent','delivery_uncertain'))
 OR (a.action='resend' AND p_result='cancelled') THEN RAISE EXCEPTION 'invalid action result' USING ERRCODE='42501'; END IF;
 IF p_result='retry' AND a.attempts<5 THEN
  UPDATE public.staff_invitation_actions SET state='queued',lease_token=NULL,lease_until=NULL,
   retry_at=clock_timestamp()+interval '30 seconds' WHERE id=a.id;
  RETURN true;
 END IF;
 UPDATE public.staff_invitation_actions SET state=CASE WHEN p_result IN ('retry','failed') THEN 'failed' ELSE 'completed' END,
 result_state=CASE WHEN p_result IN ('retry','failed') THEN NULL ELSE p_result END,lease_token=NULL,lease_until=NULL,
 completed_at=clock_timestamp(),worker_principal=session_user WHERE id=a.id;
 UPDATE public.staff_account_provisioning_requests SET
 remote_state=CASE WHEN p_result IN ('retry','failed') THEN 'manual_review' WHEN p_result='cancelled' THEN 'failed' ELSE p_result END,
 state=CASE WHEN p_result IN ('retry','failed','cancelled') THEN 'failed' ELSE state END,
 revision=revision+1,retry_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=a.request_id AND state='invitation-issued';
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.claim_staff_invitation_action(integer),public.complete_staff_invitation_action(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_staff_invitation_action(integer),public.complete_staff_invitation_action(uuid,uuid,text) TO vmms_staff_account_worker;
ALTER FUNCTION public.claim_staff_invitation_action(integer) OWNER TO vmms_staff_account_function_owner;
ALTER FUNCTION public.complete_staff_invitation_action(uuid,uuid,text) OWNER TO vmms_staff_account_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_staff_account_function_owner;
REVOKE vmms_staff_account_function_owner FROM CURRENT_USER;
-- Prevent a concurrent observation from restoring enrollment while an action is pending.
CREATE FUNCTION public.guard_staff_invitation_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.remote_state='enrolled' AND EXISTS(SELECT 1 FROM public.staff_invitation_actions a
   WHERE a.request_id=NEW.id AND a.state IN ('queued','processing'))
 THEN RAISE EXCEPTION 'invitation action pending' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_staff_invitation_observation() FROM PUBLIC;
CREATE TRIGGER guard_staff_invitation_observation BEFORE UPDATE ON public.staff_account_provisioning_requests
 FOR EACH ROW EXECUTE FUNCTION public.guard_staff_invitation_observation();
