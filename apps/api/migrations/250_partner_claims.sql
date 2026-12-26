-- Approved agreements and named managers are provisioned by authorised administration.
CREATE TABLE public.partner_claim_agreements (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 payee_kind text NOT NULL CHECK (payee_kind IN ('facility','individual')),
 payee_reference text NOT NULL CHECK (length(btrim(payee_reference)) BETWEEN 1 AND 160),
 currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
 maximum_minor bigint NOT NULL CHECK (maximum_minor>0),
 approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 500),
 approved_by uuid NOT NULL REFERENCES staff_users(id),
 effective_from timestamptz NOT NULL, effective_until timestamptz,
 revoked_at timestamptz,
 CHECK (effective_until IS NULL OR effective_until>effective_from),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES sites(organisation_id,id)
);
CREATE TABLE public.partner_claim_managers (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,agreement_id uuid NOT NULL,
 staff_user_id uuid NOT NULL REFERENCES staff_users(id),
 effective_from timestamptz NOT NULL,effective_until timestamptz,revoked_at timestamptz,
 approved_by uuid NOT NULL REFERENCES staff_users(id),
 approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 500),
 PRIMARY KEY(organisation_id,site_id,agreement_id,staff_user_id),
 FOREIGN KEY(organisation_id,site_id,agreement_id) REFERENCES partner_claim_agreements(organisation_id,site_id,id),
 CHECK (effective_until IS NULL OR effective_until>effective_from)
);
CREATE TABLE public.partner_claims (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,
 aggregate_type text NOT NULL DEFAULT 'partner-claim' CHECK(aggregate_type='partner-claim'),
 agreement_id uuid NOT NULL,reservation_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency_code text NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 state text NOT NULL CHECK(state IN ('submitted','approved','rejected','settled')),
 version integer NOT NULL CHECK(version>0),submitted_by uuid NOT NULL REFERENCES staff_users(id),
 reviewed_by uuid REFERENCES staff_users(id),review_grant_id uuid,
 review_reason text,review_evidence_id uuid,settlement_evidence_id uuid,settled_by uuid REFERENCES staff_users(id),
 settlement_reference text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,reservation_id),
 UNIQUE(organisation_id,site_id,settlement_reference),
 FOREIGN KEY(organisation_id,site_id,id,aggregate_type) REFERENCES aggregate_roots(organisation_id,site_id,id,aggregate_type),
 FOREIGN KEY(organisation_id,site_id,agreement_id) REFERENCES partner_claim_agreements(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,reservation_id) REFERENCES technician_reservations(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,review_grant_id) REFERENCES staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,review_evidence_id) REFERENCES evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,settlement_evidence_id) REFERENCES evidence_records(organisation_id,site_id,id),
 CHECK(state='submitted' OR (reviewed_by IS NOT NULL AND reviewed_by<>submitted_by AND review_grant_id IS NOT NULL AND review_reason IS NOT NULL)),
 CHECK(state NOT IN ('approved','settled') OR review_evidence_id IS NOT NULL),
 CHECK(state<>'settled' OR (settled_by IS NOT NULL AND settlement_evidence_id IS NOT NULL AND settlement_reference IS NOT NULL))
);
ALTER TABLE partner_claim_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_claim_agreements FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_claim_managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_claim_managers FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY partner_agreement_scope ON partner_claim_agreements USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY partner_manager_scope ON partner_claim_managers USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY partner_claim_scope ON partner_claims USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON partner_claim_agreements,partner_claim_managers,partner_claims FROM PUBLIC;
GRANT SELECT ON partner_claim_agreements,partner_claim_managers TO vmms_runtime;
GRANT SELECT,INSERT,UPDATE ON partner_claims TO vmms_runtime;
-- Claim details are visible only to the named manager or current finance reviewers.
DROP POLICY partner_claim_scope ON partner_claims;
CREATE POLICY partner_claim_read ON partner_claims FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND (EXISTS(SELECT 1 FROM partner_claim_managers m WHERE m.organisation_id=partner_claims.organisation_id
   AND m.site_id=partner_claims.site_id AND m.agreement_id=partner_claims.agreement_id
   AND m.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND m.revoked_at IS NULL AND m.effective_from<=clock_timestamp()
   AND (m.effective_until IS NULL OR m.effective_until>clock_timestamp()))
 OR EXISTS(SELECT 1 FROM staff_authority_grants g WHERE g.organisation_id=partner_claims.organisation_id
   AND g.site_id=partner_claims.site_id AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND g.capability IN ('partner.claim.review','partner.claim.settle') AND g.revoked_at IS NULL
   AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())))
);
CREATE POLICY partner_claim_insert ON partner_claims FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND submitted_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND state='submitted' AND version=1
 AND EXISTS(SELECT 1 FROM partner_claim_managers m WHERE m.organisation_id=partner_claims.organisation_id
   AND m.site_id=partner_claims.site_id AND m.agreement_id=partner_claims.agreement_id
   AND m.staff_user_id=partner_claims.submitted_by AND m.revoked_at IS NULL
   AND m.effective_from<=clock_timestamp() AND (m.effective_until IS NULL OR m.effective_until>clock_timestamp()))
);
CREATE POLICY partner_claim_update ON partner_claims FOR UPDATE USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM staff_authority_grants g WHERE g.organisation_id=partner_claims.organisation_id
   AND g.site_id=partner_claims.site_id AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND g.capability IN ('partner.claim.review','partner.claim.settle') AND g.revoked_at IS NULL
   AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
