-- Each source identity is reserved before a canonical command runs. Retries resume the same command.
CREATE FUNCTION public.lock_greenfield_import_grant() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability='data.greenfield.import'
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 RETURN FOUND AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
 AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.lock_greenfield_import_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_greenfield_import_grant() TO vmms_runtime;
CREATE TABLE public.greenfield_import_entries (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,kind text NOT NULL,external_id text NOT NULL,
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),command_id uuid NOT NULL,
 operator_id uuid NOT NULL REFERENCES public.staff_users(id),result jsonb,
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz,
 PRIMARY KEY(organisation_id,site_id,kind,external_id),UNIQUE(command_id),
 CHECK((result IS NULL)=(completed_at IS NULL)),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
ALTER TABLE public.greenfield_import_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.greenfield_import_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY greenfield_read ON public.greenfield_import_entries FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.lock_greenfield_import_grant());
CREATE POLICY greenfield_insert ON public.greenfield_import_entries FOR INSERT WITH CHECK
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND operator_id=nullif(current_setting('app.actor_id',true),'')::uuid AND public.lock_greenfield_import_grant());
CREATE POLICY greenfield_finish ON public.greenfield_import_entries FOR UPDATE USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND operator_id=nullif(current_setting('app.actor_id',true),'')::uuid AND public.lock_greenfield_import_grant())
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND operator_id=nullif(current_setting('app.actor_id',true),'')::uuid AND public.lock_greenfield_import_grant());
REVOKE ALL ON public.greenfield_import_entries FROM PUBLIC;
GRANT SELECT,INSERT ON public.greenfield_import_entries TO vmms_runtime;
GRANT UPDATE(result,completed_at) ON public.greenfield_import_entries TO vmms_runtime;
