-- Inventory policy approved in the local owner review of 2026-12-28.
-- No staff placements or inspection grants are seeded.
INSERT INTO public.staff_role_profiles(code,label,description,assignable_by_head)
 VALUES('parts-logistics','Parts Logistics','Coordinates supplier deliveries and parts custody.',true);
CREATE TABLE public.parts_site_suppliers (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 party_id uuid NOT NULL, display_name text NOT NULL, associated_by uuid NOT NULL REFERENCES public.staff_users(id),
 reason text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,party_id),
 FOREIGN KEY(organisation_id,party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE TABLE public.parts_supplier_status_revisions (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,supplier_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>1),state text NOT NULL CHECK(state IN ('active','inactive')),
 recorded_by uuid NOT NULL REFERENCES public.staff_users(id),reason text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,supplier_id,revision),
 FOREIGN KEY(organisation_id,site_id,supplier_id) REFERENCES public.parts_site_suppliers(organisation_id,site_id,id)
);
CREATE TABLE public.parts_serials (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 serial_key text NOT NULL CHECK(length(serial_key) BETWEEN 1 AND 120),
 UNIQUE(organisation_id,serial_key), UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE TABLE public.parts_goods_receipts (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 supplier_id uuid NOT NULL, proposal_id uuid NOT NULL, proposal_revision integer NOT NULL,
 quantity numeric(18,3) NOT NULL CHECK(quantity>0), unit text NOT NULL CHECK(unit IN ('piece','set','pack','m','L','kg')),
 serial_id uuid, supplier_lot text, document_reference text NOT NULL, received_at timestamptz NOT NULL,
 received_by uuid NOT NULL REFERENCES public.staff_users(id), reason text NOT NULL,
 replaces_id uuid, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(unit IN ('m','L','kg') OR quantity=trunc(quantity)),
 CHECK(serial_id IS NULL OR (unit='piece' AND quantity=1)),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,replaces_id),
 FOREIGN KEY(organisation_id,site_id,supplier_id) REFERENCES public.parts_site_suppliers(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,proposal_id,proposal_revision)
 REFERENCES public.parts_catalogue_proposal_revisions(organisation_id,site_id,proposal_id,revision),
 FOREIGN KEY(organisation_id,site_id,serial_id) REFERENCES public.parts_serials(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,replaces_id) REFERENCES public.parts_goods_receipts(organisation_id,site_id,id)
);
CREATE TABLE public.parts_stock_movements (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, receipt_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('release','reserve','unreserve','issue','return','reverse-receipt')),
 quantity numeric(18,3) NOT NULL CHECK(quantity>0), reservation_id uuid, work_order_id uuid, task_id uuid,
 actor_id uuid NOT NULL REFERENCES public.staff_users(id), reason text NOT NULL, evidence_reference text,
 grant_id uuid, grant_revision integer, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((kind IN ('reserve','unreserve','issue','return')) = (work_order_id IS NOT NULL)),
 CHECK((kind IN ('unreserve','issue','return')) = (reservation_id IS NOT NULL)),
 CHECK(kind<>'release' OR (evidence_reference IS NOT NULL AND grant_id IS NOT NULL AND grant_revision IS NOT NULL)),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,receipt_id) REFERENCES public.parts_goods_receipts(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,reservation_id) REFERENCES public.parts_stock_movements(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,work_order_id,task_id) REFERENCES public.tasks(organisation_id,site_id,work_order_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE INDEX parts_stock_receipt_idx ON public.parts_stock_movements(organisation_id,site_id,receipt_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['parts_site_suppliers','parts_supplier_status_revisions','parts_serials','parts_goods_receipts','parts_stock_movements'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY site_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_work_order_task_work_entry_change()',t);
 END LOOP;
END $$;
CREATE FUNCTION public.lock_parts_release_grant() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability='parts.stock.release'
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp()
 OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_parts_release_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_parts_release_grant() TO vmms_runtime;
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('||
 prior||' OR action = ''parts-inventory-read-prepared'')';
END $$;
