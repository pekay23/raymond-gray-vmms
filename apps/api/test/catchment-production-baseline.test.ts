import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertCatchmentProductionBaseline} from '../src/migration-plan.js';
import {localMigrationLedger as ledger} from '../src/local-migration-ledger.js';

test('catchment production migration requires the exact 402/403 ledger and verified bridge',()=>{
 assert.doesNotThrow(()=>assertCatchmentProductionBaseline(ledger,ledger.slice(0,-1),true));
 assert.doesNotThrow(()=>assertCatchmentProductionBaseline(ledger,ledger,true));
 assert.throws(()=>assertCatchmentProductionBaseline(ledger,ledger.slice(0,-2),true));
 assert.throws(()=>assertCatchmentProductionBaseline(ledger,ledger.slice(0,-1),false));
 assert.throws(()=>assertCatchmentProductionBaseline(ledger,[...ledger,'999_unknown.sql'],true));
 assert.throws(()=>assertCatchmentProductionBaseline(ledger,ledger.filter((_,i)=>i!==5),true));
});
