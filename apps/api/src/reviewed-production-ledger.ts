// The P03 ledger remains frozen for historical release proofs. This manifest
// identifies the additive staff workspace and parts release reviewed here.
import {localMigrationLedger} from './local-migration-ledger.js';
export const reviewedProductionLedger = [...localMigrationLedger] as const;
