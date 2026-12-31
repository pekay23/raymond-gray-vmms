import {createHash} from 'node:crypto';

// Names are ordered bytewise. Numeric prefixes may have gaps or duplicates.
export function migrationPlan(manifest: readonly string[], applied: readonly string[]): string[] {
  if (!manifest.length || manifest.some((name, index) =>
    !/^\d{3}_[a-z0-9_]+\.sql$/.test(name) || (index > 0 && name <= manifest[index - 1]!)
  )) throw new Error('Invalid or unordered migration manifest.');
  const known = new Set(manifest);
  const actual = new Set(applied);
  if (actual.size !== applied.length || applied.some(name => !known.has(name)))
    throw new Error('Duplicate or unknown migration in database ledger.');
  const prefix = manifest.slice(0, actual.size);
  if (prefix.some(name => !actual.has(name)))
    throw new Error('Database migration ledger contains a gap.');
  return manifest.slice(actual.size);
}

export function assertReviewedManifest(files: readonly string[], reviewed: readonly string[]): void {
  migrationPlan(files, []);
  if (files.length !== reviewed.length || files.some((name, index) => name !== reviewed[index]))
    throw new Error('Migration files differ from the reviewed release manifest.');
}

// This release was reviewed against the deployed Vercel baseline. Never use
// it to bootstrap or silently upgrade an older production database.
export function vercelProductionMigrationPlan(manifest: readonly string[], applied: readonly string[]): string[] {
  const pending = migrationPlan(manifest, applied);
  const baseline = manifest.indexOf('392_reviewed_worker_parts_privileges.sql');
  if (baseline < 0 || applied.length <= baseline)
    throw new Error('Production ledger is older than the reviewed Vercel baseline.');
  return pending;
}

export function assertProductionMigrationPrincipal(name: string): void {
  if (!name || name === 'vmms_runtime' || name === 'vmms_cf_runtime')
    throw new Error('Production migrations require a separate controlled migration principal.');
}

export function assertMigrationChecksum(name: string, sql: string, checksums: Readonly<Record<string,string>>): void {
  if (createHash('sha256').update(sql,'utf8').digest('hex') !== checksums[name])
    throw new Error('Migration content differs from the reviewed checksum: '+name);
}

// A catchment rollout can only follow the fully reviewed 400 ledger.
export function assertCatchmentProductionBaseline(
  manifest: readonly string[], applied: readonly string[], bridgeVerified: boolean,
): void {
  const last = '401_service_catchment_recovery.sql';
  const index = manifest.indexOf(last);
  const pending = migrationPlan(manifest, applied);
  if (index < 0 || index !== manifest.length - 1 || applied.length < index ||
      applied.length > index + 1 || pending.some(name => name !== last))
    throw new Error('Production ledger is not the exact reviewed 400/401 baseline.');
  if (!bridgeVerified) throw new Error('The catchment bridge must be verified before migration.');
}
