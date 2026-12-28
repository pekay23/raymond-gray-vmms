// Exact reviewed additive schema generation for the Cloudflare recovery.
import {localMigrationLedger} from './local-migration-ledger.js';
export const reviewedProductionLedger = [...localMigrationLedger] as const;
