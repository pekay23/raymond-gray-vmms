-- Billing record structures. No invoice, sequence, policy, rate, grant or receipt is seeded.
CREATE TABLE public.vehicle_invoice_revisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  state text NOT NULL CHECK (state IN ('checked','issued','voided','credited')),
  payer_party_id uuid NOT NULL,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  total_minor bigint NOT NULL CHECK (total_minor>=0),
  source_snapshot jsonb NOT NULL CHECK (jsonb_typeof(source_snapshot)='array' AND length(source_snapshot::text)<=65536),
  configuration_revision_id uuid NOT NULL,
  checker_id uuid NOT NULL REFERENCES public.staff_users(id),
  checker_grant_id uuid NOT NULL,
  issuer_id uuid REFERENCES public.staff_users(id),
  issuer_grant_id uuid,
  number_text text,
  content_sha256 text CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  checker_command_id uuid NOT NULL,
  issuer_command_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state='checked' AND issuer_id IS NULL AND issuer_grant_id IS NULL AND issuer_command_id IS NULL AND number_text IS NULL AND content_sha256 IS NULL)
    OR (state<>'checked' AND issuer_id IS NOT NULL AND issuer_grant_id IS NOT NULL AND issuer_command_id IS NOT NULL
      AND length(btrim(number_text)) BETWEEN 1 AND 100 AND content_sha256 IS NOT NULL)),
  CHECK (checker_id IS DISTINCT FROM issuer_id),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,invoice_id,revision),
  UNIQUE (organisation_id,site_id,number_text),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,payer_party_id) REFERENCES public.parties(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,checker_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,issuer_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,checker_id,checker_command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (organisation_id,site_id,issuer_id,issuer_command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_payment_allocations (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  invoice_revision_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  allocated_by uuid NOT NULL REFERENCES public.staff_users(id),
  allocation_grant_id uuid NOT NULL,
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,id,invoice_revision_id),
  FOREIGN KEY (organisation_id,site_id,payment_id) REFERENCES public.finance_verified_external_payments(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,invoice_revision_id) REFERENCES public.vehicle_invoice_revisions(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,allocation_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,allocated_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_receipts (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  invoice_revision_id uuid NOT NULL,
  allocation_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  receipt_number text NOT NULL CHECK (length(btrim(receipt_number)) BETWEEN 1 AND 100),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  issued_by uuid NOT NULL REFERENCES public.staff_users(id),
  issue_grant_id uuid NOT NULL,
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,allocation_id),
  UNIQUE (organisation_id,site_id,receipt_number),
  FOREIGN KEY (organisation_id,site_id,invoice_revision_id) REFERENCES public.vehicle_invoice_revisions(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,allocation_id,invoice_revision_id)
    REFERENCES public.vehicle_payment_allocations(organisation_id,site_id,id,invoice_revision_id),
  FOREIGN KEY (organisation_id,site_id,issue_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,issued_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.vehicle_invoice_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_invoice_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payment_allocations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_receipts FORCE ROW LEVEL SECURITY;
-- Read policies require both current site membership and a named Finance grant.
CREATE POLICY vehicle_invoices_read ON public.vehicle_invoice_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.memberships m
    WHERE m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND m.site_id=vehicle_invoice_revisions.site_id AND m.active)
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_invoice_revisions.organisation_id
      AND g.site_id=vehicle_invoice_revisions.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability IN ('finance.invoice.read','invoice.check','invoice.issue','payment.allocate','receipt.issue') AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_allocations_read ON public.vehicle_payment_allocations FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.vehicle_invoice_revisions invoice
    WHERE invoice.organisation_id=vehicle_payment_allocations.organisation_id
      AND invoice.site_id=vehicle_payment_allocations.site_id
      AND invoice.id=vehicle_payment_allocations.invoice_revision_id)
);
CREATE POLICY vehicle_receipts_read ON public.vehicle_receipts FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.vehicle_invoice_revisions invoice
    WHERE invoice.organisation_id=vehicle_receipts.organisation_id
      AND invoice.site_id=vehicle_receipts.site_id
      AND invoice.id=vehicle_receipts.invoice_revision_id)
);
CREATE FUNCTION public.reject_vehicle_billing_history_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'vehicle billing history is immutable'; END $$;
REVOKE ALL ON FUNCTION public.reject_vehicle_billing_history_change() FROM PUBLIC;
CREATE TRIGGER vehicle_invoice_revisions_immutable BEFORE UPDATE OR DELETE ON public.vehicle_invoice_revisions
  FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
CREATE TRIGGER vehicle_payment_allocations_immutable BEFORE UPDATE OR DELETE ON public.vehicle_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
CREATE TRIGGER vehicle_receipts_immutable BEFORE UPDATE OR DELETE ON public.vehicle_receipts
  FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
REVOKE ALL ON public.vehicle_invoice_revisions,public.vehicle_payment_allocations,public.vehicle_receipts FROM PUBLIC;
GRANT SELECT ON public.vehicle_invoice_revisions,public.vehicle_payment_allocations,public.vehicle_receipts TO vmms_runtime;
