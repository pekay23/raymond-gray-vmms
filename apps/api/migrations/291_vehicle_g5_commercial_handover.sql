CREATE UNIQUE INDEX IF NOT EXISTS vehicle_technical_release_scope_id ON public.vehicle_technical_release_decisions(organisation_id,site_id,id);
CREATE TABLE public.vehicle_g5_handover_decisions (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, work_order_id uuid NOT NULL,
 technical_release_id uuid NOT NULL, invoice_revision_id uuid NOT NULL, paid_minor bigint NOT NULL CHECK (paid_minor>=0),
 currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'), recipient_name text NOT NULL,
 custody_reference text NOT NULL, handover_notes text NOT NULL, decided_by uuid NOT NULL REFERENCES public.staff_users(id),
 decision_grant_id uuid NOT NULL, command_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organisation_id,site_id,work_order_id),
 FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,technical_release_id) REFERENCES public.vehicle_technical_release_decisions(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,invoice_revision_id) REFERENCES public.vehicle_invoice_revisions(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,decided_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.vehicle_g5_handover_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_g5_handover_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_g5_scope ON public.vehicle_g5_handover_decisions USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid) WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_g5_handover_decisions FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_g5_handover_decisions TO vmms_runtime;
