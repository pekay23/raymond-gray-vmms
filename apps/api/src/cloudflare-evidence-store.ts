import type { Readable } from 'node:stream';
import type { PrivateEvidenceStore } from './evidence.js';

// Structural types keep the adapter independent of a deployed Worker binding.
export interface PrivateR2Bucket {
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  put(key: string, body: ReadableStream<Uint8Array>, options: {
    onlyIf: Headers;
    httpMetadata: { contentType: string };
    customMetadata: Record<string, string>;
  }): Promise<object | null>;
  delete(key: string): Promise<void>;
}

type FixedStream = { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
type FixedStreamConstructor = new (length: number) => FixedStream;

function checkKey(key: string, state: 'quarantine' | 'accepted'): void {
  if (!new RegExp(`^${state}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'i').test(key))
    throw new Error('Invalid private evidence object key.');
}

function nodeStream(body: Readable): ReadableStream<Uint8Array> {
  const iterator = body[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else if (typeof next.value === 'string') controller.enqueue(new TextEncoder().encode(next.value));
        else if (next.value instanceof Uint8Array) controller.enqueue(next.value);
        else throw new Error('Invalid evidence stream chunk.');
      } catch (error) { controller.error(error); }
    },
    async cancel() { await iterator.return?.(); },
  });
}

/** Private binding only. No public URLs or scanner verdicts are produced here. */
export class CloudflareEvidenceStore implements PrivateEvidenceStore {
  constructor(private readonly bucket: PrivateR2Bucket) {}

  private async put(key: string, body: ReadableStream<Uint8Array>, size: number, state: 'quarantine' | 'accepted') {
    const FixedLength = (globalThis as unknown as { FixedLengthStream?: FixedStreamConstructor }).FixedLengthStream;
    if (!FixedLength || !Number.isSafeInteger(size) || size < 1 || size > 10 * 1024 * 1024)
      throw new Error('A supported fixed-length evidence stream is required.');
    const fixed = new FixedLength(size);
    const copying = body.pipeTo(fixed.writable);
    // Observe both promises immediately so a failed put also cancels the source.
    const stored = this.bucket.put(key, fixed.readable, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: 'application/octet-stream' },
      customMetadata: { 'vmms-private-state': state },
    });
    const [object] = await Promise.all([stored, copying]);
    if (!object) throw new Error('Private evidence object already exists.');
  }

  async putQuarantine(key: string, body: Readable, sizeBytes: number) {
    checkKey(key, 'quarantine');
    await this.put(key, nodeStream(body), sizeBytes, 'quarantine');
  }

  private async read(key: string, state: 'quarantine' | 'accepted') {
    checkKey(key, state);
    const object = await this.bucket.get(key);
    if (!object) throw new Error('Private evidence object is unavailable.');
    return object;
  }

  async readQuarantine(key: string) { return (await this.read(key, 'quarantine')).body; }
  async readAccepted(key: string) { return (await this.read(key, 'accepted')).body; }

  async promoteAccepted(sourceKey: string, targetKey: string) {
    checkKey(targetKey, 'accepted');
    if (sourceKey.slice('quarantine/'.length) !== targetKey.slice('accepted/'.length))
      throw new Error('Evidence promotion must retain the same identifier.');
    const source = await this.read(sourceKey, 'quarantine');
    // A previous attempt may have copied the object before its database commit.
    // The caller independently verifies the accepted bytes before recording clean.
    const existing = await this.bucket.get(targetKey);
    if (existing) {
      await Promise.all([source.body.cancel(), existing.body.cancel()]);
      return;
    }
    await this.put(targetKey, source.body, source.size, 'accepted');
  }

  async delete(key: string) {
    checkKey(key, 'quarantine');
    await this.bucket.delete(key);
  }
}
