import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readdir,readFile} from 'node:fs/promises';
import {migrationPlan,assertReviewedManifest,assertMigrationChecksum,vercelProductionMigrationPlan,assertProductionMigrationPrincipal} from '../src/migration-plan.js';
import {migrationChecksums} from '../src/migration-checksums.js';
import {productionLedger} from '../src/cloudflare-production-ledger.js';
import {localMigrationLedger} from '../src/local-migration-ledger.js';
import {edgeReadProductionLedger} from '../src/reviewed-production-ledger.js';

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
test('employee pilot migration cannot enter the approved production 400 release',()=>{
  assert.deepEqual(localMigrationLedger.slice(-4),['401_staff_invitation_actions.sql','402_scoped_staff_realm_revocation.sql','403_service_catchment_recovery.sql','404_staff_role_access_reauthentication.sql']);
  assert.equal(edgeReadProductionLedger.at(-1),'400_edge_personal_partner_hr_read.sql');
  assert.deepEqual(edgeReadProductionLedger,localMigrationLedger.slice(0,-4));
  assert.throws(()=>migrationPlan(edgeReadProductionLedger,localMigrationLedger));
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
