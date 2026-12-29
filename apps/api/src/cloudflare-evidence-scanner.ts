import type { MalwareScanner, ScanVerdict } from './evidence.js';

export interface PrivateScannerBinding {
  fetch(request: Request): Promise<Response>;
}

const unavailable = (): ScanVerdict => ({
  kind: 'unavailable', engine: 'ClamAV', version: 'unknown',
  detailCode: 'scanner-binding-unavailable', scannedAt: new Date(),
});

async function readSmallJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Invalid scanner response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 4096) throw new Error('Scanner response exceeds the limit.');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

/** Requires a private service binding to the reviewed scanner service. */
export class BoundClamAvScanner implements MalwareScanner {
  constructor(private readonly binding: PrivateScannerBinding, private readonly timeoutMs = 60_000) {}

  async scan(input: ReadableStream<Uint8Array>): Promise<ScanVerdict> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('Scanner timeout.')); }, this.timeoutMs);
    });
    try {
      const options = { method: 'POST', body: input, signal: controller.signal,
        headers: { 'content-type': 'application/octet-stream' }, duplex: 'half' } as RequestInit;
      const result = await Promise.race([deadline, (async () => readSmallJson(await this.binding.fetch(
        new Request('https://vmms-private-scanner.internal/v1/scan', options),
      )))()]);
      if (!result || typeof result !== 'object') return unavailable();
      const value = result as Record<string, unknown>;
      if (value.engine !== 'ClamAV' || typeof value.version !== 'string' || value.version.length > 160
        || typeof value.scannedAt !== 'string' || !Number.isFinite(Date.parse(value.scannedAt))) return unavailable();
      const scannedAt = new Date(value.scannedAt);
      if ((value.kind === 'clean' || value.kind === 'infected') && typeof value.sha256 === 'string'
        && /^[a-f0-9]{64}$/.test(value.sha256) && /^ClamAV\s/i.test(value.version)
        && value.detailCode === (value.kind === 'clean' ? 'clean' : 'signature-found')) {
        return { kind: value.kind, sha256: value.sha256, engine: 'ClamAV', version: value.version,
          detailCode: value.kind === 'clean' ? 'clean' : 'signature-found', scannedAt };
      }
      return unavailable();
    } catch { return unavailable(); }
    finally { clearTimeout(timer); }
  }
}
