-- No policy, grant, tariff, partner or activation is seeded.
CREATE TABLE public.service_catchment_proposals (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('zone','tariff')), revision integer NOT NULL CHECK(revision>0),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'), supersedes_id uuid,
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,kind,revision),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,supersedes_id) REFERENCES public.service_catchment_proposals(organisation_id,site_id,id)
);
CREATE TABLE public.service_catchment_decisions (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, proposal_id uuid NOT NULL,
 approved boolean NOT NULL, decided_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 evidence_id uuid NOT NULL, reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,proposal_id),
 FOREIGN KEY(organisation_id,site_id,proposal_id) REFERENCES public.service_catchment_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
CREATE TABLE public.service_catchment_cases (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 request_id uuid NOT NULL, work_order_id uuid NOT NULL, payer_party_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0), state text NOT NULL CHECK(state IN ('review','quoted','approved','dispatched','completed','cancelled')),
 created_by uuid NOT NULL REFERENCES public.staff_users(id),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,payer_party_id) REFERENCES public.parties(organisation_id,id)
);
CREATE TABLE public.service_catchment_quotes (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), zone_id uuid NOT NULL, tariff_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 actor_id uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL,
 grant_revision integer NOT NULL CHECK(grant_revision>0), reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,case_id,revision),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,zone_id) REFERENCES public.service_catchment_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,tariff_id) REFERENCES public.service_catchment_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.service_catchment_approvals (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, quote_id uuid NOT NULL,
 payer_party_id uuid NOT NULL, evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,quote_id),
 FOREIGN KEY(organisation_id,site_id,quote_id) REFERENCES public.service_catchment_quotes(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,payer_party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
-- Partner records are informational only. There is no marketplace dispatch operation.
CREATE TABLE public.recovery_partner_profiles (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, party_id uuid NOT NULL,
 facility_reference text, technician_references jsonb NOT NULL DEFAULT '[]',
 service_areas jsonb NOT NULL DEFAULT '[]', capabilities jsonb NOT NULL DEFAULT '[]',
 availability jsonb NOT NULL DEFAULT '{}', insurance_evidence_id uuid,
 verification_state text NOT NULL DEFAULT 'unverified' CHECK(verification_state IN ('unverified','reviewed','approved','suspended')),
 marketplace_enabled boolean NOT NULL DEFAULT false CHECK(NOT marketplace_enabled),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,insurance_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['service_catchment_proposals','service_catchment_decisions','service_catchment_cases',
 'service_catchment_quotes','service_catchment_approvals','recovery_partner_profiles'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
GRANT UPDATE(version,state) ON public.service_catchment_cases TO vmms_runtime;
CREATE FUNCTION public.lock_catchment_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('catchment.policy.prepare','catchment.policy.approve','catchment.quote.prepare',
   'catchment.payer.record','catchment.read','catchment.safety.review','catchment.dispatch',
   'catchment.complete','catchment.insurer.manage','catchment.insurer.read','catchment.insurer.submit','catchment.membership.manage','catchment.route.approve','ev.assessment.read','catchment.insurer.approve','catchment.integration.submit','catchment.integration.read','catchment.integration.consent') THEN
   RAISE EXCEPTION 'Unsupported catchment capability';
 END IF;
 SELECT * INTO g FROM public.staff_authority_grants
 WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND capability=cap
 ORDER BY grant_revision DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp()
 OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_catchment_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_catchment_grant(text) TO vmms_runtime;
CREATE TABLE public.service_catchment_safety_reviews (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL,
 quote_id uuid NOT NULL, work_order_version integer NOT NULL CHECK(work_order_version>0),
 operator_id uuid NOT NULL REFERENCES public.staff_users(id), qualification_id uuid NOT NULL,
 equipment_reference text NOT NULL, evidence_id uuid NOT NULL, reviewer_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,quote_id) REFERENCES public.service_catchment_quotes(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,qualification_id) REFERENCES public.staff_qualifications(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.service_catchment_dispatches (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL,
 review_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,review_id),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,review_id) REFERENCES public.service_catchment_safety_reviews(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['service_catchment_safety_reviews','service_catchment_dispatches'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE TABLE public.catchment_insurer_access (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.staff_users(id), party_id uuid NOT NULL, vehicle_id uuid NOT NULL,
 evidence_id uuid NOT NULL, granted_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,actor_id,party_id,vehicle_id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,vehicle_id) REFERENCES public.vehicles(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_insurer_referrals (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL, access_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,request_id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,access_id) REFERENCES public.catchment_insurer_access(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catchment_insurer_access','catchment_insurer_referrals'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE TABLE public.catchment_insurer_revocations (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, access_id uuid NOT NULL,
 revoked_by uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL,
 grant_revision integer NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,access_id),
 FOREIGN KEY(organisation_id,site_id,access_id) REFERENCES public.catchment_insurer_access(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_insurer_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_insurer_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_insurer_revocations
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_insurer_revocations FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_insurer_revocations TO vmms_runtime;
CREATE TABLE public.catchment_actuals (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL, quote_id uuid NOT NULL,
 snapshot jsonb NOT NULL, evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,quote_id) REFERENCES public.service_catchment_quotes(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_actual_approvals (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, actual_id uuid NOT NULL, evidence_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL, grant_revision integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(organisation_id,site_id,actual_id),
 FOREIGN KEY(organisation_id,site_id,actual_id) REFERENCES public.catchment_actuals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catchment_actuals','catchment_actual_approvals'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
  ||prior||' OR action=''catchment-read-prepared'')';
END $$;
ALTER TABLE public.service_catchment_dispatches ADD COLUMN availability_evidence_id uuid NOT NULL,
 ADD FOREIGN KEY(organisation_id,site_id,availability_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id);
CREATE TABLE public.catchment_progress (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('arrival','recovered','destination','delay-escalation','customer-contact')),
 evidence_id uuid NOT NULL, reason text NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_progress FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_progress
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_progress FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_progress TO vmms_runtime;
-- Verified customer accounts and package terms are entered only against accepted evidence.
CREATE TABLE public.catchment_customer_accounts (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, party_id uuid NOT NULL, vehicle_id uuid NOT NULL,
 registered_address text NOT NULL, accra_based boolean NOT NULL, evidence_id uuid NOT NULL,
 verified_by uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL, grant_revision integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,vehicle_id) REFERENCES public.vehicles(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_memberships (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
 package_reference text NOT NULL, services text[] NOT NULL, benefit_minor bigint NOT NULL CHECK(benefit_minor>=0),
 allowed_uses integer NOT NULL CHECK(allowed_uses>=0), effective_from timestamptz NOT NULL, effective_until timestamptz NOT NULL,
 evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL, grant_revision integer NOT NULL,
 CHECK(effective_until>effective_from), UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,account_id) REFERENCES public.catchment_customer_accounts(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_benefit_uses (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, quote_id uuid NOT NULL, case_id uuid NOT NULL, membership_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(organisation_id,site_id,quote_id),
 FOREIGN KEY(organisation_id,site_id,quote_id) REFERENCES public.service_catchment_quotes(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,membership_id) REFERENCES public.catchment_memberships(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catchment_customer_accounts','catchment_memberships','catchment_benefit_uses'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE TABLE public.catchment_membership_revocations (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, membership_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,membership_id),
 FOREIGN KEY(organisation_id,site_id,membership_id) REFERENCES public.catchment_memberships(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_membership_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_membership_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_membership_revocations
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_membership_revocations FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_membership_revocations TO vmms_runtime;
ALTER TABLE public.catchment_benefit_uses ALTER COLUMN membership_id DROP NOT NULL;
CREATE TABLE public.catchment_account_revocations (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,account_id),
 FOREIGN KEY(organisation_id,site_id,account_id) REFERENCES public.catchment_customer_accounts(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_account_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_account_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_account_revocations
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_account_revocations FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_account_revocations TO vmms_runtime;
CREATE TABLE public.catchment_location_reviews (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
 snapshot jsonb NOT NULL, evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_location_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_location_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_location_reviews
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_location_reviews FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_location_reviews TO vmms_runtime;
CREATE TABLE public.catchment_manual_routes (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 origin jsonb NOT NULL, destination jsonb NOT NULL, metres bigint NOT NULL CHECK(metres>=0),
 evidence_id uuid NOT NULL, approved_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL, reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.catchment_manual_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catchment_manual_routes FORCE ROW LEVEL SECURITY;
CREATE POLICY scope ON public.catchment_manual_routes
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.catchment_manual_routes FROM PUBLIC;
GRANT SELECT,INSERT ON public.catchment_manual_routes TO vmms_runtime;
-- Future network structures. Runtime has read-only access and no dispatch or acceptance command.
ALTER TABLE public.recovery_partner_profiles
 ADD COLUMN claim_agreement_id uuid,
 ADD FOREIGN KEY(organisation_id,site_id,claim_agreement_id) REFERENCES public.partner_claim_agreements(organisation_id,site_id,id);
CREATE TABLE public.recovery_partner_affiliations (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, partner_id uuid NOT NULL, affiliation_id uuid NOT NULL,
 PRIMARY KEY(organisation_id,site_id,partner_id,affiliation_id),
 FOREIGN KEY(organisation_id,site_id,partner_id) REFERENCES public.recovery_partner_profiles(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,affiliation_id) REFERENCES public.technician_affiliations(organisation_id,site_id,id)
);
CREATE TABLE public.recovery_partner_offers (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, partner_id uuid NOT NULL,
 case_id uuid NOT NULL, tariff_id uuid NOT NULL, state text NOT NULL CHECK(state IN ('draft','withdrawn')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,partner_id) REFERENCES public.recovery_partner_profiles(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,case_id) REFERENCES public.service_catchment_cases(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,tariff_id) REFERENCES public.service_catchment_proposals(organisation_id,site_id,id)
);
CREATE TABLE public.recovery_partner_job_evidence (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, offer_id uuid NOT NULL,
 evidence_id uuid NOT NULL, performance jsonb NOT NULL DEFAULT '{}',
 FOREIGN KEY(organisation_id,site_id,offer_id) REFERENCES public.recovery_partner_offers(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
CREATE TABLE public.recovery_partner_settlements (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, offer_id uuid NOT NULL,
 partner_claim_id uuid NOT NULL, evidence_id uuid NOT NULL,
 FOREIGN KEY(organisation_id,site_id,offer_id) REFERENCES public.recovery_partner_offers(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,partner_claim_id) REFERENCES public.partner_claims(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['recovery_partner_affiliations','recovery_partner_offers','recovery_partner_job_evidence','recovery_partner_settlements'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
-- An offer cannot be accepted or assigned in the launch schema.
ALTER TABLE public.vehicle_recovery_requests ADD CONSTRAINT vehicle_recovery_scope_id UNIQUE(organisation_id,site_id,id);
ALTER TABLE public.service_catchment_cases ADD COLUMN recovery_request_id uuid,
 ADD FOREIGN KEY(organisation_id,site_id,recovery_request_id) REFERENCES public.vehicle_recovery_requests(organisation_id,site_id,id);
CREATE UNIQUE INDEX catchment_recovery_link_unique ON public.service_catchment_cases(organisation_id,site_id,recovery_request_id)
 WHERE recovery_request_id IS NOT NULL;
GRANT UPDATE(status,version) ON public.vehicle_recovery_requests TO vmms_runtime;

-- Explicitly verified service identities are provisioned outside the runtime after review.
-- No customer, key, grant, tariff or boundary is seeded.
CREATE TABLE public.catchment_v2_identity_links (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 customer_subject text NOT NULL, vehicle_reference text NOT NULL, account_id uuid NOT NULL,
 evidence_id uuid NOT NULL, verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz, UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,customer_subject,vehicle_reference),
 FOREIGN KEY(organisation_id,site_id,account_id) REFERENCES public.catchment_customer_accounts(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_v2_requests (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, external_id text NOT NULL,
 identity_link_id uuid NOT NULL, request_id uuid NOT NULL, initial_revision integer NOT NULL CHECK(initial_revision>0),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,external_id),
 FOREIGN KEY(organisation_id,site_id,identity_link_id) REFERENCES public.catchment_v2_identity_links(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_v2_deliveries (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, delivery_id uuid NOT NULL,
 request_link_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('submission','approval')),
 revision integer NOT NULL CHECK(revision>0), body_sha256 text NOT NULL CHECK(body_sha256 ~ '^[a-f0-9]{64}$'),
 payload jsonb NOT NULL, response jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,delivery_id),
 FOREIGN KEY(organisation_id,site_id,request_link_id) REFERENCES public.catchment_v2_requests(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX catchment_v2_submission_revision ON public.catchment_v2_deliveries(organisation_id,site_id,request_link_id,revision) WHERE action='submission';
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catchment_v2_identity_links','catchment_v2_requests','catchment_v2_deliveries'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT ON public.%I TO vmms_runtime',t);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
   EXECUTE format('GRANT SELECT ON public.%I TO vmms_cf_runtime',t);
  END IF;
  IF t<>'catchment_v2_identity_links' THEN
   EXECUTE format('GRANT INSERT ON public.%I TO vmms_runtime',t);
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN EXECUTE format('GRANT INSERT ON public.%I TO vmms_cf_runtime',t); END IF;
  END IF;
 END LOOP;
END $$;
-- Mirror the new domain's reviewed runtime ACLs for the Cloudflare runtime.
DO $$ DECLARE t text; p text; BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN RETURN; END IF;
 FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND (c.relname LIKE 'service_catchment_%' OR c.relname LIKE 'catchment_%' OR c.relname LIKE 'recovery_partner_%')
  AND c.relkind='r' AND c.relrowsecurity LOOP
  FOREACH p IN ARRAY ARRAY['SELECT','INSERT'] LOOP
   IF has_table_privilege('vmms_runtime',format('public.%I',t),p) THEN EXECUTE format('GRANT %s ON public.%I TO vmms_cf_runtime',p,t); END IF;
  END LOOP;
 END LOOP;
 GRANT UPDATE(version,state) ON public.service_catchment_cases TO vmms_cf_runtime;
 GRANT UPDATE(status,version) ON public.vehicle_recovery_requests TO vmms_cf_runtime;
 GRANT EXECUTE ON FUNCTION public.lock_catchment_grant(text) TO vmms_cf_runtime;
END $$;

CREATE TABLE public.catchment_v2_revision_reviews (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_link_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 UNIQUE(organisation_id,site_id,request_link_id,revision),
 FOREIGN KEY(organisation_id,site_id,request_link_id) REFERENCES public.catchment_v2_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.catchment_v2_quote_bindings (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_link_id uuid NOT NULL, quote_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), PRIMARY KEY(organisation_id,site_id,quote_id),
 FOREIGN KEY(organisation_id,site_id,request_link_id) REFERENCES public.catchment_v2_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,quote_id) REFERENCES public.service_catchment_quotes(organisation_id,site_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['catchment_v2_revision_reviews','catchment_v2_quote_bindings'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_cf_runtime',t); END IF;
 END LOOP;
END $$;
CREATE UNIQUE INDEX catchment_v2_consent_reference ON public.catchment_v2_deliveries
 (organisation_id,site_id,(payload->>'consentReference')) WHERE action='approval';
