import { Readable } from 'node:stream';
import type { PrivateEvidenceStore } from './evidence.js';
import type { PrivateScannerBinding } from './cloudflare-evidence-scanner.js';

const origin = 'https://vmms-private-evidence-storage.internal';
export function validEvidenceKey(key: string, state: 'quarantine' | 'accepted') {
  const [prefix, id, extra] = key.split('/');
  return prefix === state && extra === undefined && !!id &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/** The API never receives a bucket binding or a quarantine-read/promotion capability. */
export class BoundEvidenceApiStore implements PrivateEvidenceStore {
  constructor(private readonly binding: PrivateScannerBinding) {}
  private async call(key: string, state: 'quarantine' | 'accepted', method: string, body?: Readable, size?: number) {
    if (!validEvidenceKey(key, state)) throw new Error('Invalid private evidence key.');
    const options: RequestInit & { duplex?: 'half' } = { method };
    if (body) {
      if (!Number.isSafeInteger(size) || size! < 1 || size! > 10 * 1024 * 1024) throw new Error('Invalid evidence size.');
      options.body = Readable.toWeb(body) as ReadableStream<Uint8Array>;
      options.duplex = 'half';
      options.headers = { 'x-vmms-evidence-length': String(size) };
    }
    const response = await this.binding.fetch(new Request(origin + '/v1/' + key, options));
    if (!response.ok) throw new Error('Private evidence storage is unavailable.');
    return response;
  }
  async putQuarantine(key: string, body: Readable, size: number) { await this.call(key, 'quarantine', 'PUT', body, size); }
  async readAccepted(key: string) {
    const response = await this.call(key, 'accepted', 'GET');
    if (!response.body) throw new Error('Private evidence object is unavailable.');
    return response.body;
  }
  async delete(key: string) { await this.call(key, 'quarantine', 'DELETE'); }
  async readQuarantine(): Promise<ReadableStream<Uint8Array>> { throw new Error('API quarantine reads are forbidden.'); }
  async promoteAccepted(): Promise<void> { throw new Error('API evidence promotion is forbidden.'); }
}

/** Private service binding only. The bucket is deliberately absent from the API. */
export function evidenceApiStorageHandler(store: PrivateEvidenceStore) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const key = url.pathname.slice('/v1/'.length);
    if (url.origin !== origin || !url.pathname.startsWith('/v1/') || url.search ||
      !(validEvidenceKey(key, 'quarantine') || validEvidenceKey(key, 'accepted')))
      return new Response(null, { status: 404 });
    try {
      if (request.method === 'PUT' && validEvidenceKey(key, 'quarantine')) {
        const size = Number(request.headers.get('x-vmms-evidence-length'));
        if (!request.body || !Number.isSafeInteger(size) || size < 1 || size > 10 * 1024 * 1024)
          return new Response(null, { status: 400 });
        await store.putQuarantine(key, Readable.fromWeb(request.body), size);
        return new Response(null, { status: 201 });
      }
      if (request.method === 'DELETE' && validEvidenceKey(key, 'quarantine')) {
        await store.delete(key); return new Response(null, { status: 204 });
      }
      if (request.method === 'GET' && validEvidenceKey(key, 'accepted'))
        return new Response(await store.readAccepted(key), { headers: { 'cache-control': 'private, no-store' } });
      return new Response(null, { status: 405 });
    } catch { return new Response(null, { status: 503 }); }
  };
}
