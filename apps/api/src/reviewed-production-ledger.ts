// Candidate for the separately reviewed additive 399 rollout.
import {localMigrationLedger} from './local-migration-ledger.js';
export const reviewedProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('400_edge_personal_partner_hr_read.sql'));
// Keep the approved production release frozen when later local migrations are added.
export const edgeReadProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('401_staff_invitation_actions.sql'));
export const evProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('399_hv_permit_workflow.sql'));
