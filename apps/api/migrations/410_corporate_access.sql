-- Empty by design. A corporate account is a verified client party, never a VMMS tenant.
CREATE TABLE public.corporate_accounts (
  id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, party_id uuid NOT NULL,
  aggregate_type text NOT NULL DEFAULT 'corporate-account' CHECK (aggregate_type='corporate-account'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  verified_by uuid NOT NULL REFERENCES public.staff_users(id), evidence_id uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(), valid_until timestamptz NOT NULL,
  suspended_at timestamptz, CHECK (valid_until>verified_at),
  UNIQUE (organisation_id,site_id,id), UNIQUE (organisation_id,site_id,party_id),
  FOREIGN KEY (organisation_id,site_id,id,aggregate_type)
    REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type),
  FOREIGN KEY (organisation_id,party_id) REFERENCES public.parties(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);

CREATE TABLE public.corporate_delegations (
  id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
  principal_id uuid NOT NULL, vehicle_id uuid, evidence_id uuid NOT NULL,
  role_code text NOT NULL CHECK (role_code IN ('company-administrator','fleet-manager','driver','approver','finance')),
  currency text, limit_minor numeric(18,0), delegated_by uuid NOT NULL REFERENCES public.staff_users(id),
  delegated_at timestamptz NOT NULL DEFAULT clock_timestamp(), valid_until timestamptz NOT NULL,
  revoked_at timestamptz, CHECK (valid_until>delegated_at),
  CHECK ((role_code='company-administrator')=(vehicle_id IS NULL)),
  CHECK (CASE WHEN role_code='approver' THEN
    currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND limit_minor IS NOT NULL AND limit_minor>0
    ELSE currency IS NULL AND limit_minor IS NULL END),
  FOREIGN KEY (organisation_id,site_id,account_id) REFERENCES public.corporate_accounts(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,principal_id) REFERENCES public.vehicle_owner_accounts(organisation_id,id),
  FOREIGN KEY (organisation_id,vehicle_id) REFERENCES public.vehicles(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
CREATE INDEX corporate_delegations_current ON public.corporate_delegations
  (organisation_id,site_id,account_id,principal_id,vehicle_id) WHERE revoked_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['corporate_accounts','corporate_delegations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format($policy$CREATE POLICY corporate_scope ON public.%I USING (
      organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
        WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
          AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
          AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
          AND g.capability IN ('corporate.verify','corporate.delegate','corporate.spend.delegate','corporate.revoke','corporate.review')
          AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
          AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
          AND NOT EXISTS (SELECT 1 FROM public.staff_authority_grants newer
            WHERE (newer.organisation_id,newer.site_id,newer.staff_user_id,newer.capability)=
              (g.organisation_id,g.site_id,g.staff_user_id,g.capability) AND newer.grant_revision>g.grant_revision))
    )$policy$,t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,vmms_runtime',t);
    EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
  END LOOP;
END $$;
GRANT UPDATE(version,suspended_at) ON public.corporate_accounts TO vmms_runtime;
GRANT UPDATE(revoked_at) ON public.corporate_delegations TO vmms_runtime;

-- No grants are seeded. Lock only the caller's latest capability and expose a minimal snapshot.
CREATE FUNCTION public.lock_corporate_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g public.staff_authority_grants;
BEGIN
  IF cap NOT IN ('corporate.verify','corporate.delegate','corporate.spend.delegate','corporate.revoke','corporate.review')
    THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.staff_authority_grants
    WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND capability=cap
    ORDER BY grant_revision DESC LIMIT 1 FOR SHARE;
  IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp()
    OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',g.id,'revision',g.grant_revision,'capability',g.capability);
END $$;
REVOKE ALL ON FUNCTION public.lock_corporate_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_corporate_grant(text) TO vmms_runtime;

-- An explicit principal binding is required. Never search by phone, email or registration.
CREATE FUNCTION public.lock_independent_corporate_principal(principal uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM a.id FROM public.vehicle_owner_accounts a
    WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND a.id=principal AND a.active AND NOT EXISTS (
      SELECT 1 FROM public.staff_identities s WHERE s.issuer=a.issuer AND s.subject=a.subject
        AND s.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid)
    FOR SHARE OF a;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.lock_independent_corporate_principal(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_independent_corporate_principal(uuid) TO vmms_runtime;

-- Lifting a suspension or restoring a revoked delegation needs a new reviewed decision.
CREATE TRIGGER corporate_suspension_final BEFORE UPDATE OF suspended_at ON public.corporate_accounts
  FOR EACH ROW WHEN (OLD.suspended_at IS NOT NULL) EXECUTE FUNCTION public.reject_service_request_contact_change();
CREATE TRIGGER corporate_revocation_final BEFORE UPDATE OF revoked_at ON public.corporate_delegations
  FOR EACH ROW WHEN (OLD.revoked_at IS NOT NULL) EXECUTE FUNCTION public.reject_service_request_contact_change();
