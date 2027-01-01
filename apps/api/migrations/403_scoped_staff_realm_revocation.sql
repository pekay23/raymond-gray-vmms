-- Scoped Auth membership barriers survive retries and regrant. No shared Auth session is modified.
ALTER TABLE public.staff_sessions ADD COLUMN oidc_membership_version bigint
  CHECK (oidc_membership_version BETWEEN 1 AND 9007199254740991),
  ADD COLUMN oidc_realm_id text CHECK (length(oidc_realm_id) BETWEEN 1 AND 160);
ALTER TABLE public.staff_sessions ADD CONSTRAINT staff_session_realm_pair
  CHECK ((oidc_membership_version IS NULL)=(oidc_realm_id IS NULL));
GRANT UPDATE (oidc_membership_version,oidc_realm_id) ON public.staff_sessions TO vmms_identity_function_owner;

CREATE TABLE public.staff_realm_revocations (
  issuer text NOT NULL,
  client_id text NOT NULL,
  realm_id text NOT NULL,
  subject_hash text NOT NULL CHECK (subject_hash ~ '^[0-9a-f]{64}$'),
  version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
  revoked_at timestamptz NOT NULL,
  event_hash text NOT NULL CHECK (event_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (issuer,client_id,realm_id,subject_hash)
);
REVOKE ALL ON public.staff_realm_revocations FROM PUBLIC,vmms_runtime;
GRANT SELECT,INSERT,UPDATE ON public.staff_realm_revocations TO vmms_identity_function_owner;
GRANT EXECUTE ON FUNCTION public.lock_oidc_logout_targets(text,text,text,text) TO vmms_identity_function_owner;
GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;
SET LOCAL ROLE vmms_identity_function_owner;

CREATE FUNCTION public.current_staff_session_realm_context(p_token_hash text)
RETURNS TABLE(issuer text,client_id text,realm_id text,subject text,version bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.oidc_issuer,s.oidc_client_id,s.oidc_realm_id,i.subject,s.oidc_membership_version
 FROM public.staff_sessions s
 JOIN public.staff_users u ON u.id=s.user_id AND u.active
 JOIN public.staff_identities i ON i.staff_user_id=s.user_id AND i.issuer=s.oidc_issuer
   AND encode(sha256(convert_to(i.subject,'UTF8')),'hex')=s.oidc_subject_hash
 WHERE p_token_hash ~ '^[0-9a-f]{64}$' AND s.token_hash=p_token_hash
   AND s.expires_at>transaction_timestamp() AND s.oidc_membership_version IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.current_staff_session_realm_context(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_staff_session_realm_context(text) TO vmms_runtime;

CREATE FUNCTION public.bind_staff_session_realm_version(p_token_hash text,p_realm text,p_version bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s record;
BEGIN
 IF p_realm IS NULL OR length(p_realm) NOT BETWEEN 1 AND 160 OR p_version IS NULL
    OR p_version NOT BETWEEN 1 AND 9007199254740991 THEN RETURN false; END IF;
 SELECT oidc_issuer,oidc_client_id,oidc_subject_hash INTO s FROM public.staff_sessions
 WHERE token_hash=p_token_hash AND expires_at>transaction_timestamp();
 IF NOT FOUND OR s.oidc_issuer IS NULL OR s.oidc_client_id IS NULL OR s.oidc_subject_hash IS NULL THEN RETURN false; END IF;
 PERFORM public.lock_oidc_logout_targets(s.oidc_issuer,s.oidc_client_id,s.oidc_subject_hash,NULL);
 IF EXISTS(SELECT 1 FROM public.staff_realm_revocations r WHERE r.issuer=s.oidc_issuer
   AND r.client_id=s.oidc_client_id AND r.realm_id=p_realm AND r.subject_hash=s.oidc_subject_hash
   AND r.version>=p_version) THEN RETURN false; END IF;
 UPDATE public.staff_sessions SET oidc_membership_version=p_version,oidc_realm_id=p_realm WHERE token_hash=p_token_hash;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.bind_staff_session_realm_version(text,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bind_staff_session_realm_version(text,text,bigint) TO vmms_runtime;

CREATE FUNCTION public.process_scoped_oidc_revocation(
 p_issuer text,p_client text,p_subject_hash text,p_realm text,p_version bigint,p_cutoff timestamptz,p_event_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous bigint;
BEGIN
 IF p_issuer IS NULL OR length(p_issuer) NOT BETWEEN 1 AND 2048 OR p_client IS NULL OR length(p_client) NOT BETWEEN 1 AND 160
   OR p_subject_hash IS NULL OR p_subject_hash !~ '^[0-9a-f]{64}$' OR p_realm IS NULL OR length(p_realm) NOT BETWEEN 1 AND 160
   OR p_version IS NULL OR p_version NOT BETWEEN 1 AND 9007199254740991 OR p_cutoff IS NULL
   OR p_cutoff>transaction_timestamp()+interval '60 seconds' OR p_event_hash IS NULL OR p_event_hash !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'invalid scoped revocation' USING ERRCODE='22023'; END IF;
 PERFORM public.lock_oidc_logout_targets(p_issuer,p_client,p_subject_hash,NULL);
 SELECT version INTO previous FROM public.staff_realm_revocations
 WHERE issuer=p_issuer AND client_id=p_client AND realm_id=p_realm AND subject_hash=p_subject_hash;
 IF FOUND AND previous>=p_version THEN RETURN false; END IF;
 INSERT INTO public.staff_realm_revocations(issuer,client_id,realm_id,subject_hash,version,revoked_at,event_hash)
 VALUES(p_issuer,p_client,p_realm,p_subject_hash,p_version,p_cutoff,p_event_hash)
 ON CONFLICT(issuer,client_id,realm_id,subject_hash) DO UPDATE SET version=EXCLUDED.version,
   revoked_at=GREATEST(staff_realm_revocations.revoked_at,EXCLUDED.revoked_at),event_hash=EXCLUDED.event_hash,
   received_at=clock_timestamp();
 -- A delayed event must never delete a session bound to a newer regrant.
 DELETE FROM public.staff_sessions s WHERE s.oidc_issuer=p_issuer AND s.oidc_client_id=p_client
   AND s.oidc_subject_hash=p_subject_hash
   AND ((s.oidc_realm_id=p_realm AND s.oidc_membership_version<=p_version)
     OR (s.oidc_membership_version IS NULL AND s.oidc_issued_at<=p_cutoff));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text) TO vmms_runtime;

RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.current_staff_session_realm_context(text),
    public.bind_staff_session_realm_version(text,text,bigint),
    public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text) TO vmms_cf_runtime;
 END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
