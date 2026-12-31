import { createHash } from 'node:crypto';

// A separate recovery identity supplies these bindings. The API and scan
// worker never receive backup or restore bucket access.
type ObjectBody = { size: number; version: string; body: ReadableStream<Uint8Array> };
export interface RecoveryBucket {
  get(key: string): Promise<ObjectBody | null>;
  put(key: string, body: Uint8Array, options: { onlyIf: Headers }): Promise<{ version: string } | null>;
}
export type EvidenceCatalogEntry = {
  evidenceId: string; objectType: 'accepted' | 'quarantine'; objectKey: string;
  sizeBytes: number; sha256: string; objectVersion: string;
};
export type EvidenceBackupEntry = EvidenceCatalogEntry & { backupKey: string; backupVersion: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = 10 * 1024 * 1024;

function validate(entry: EvidenceCatalogEntry) {
  if (!uuid.test(entry.evidenceId) || !['accepted', 'quarantine'].includes(entry.objectType) ||
    entry.objectKey !== entry.objectType + '/' + entry.evidenceId ||
    !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 1 || entry.sizeBytes > maxBytes ||
    !/^[a-f0-9]{64}$/.test(entry.sha256) || !entry.objectVersion || entry.objectVersion.length > 256)
    throw new Error('Invalid evidence recovery catalog entry.');
}

async function verified(bucket: RecoveryBucket, key: string, entry: EvidenceCatalogEntry, version: string) {
  const object = await bucket.get(key);
  if (!object || object.size !== entry.sizeBytes || object.version !== version) {
    if (object) await object.body.cancel().catch(() => undefined);
    throw new Error('Evidence recovery object or version mismatch.');
  }
  const reader = object.body.getReader();
  const bytes = new Uint8Array(entry.sizeBytes);
  let offset = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (offset + part.value.byteLength > bytes.length) throw new Error('Evidence recovery size mismatch.');
      bytes.set(part.value, offset); offset += part.value.byteLength;
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  if (offset !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
    throw new Error('Evidence recovery hash mismatch.');
  return bytes;
}

function backupKey(snapshotId: string, entry: EvidenceCatalogEntry) {
  if (!uuid.test(snapshotId)) throw new Error('Invalid evidence database snapshot identifier.');
  validate(entry);
  return 'backup/' + snapshotId + '/' + entry.objectKey;
}

/** Copies one catalogued object without overwriting an existing backup. */
export async function backupEvidenceObject(source: RecoveryBucket, backup: RecoveryBucket,
  snapshotId: string, entry: EvidenceCatalogEntry): Promise<EvidenceBackupEntry> {
  if (source === backup) throw new Error('Evidence backup must use a separate bucket.');
  const key = backupKey(snapshotId, entry);
  const bytes = await verified(source, entry.objectKey, entry, entry.objectVersion);
  const written = await backup.put(key, bytes, { onlyIf: new Headers({ 'If-None-Match': '*' }) });
  if (!written) throw new Error('Evidence backup already exists.');
  await verified(backup, key, entry, written.version);
  return { ...entry, backupKey: key, backupVersion: written.version };
}

/** Restore only into a separate isolated bucket. Existing objects are never replaced. */
export async function restoreEvidenceObject(backup: RecoveryBucket, restore: RecoveryBucket,
  snapshotId: string, entry: EvidenceBackupEntry): Promise<void> {
  if (backup === restore) throw new Error('Evidence restore must use a separate bucket.');
  const key = backupKey(snapshotId, entry);
  if (entry.backupKey !== key || !entry.backupVersion || entry.backupVersion.length > 256)
    throw new Error('Invalid evidence backup manifest.');
  const bytes = await verified(backup, key, entry, entry.backupVersion);
  const written = await restore.put(entry.objectKey, bytes, { onlyIf: new Headers({ 'If-None-Match': '*' }) });
  if (!written) throw new Error('Evidence restore target already exists.');
  await verified(restore, entry.objectKey, entry, written.version);
}
