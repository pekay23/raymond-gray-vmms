CREATE FUNCTION public.lock_vehicle_hr_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('hr.record.prepare','hr.record.approve','hr.record.read','hr.attendance.review',
 'hr.leave.review','hr.document.manage','hr.document.read') THEN RAISE EXCEPTION 'Unsupported HR capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability=cap
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_hr_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_hr_grant(text) TO vmms_runtime;
CREATE FUNCTION public.vehicle_hr_can(cap text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce((SELECT revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now())
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND capability=cap
 ORDER BY grant_revision DESC,id LIMIT 1),false)
$$;
REVOKE ALL ON FUNCTION public.vehicle_hr_can(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_hr_can(text) TO vmms_runtime;
CREATE TABLE public.vehicle_hr_requests (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,subject_id uuid NOT NULL REFERENCES public.staff_users(id),
 kind text NOT NULL CHECK(kind IN ('profile','entitlement','leave','attendance-correction')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND length(payload::text)<=16000),
 requested_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,requested_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_hr_decisions (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,request_id uuid NOT NULL,decision text NOT NULL CHECK(decision IN ('approved','declined')),
 decided_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.vehicle_hr_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,decided_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_attendance_events (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,subject_id uuid NOT NULL REFERENCES public.staff_users(id),
 kind text NOT NULL CHECK(kind IN ('in','out')),occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 recorded_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,recorded_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_hr_documents (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,subject_id uuid NOT NULL REFERENCES public.staff_users(id),
 category text NOT NULL CHECK(category IN ('employment','qualification','leave','other')),
 restricted_reference text NOT NULL,recorded_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,recorded_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_hr_requests','vehicle_hr_decisions','vehicle_attendance_events','vehicle_hr_documents'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY hr_request_scope ON public.vehicle_hr_requests USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND (subject_id=nullif(current_setting('app.actor_id',true),'')::uuid OR public.vehicle_hr_can('hr.record.read')
 OR (kind IN ('profile','entitlement') AND (public.vehicle_hr_can('hr.record.prepare') OR public.vehicle_hr_can('hr.record.approve')))
 OR (kind='entitlement' AND public.vehicle_hr_can('hr.leave.review'))
 OR (kind='leave' AND public.vehicle_hr_can('hr.leave.review'))
 OR (kind='attendance-correction' AND public.vehicle_hr_can('hr.attendance.review'))))
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND requested_by=nullif(current_setting('app.actor_id',true),'')::uuid);
CREATE POLICY hr_decision_scope ON public.vehicle_hr_decisions USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM public.vehicle_hr_requests r WHERE r.organisation_id=vehicle_hr_decisions.organisation_id AND r.site_id=vehicle_hr_decisions.site_id AND r.id=vehicle_hr_decisions.request_id))
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND decided_by=nullif(current_setting('app.actor_id',true),'')::uuid);
CREATE POLICY attendance_scope ON public.vehicle_attendance_events USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND (subject_id=nullif(current_setting('app.actor_id',true),'')::uuid OR public.vehicle_hr_can('hr.attendance.review') OR public.vehicle_hr_can('hr.record.read')))
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND recorded_by=nullif(current_setting('app.actor_id',true),'')::uuid AND subject_id=recorded_by);
CREATE POLICY hr_document_read ON public.vehicle_hr_documents FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_hr_can('hr.document.read'));
CREATE POLICY hr_document_insert ON public.vehicle_hr_documents FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND recorded_by=nullif(current_setting('app.actor_id',true),'')::uuid AND public.vehicle_hr_can('hr.document.manage'));
CREATE POLICY hr_profile_read ON public.vehicle_employee_profiles FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND (public.vehicle_hr_can('hr.record.read') OR public.vehicle_hr_can('hr.record.prepare') OR public.vehicle_hr_can('hr.record.approve')
 OR public.vehicle_hr_can('hr.leave.review') OR public.vehicle_hr_can('hr.attendance.review')));
CREATE POLICY hr_profile_insert ON public.vehicle_employee_profiles FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.vehicle_hr_can('hr.record.approve'));
CREATE TRIGGER hr_profile_immutable BEFORE UPDATE OR DELETE ON public.vehicle_employee_profiles FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
GRANT INSERT ON public.vehicle_employee_profiles TO vmms_runtime;
