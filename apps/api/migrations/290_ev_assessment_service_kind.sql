-- EV assessment is an assessment-only service kind. It never authorizes repair.
ALTER TABLE public.service_requests DROP CONSTRAINT IF EXISTS service_requests_request_kind_check;
ALTER TABLE public.service_requests ADD CONSTRAINT service_requests_request_kind_check
  CHECK (request_kind IN ('repair-maintenance','routine-maintenance','psai','service-centre-pdi','ev-assessment'));
ALTER TABLE public.work_orders DROP CONSTRAINT IF EXISTS work_orders_service_kind_check;
ALTER TABLE public.work_orders ADD CONSTRAINT work_orders_service_kind_check
  CHECK (service_kind IN ('repair-maintenance','routine-maintenance','psai','service-centre-pdi','ev-assessment'));
COMMENT ON COLUMN public.work_orders.service_kind IS
  'Requested service category. ev-assessment is assessment-only and never authorizes repair.';
