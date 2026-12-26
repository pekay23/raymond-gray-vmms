-- Unverified platform reports. These fields never confer authority or consent.
ALTER TABLE public.platform_vehicle_booking_reported_facts
 ADD COLUMN reported_service_package text CHECK (reported_service_package IN ('A1','A2','B1','B2')),
 ADD COLUMN reported_attendance text CHECK (length(reported_attendance)<=160),
 ADD COLUMN reported_recovery_requested boolean,
 ADD COLUMN reported_recovery_destination text CHECK (length(reported_recovery_destination)<=500),
 ADD COLUMN reported_payer_type text CHECK (length(reported_payer_type)<=80),
 ADD COLUMN reported_payer_name text CHECK (length(reported_payer_name)<=500),
 ADD COLUMN reported_claim_reference text CHECK (length(reported_claim_reference)<=160),
 ADD COLUMN reported_preferred_date date,
 ADD COLUMN reported_preferred_time text CHECK (reported_preferred_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 ADD COLUMN reported_diagnostic_equipment_requested boolean,
 ADD COLUMN reported_incident_type text CHECK (length(reported_incident_type)<=80);
GRANT INSERT (organisation_id,site_id,booking_link_id,reported_service_package,reported_attendance,
 reported_recovery_requested,reported_recovery_destination,reported_payer_type,reported_payer_name,
 reported_claim_reference,reported_preferred_date,reported_preferred_time,reported_diagnostic_equipment_requested,
 reported_incident_type) ON public.platform_vehicle_booking_reported_facts TO vmms_runtime;
