-- The worker may observe enrollment. Only an authorised VMMS command may activate access.
INSERT INTO public.staff_role_profiles(code,label,description,assignable_by_head) VALUES
 ('managing-director','Managing Director','Views service centre summaries and independently authorised reports.',true),
 ('general-manager','General Manager','Views service centre summaries and independently authorised reports.',true),
 ('dispatcher','Dispatcher','Coordinates service requests and callbacks at the site.',true),
 ('ev-hv-specialist','EV and HV Specialist','Reviews vehicle learning and assessment within separately approved authority.',true),
 ('hr','Human Resources','Manages personnel workflows with current HR authority.',true),
 ('payroll-preparer','Payroll Preparer','Prepares payroll records with current payroll authority.',true),
 ('payroll-approver','Payroll Approver','Reviews payroll with current independent approval authority.',true),
 ('billing','Billing','Prepares billing records with current finance authority.',true),
 ('finance-approver','Finance Approver','Reviews financial decisions with current independent authority.',true),
 ('auditor','Auditor','Reviews reports within separately approved read authority.',true),
 ('partner-administrator','Partner Administrator','Uses named partner agreements for claim submission.',true),
 ('partner-technician','Partner Technician','Views only their approved partner reservations.',true);

-- External accounts cannot acquire internal staff roles, or the reverse, at the same site.
CREATE FUNCTION public.check_staff_role_audience() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE audience text; existing text;
BEGIN
  IF NEW.state<>'active' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('workforce:'||NEW.organisation_id||':'||NEW.site_id,0));
  audience:=CASE WHEN NEW.role_code='vmms-operator' THEN 'operator'
    WHEN NEW.role_code IN ('partner-administrator','partner-technician') THEN 'partner' ELSE 'staff' END;
  SELECT CASE WHEN p.role_code='vmms-operator' THEN 'operator'
    WHEN p.role_code IN ('partner-administrator','partner-technician') THEN 'partner' ELSE 'staff' END
    INTO existing FROM public.staff_role_placements p
    WHERE p.organisation_id=NEW.organisation_id AND p.site_id=NEW.site_id
      AND p.staff_user_id=NEW.staff_user_id AND p.state='active' AND p.id<>NEW.id
      AND (CASE WHEN p.role_code='vmms-operator' THEN 'operator'
        WHEN p.role_code IN ('partner-administrator','partner-technician') THEN 'partner' ELSE 'staff' END)<>audience LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'staff role audiences must remain separate' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_staff_role_audience() FROM PUBLIC;
CREATE TRIGGER staff_role_audience BEFORE INSERT OR UPDATE OF role_code,state,staff_user_id
  ON public.staff_role_placements FOR EACH ROW EXECUTE FUNCTION public.check_staff_role_audience();

ALTER TABLE public.staff_account_provisioning_requests
  ADD COLUMN remote_state text CHECK (remote_state IN
    ('queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','failed')),
  ADD COLUMN activated_staff_user_id uuid REFERENCES public.staff_users(id);

