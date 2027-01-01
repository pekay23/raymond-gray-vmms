// Candidate for the separately reviewed additive 399 rollout.
import {localMigrationLedger} from './local-migration-ledger.js';
export const reviewedProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('400_edge_personal_partner_hr_read.sql'));
export const edgeReadProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('401_service_catchment_recovery.sql'));
export const catchmentProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('401_service_catchment_recovery.sql')+1);
export const evProductionLedger = localMigrationLedger.slice(0,localMigrationLedger.indexOf('399_hv_permit_workflow.sql'));
