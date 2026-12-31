import {productionLedger} from './cloudflare-production-ledger.js';

// Local review only. Production continues to require the separately reviewed ledger.
export const localMigrationLedger = [
  ...productionLedger,
  '382_quality_inspection_report_audit.sql',
  '383_staff_authority_registry_audit.sql',
  '384_attendance_location_consent.sql',
  '385_attendance_location_review.sql',
  '386_head_finance_totals.sql',
  '387_head_attendance_read.sql',
  '388_billing_workspace_read_audit.sql',
  '389_parts_requests.sql',
  '390_parts_catalogue_proposals.sql',
  '391_parts_inventory.sql',
  '392_reviewed_worker_parts_privileges.sql',
  '393_g2_technical_scope_reviews.sql',
  '394_g2_dispatch_authorizations.sql',
  '395_post_release_inspection.sql',
  '396_hv_responsibility_assignments.sql',
  '397_runtime_migration_ledger_readonly.sql',
  '398_ev_report_share_revocations.sql',
  '399_hv_permit_workflow.sql',
  '400_edge_personal_partner_hr_read.sql',
  '401_staff_invitation_actions.sql',
  '402_scoped_staff_realm_revocation.sql',
  '403_service_catchment_recovery.sql',
  '404_staff_role_access_reauthentication.sql',
] as const;