-- Deployment-owner actions are recorded independently of staff attribution.
CREATE TABLE public.staff_identity_owner_actions (
  operation_id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL REFERENCES public.organisations(id),
  site_id uuid NOT NULL,
  staff_user_id uuid NOT NULL REFERENCES public.staff_users(id),
  action text NOT NULL CHECK (action IN ('bootstrap-operator','bootstrap-head','recover-identity','unlink-identity')),
  database_principal text NOT NULL,
  evidence_reference text NOT NULL CHECK (length(evidence_reference) BETWEEN 1 AND 200),
  previous_identity_hash text,
  next_identity_hash text CHECK (next_identity_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  CHECK ((action='unlink-identity' AND previous_identity_hash IS NOT NULL AND next_identity_hash IS NULL)
    OR (action<>'unlink-identity' AND next_identity_hash IS NOT NULL))
);
CREATE UNIQUE INDEX staff_identity_bootstrap_once ON public.staff_identity_owner_actions(site_id,action)
  WHERE action IN ('bootstrap-operator','bootstrap-head');
REVOKE ALL ON public.staff_identity_owner_actions FROM PUBLIC,vmms_runtime;
CREATE TRIGGER staff_identity_owner_actions_immutable
  BEFORE UPDATE OR DELETE ON public.staff_identity_owner_actions
  FOR EACH ROW EXECUTE FUNCTION public.reject_staff_role_history_change();

CREATE TABLE public.staff_verified_enrollments (
  request_id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  issuer text NOT NULL CHECK (length(issuer) BETWEEN 1 AND 2048),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(issuer,subject),
  FOREIGN KEY (organisation_id,site_id,request_id)
    REFERENCES public.staff_account_provisioning_requests(organisation_id,site_id,id)
);
ALTER TABLE public.staff_verified_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_verified_enrollments FORCE ROW LEVEL SECURITY;
CREATE POLICY enrollment_worker ON public.staff_verified_enrollments
  TO vmms_staff_account_function_owner
  USING (pg_has_role(session_user,'vmms_staff_account_worker','member'))
  WITH CHECK (pg_has_role(session_user,'vmms_staff_account_worker','member'));
CREATE POLICY enrollment_identity_owner ON public.staff_verified_enrollments
  TO vmms_identity_function_owner
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
GRANT SELECT,INSERT ON public.staff_verified_enrollments TO vmms_staff_account_function_owner;
CREATE TABLE public.staff_enrollment_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.staff_account_provisioning_requests(id),
  state text NOT NULL CHECK (state IN
    ('queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','failed')),
  worker_principal text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.staff_enrollment_observations FROM PUBLIC,vmms_runtime;
GRANT INSERT ON public.staff_enrollment_observations TO vmms_staff_account_function_owner;
CREATE TRIGGER staff_enrollment_observations_immutable BEFORE UPDATE OR DELETE ON public.staff_enrollment_observations
  FOR EACH ROW EXECUTE FUNCTION public.reject_staff_role_history_change();
GRANT SELECT ON public.staff_verified_enrollments TO vmms_identity_function_owner;
GRANT SELECT,UPDATE ON public.staff_account_provisioning_requests TO vmms_identity_function_owner;
CREATE POLICY enrollment_request_identity_owner ON public.staff_account_provisioning_requests
  TO vmms_identity_function_owner
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
GRANT INSERT (id,username,display_name,active) ON public.staff_users TO vmms_identity_function_owner;
GRANT INSERT ON public.staff_identities,public.memberships TO vmms_identity_function_owner;
CREATE POLICY identity_functions_insert_staff ON public.staff_users
  FOR INSERT TO vmms_identity_function_owner WITH CHECK (true);
CREATE POLICY identity_functions_insert_membership ON public.memberships
  FOR INSERT TO vmms_identity_function_owner WITH CHECK (true);

GRANT vmms_staff_account_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_staff_account_function_owner;
-- A pending observation releases the lease and schedules another read of the same operation.
CREATE FUNCTION public.defer_staff_enrollment(p_id uuid,p_lease uuid,p_state text,p_delay integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT pg_has_role(session_user,'vmms_staff_account_worker','member')
    OR p_state NOT IN ('queued','identity_created','delivery_uncertain') OR p_delay NOT BETWEEN 1 AND 3600
  THEN RAISE EXCEPTION 'invalid enrollment observation' USING ERRCODE='42501'; END IF;
  UPDATE public.staff_account_provisioning_requests SET state='queued',remote_state=p_state,
    revision=revision+1,retry_at=clock_timestamp()+make_interval(secs=>p_delay),
    lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
    WHERE id=p_id AND state='provisioning' AND lease_token=p_lease;
  IF FOUND THEN
    INSERT INTO public.staff_enrollment_observations(request_id,state,worker_principal) VALUES(p_id,p_state,session_user);
    RETURN true;
  END IF;
  RETURN false;
END $$;

-- Reserve a status read without holding a database transaction across the network.
CREATE FUNCTION public.next_staff_enrollment_observation()
RETURNS TABLE(request_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE chosen uuid;
BEGIN
  IF NOT pg_has_role(session_user,'vmms_staff_account_worker','member') THEN
    RAISE EXCEPTION 'worker required' USING ERRCODE='42501'; END IF;
  SELECT r.id INTO chosen FROM public.staff_account_provisioning_requests r
  WHERE r.state='invitation-issued' AND r.retry_at<=clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM public.staff_verified_enrollments e WHERE e.request_id=r.id)
    AND (r.remote_state IS NULL OR r.remote_state IN ('invitation_sent','identity_created','queued','delivery_uncertain'))
  ORDER BY r.retry_at,r.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF chosen IS NULL THEN RETURN; END IF;
  UPDATE public.staff_account_provisioning_requests SET retry_at=clock_timestamp()+interval '30 seconds' WHERE id=chosen;
  RETURN QUERY SELECT chosen;
END $$;

CREATE FUNCTION public.observe_staff_enrollment(p_id uuid,p_state text,p_issuer text,p_subject text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.staff_account_provisioning_requests%ROWTYPE;
BEGIN
  IF NOT pg_has_role(session_user,'vmms_staff_account_worker','member')
    OR p_state NOT IN ('queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','failed')
    OR (p_state='enrolled' AND (p_issuer IS NULL OR length(p_issuer) NOT BETWEEN 1 AND 2048
      OR p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 255))
    OR (p_state<>'enrolled' AND (p_issuer IS NOT NULL OR p_subject IS NOT NULL))
  THEN RAISE EXCEPTION 'invalid enrollment observation' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.staff_account_provisioning_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR r.state<>'invitation-issued' THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM public.staff_verified_enrollments WHERE request_id=p_id) THEN RETURN; END IF;
  IF p_state='enrolled' THEN
    INSERT INTO public.staff_verified_enrollments(request_id,organisation_id,site_id,issuer,subject)
      VALUES(r.id,r.organisation_id,r.site_id,p_issuer,p_subject);
  END IF;
  UPDATE public.staff_account_provisioning_requests SET remote_state=p_state,
    state=CASE WHEN p_state IN ('manual_review','expired','failed') THEN 'failed' ELSE state END,revision=revision+1,
    retry_at=clock_timestamp()+interval '30 seconds',updated_at=clock_timestamp() WHERE id=p_id;
  INSERT INTO public.staff_enrollment_observations(request_id,state,worker_principal) VALUES(p_id,p_state,session_user);
END $$;
REVOKE ALL ON FUNCTION public.defer_staff_enrollment(uuid,uuid,text,integer),
  public.next_staff_enrollment_observation(),public.observe_staff_enrollment(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.defer_staff_enrollment(uuid,uuid,text,integer),
  public.next_staff_enrollment_observation(),public.observe_staff_enrollment(uuid,text,text,text) TO vmms_staff_account_worker;
ALTER FUNCTION public.defer_staff_enrollment(uuid,uuid,text,integer) OWNER TO vmms_staff_account_function_owner;
ALTER FUNCTION public.next_staff_enrollment_observation() OWNER TO vmms_staff_account_function_owner;
ALTER FUNCTION public.observe_staff_enrollment(uuid,text,text,text) OWNER TO vmms_staff_account_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_staff_account_function_owner;
REVOKE vmms_staff_account_function_owner FROM CURRENT_USER;

GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;
GRANT SELECT ON public.technician_people,public.technician_affiliations,public.technician_reservations TO vmms_identity_function_owner;
CREATE FUNCTION public.my_partner_reservations()
RETURNS TABLE(id uuid,work_order_id uuid,starts_at timestamptz,ends_at timestamptz,state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT r.id,r.work_order_id,lower(r.reserved_interval),upper(r.reserved_interval),r.state
  FROM public.technician_reservations r
  JOIN public.technician_people t ON t.id=r.person_id
  JOIN public.technician_affiliations a ON a.id=r.affiliation_id AND a.person_id=t.id
    AND a.organisation_id=r.organisation_id AND a.site_id=r.site_id
  WHERE r.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND r.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND t.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND r.engagement_capacity IN ('facility-affiliated','independent')
    AND a.approval_state='approved' AND a.effective_from<=clock_timestamp()
    AND (a.effective_until IS NULL OR a.effective_until>clock_timestamp())
    AND EXISTS(SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles rp ON rp.code=p.role_code AND rp.active
      WHERE p.organisation_id=r.organisation_id AND p.site_id=r.site_id AND p.staff_user_id=t.staff_user_id
        AND p.role_code='partner-technician' AND p.state='active')
  ORDER BY lower(r.reserved_interval) DESC LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.my_partner_reservations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_partner_reservations() TO vmms_runtime;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.my_partner_reservations() TO vmms_cf_runtime;
  END IF;
END $$;
ALTER FUNCTION public.my_partner_reservations() OWNER TO vmms_identity_function_owner;
CREATE FUNCTION public.activate_verified_staff_account(p_request uuid,p_revision integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
  org uuid:=nullif(current_setting('app.organisation_id',true),'')::uuid;
  site uuid:=nullif(current_setting('app.site_id',true),'')::uuid;
  r public.staff_account_provisioning_requests%ROWTYPE;
  e public.staff_verified_enrollments%ROWTYPE;
  new_id uuid:=gen_random_uuid();
BEGIN
  IF actor IS NULL OR org IS NULL OR site IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id AND u.active
      WHERE m.user_id=actor AND m.site_id=site AND m.active AND m.can_write)
    OR NOT EXISTS(SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles rp ON rp.code=p.role_code AND rp.active
      WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor AND p.role_code='vmms-operator' AND p.state='active')
  THEN RAISE EXCEPTION 'operator required' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.staff_account_provisioning_requests
    WHERE id=p_request AND organisation_id=org AND site_id=site FOR UPDATE;
  IF NOT FOUND OR r.state<>'invitation-issued' OR r.revision<>p_revision THEN
    RAISE EXCEPTION 'request changed' USING ERRCODE='40001'; END IF;
  SELECT * INTO e FROM public.staff_verified_enrollments WHERE request_id=r.id AND organisation_id=org AND site_id=site;
  IF NOT FOUND THEN RAISE EXCEPTION 'enrollment not verified' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.staff_identities WHERE issuer=e.issuer AND subject=e.subject) THEN
    RAISE EXCEPTION 'identity already linked' USING ERRCODE='23505'; END IF;
  INSERT INTO public.staff_users(id,username,display_name,active) VALUES(new_id,'staff-'||new_id,r.display_name,true);
  INSERT INTO public.staff_identities(issuer,subject,staff_user_id) VALUES(e.issuer,e.subject,new_id);
  INSERT INTO public.memberships(user_id,site_id,can_write,active) VALUES(new_id,site,r.site_access='write-enabled',true);
  UPDATE public.staff_account_provisioning_requests SET state='active',activated_staff_user_id=new_id,
    revision=revision+1,updated_at=clock_timestamp() WHERE id=r.id;
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.activate_verified_staff_account(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_verified_staff_account(uuid,integer) TO vmms_runtime;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.activate_verified_staff_account(uuid,integer) TO vmms_cf_runtime;
  END IF;
END $$;
ALTER FUNCTION public.activate_verified_staff_account(uuid,integer) OWNER TO vmms_identity_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    REVOKE ALL ON public.staff_identity_owner_actions,public.staff_verified_enrollments,
      public.staff_enrollment_observations FROM vmms_cf_runtime;
  END IF;
END $$;

DO $$ DECLARE prior text; BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
    WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
  ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
  EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
    ||prior||' OR action=''partner-tasks-read-prepared'')';
END $$;
