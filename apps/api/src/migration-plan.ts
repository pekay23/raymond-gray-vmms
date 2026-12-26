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

export function assertMigrationChecksum(name: string, sql: string, checksums: Readonly<Record<string,string>>): void {
  if (createHash('sha256').update(sql,'utf8').digest('hex') !== checksums[name])
    throw new Error('Migration content differs from the reviewed checksum: '+name);
}
