import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readdir,readFile} from 'node:fs/promises';
import {migrationPlan,selectReviewedMigrationManifest,assertReviewedManifest,assertMigrationChecksum,vercelProductionMigrationPlan,assertProductionMigrationPrincipal} from '../src/migration-plan.js';
import {migrationChecksums} from '../src/migration-checksums.js';
import {productionLedger} from '../src/cloudflare-production-ledger.js';
import {localMigrationLedger} from '../src/local-migration-ledger.js';
import {catchmentProductionLedger} from '../src/reviewed-production-ledger.js';

test('reviewed manifest matches files and accepts numbering gaps and duplicate prefixes',async()=>{
  const files=(await readdir(new URL('../migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort();
  assertReviewedManifest(files,localMigrationLedger);
  assert.throws(()=>assertReviewedManifest(files,productionLedger));
  for(const file of files) assertMigrationChecksum(file,await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'),migrationChecksums);
  assert.throws(()=>assertMigrationChecksum(files[0]!,'modified SQL',migrationChecksums));
  assert.deepEqual(migrationPlan(files,files.slice(0,-1)),[files.at(-1)]);
  assert.deepEqual(migrationPlan(files,files),[]);
  assert.deepEqual(migrationPlan(['001_a.sql','003_a.sql','003_b.sql'],['001_a.sql']),['003_a.sql','003_b.sql']);
});
test('unknown, duplicate, missing and reordered migration inputs fail closed',()=>{
  const files=['001_a.sql','003_b.sql'];
  for(const applied of [['002_unknown.sql'],['001_a.sql','001_a.sql'],['003_b.sql']])
    assert.throws(()=>migrationPlan(files,applied));
  for(const manifest of [[],['../001_a.sql'],['003_b.sql','001_a.sql'],['001_a.sql','001_a.sql']])
    assert.throws(()=>migrationPlan(manifest,[]));
  assert.throws(()=>assertReviewedManifest(files,['001_a.sql']));
});

test('Vercel production migrations require the released baseline and a separate principal',()=>{
  const files=localMigrationLedger;
  const baseline=files.indexOf('392_reviewed_worker_parts_privileges.sql');
  assert.ok(baseline>0);
  assert.throws(()=>vercelProductionMigrationPlan(files,files.slice(0,baseline)));
  assert.throws(()=>vercelProductionMigrationPlan(['001_a.sql'],['001_a.sql']));
  for(let n=baseline+1;n<=files.length;n++)
    assert.deepEqual(vercelProductionMigrationPlan(files,files.slice(0,n)),files.slice(n));
  assert.throws(()=>vercelProductionMigrationPlan(files,[files[1]!]));
  for(const principal of ['', 'vmms_runtime','vmms_cf_runtime'])
    assert.throws(()=>assertProductionMigrationPrincipal(principal));
  assert.doesNotThrow(()=>assertProductionMigrationPrincipal('fixture_owner'));
});

test('G5 settlement audit remains outside the approved production migration ledger',()=>{
  assert.equal(catchmentProductionLedger.at(-1),'401_service_catchment_recovery.sql');
  assert.throws(()=>assertReviewedManifest(localMigrationLedger,catchmentProductionLedger));
});

test('offboarding is excluded from approved catchment production ledger',()=>{
  assert.equal(catchmentProductionLedger.at(-1),'401_service_catchment_recovery.sql');
  assert.equal((catchmentProductionLedger as readonly string[]).includes('405_staff_employment_offboarding.sql'),false);
});

test('intake evidence fix remains outside approved catchment ledger',()=>{
  assert.equal(catchmentProductionLedger.at(-1),'401_service_catchment_recovery.sql');
  assert.equal((catchmentProductionLedger as readonly string[]).includes('407_intake_evidence_reference_fix.sql'),false);
});

test('production selection validates all source files and stops at the approved 401 prefix',()=>{
  const selected=selectReviewedMigrationManifest(localMigrationLedger,localMigrationLedger,catchmentProductionLedger);
  assert.equal(selected.at(-1),'401_service_catchment_recovery.sql');
  assert.deepEqual(migrationPlan(selected,selected.slice(0,-1)),['401_service_catchment_recovery.sql']);
  assert.throws(()=>migrationPlan(selected,localMigrationLedger));
  assert.deepEqual(selectReviewedMigrationManifest(localMigrationLedger,localMigrationLedger),localMigrationLedger);
  assert.throws(()=>selectReviewedMigrationManifest(localMigrationLedger.slice(0,-1),localMigrationLedger,catchmentProductionLedger));
  assert.throws(()=>selectReviewedMigrationManifest(localMigrationLedger,localMigrationLedger,['001_wrong.sql']));
});
