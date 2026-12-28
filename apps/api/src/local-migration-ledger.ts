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
] as const;
