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

// Validate the complete source tree before selecting a separately reviewed
// production prefix. Later local migrations must never become pending here.
export function selectReviewedMigrationManifest(
  files: readonly string[], local: readonly string[], approved?: readonly string[],
): readonly string[] {
  assertReviewedManifest(files, local);
  if (!approved) return files;
  assertReviewedManifest(files.slice(0, approved.length), approved);
  return approved;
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
