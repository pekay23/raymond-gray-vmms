import type { PrivateScannerBinding } from './cloudflare-evidence-scanner.js';

type GatewayEnv = {
  PRIVATE_SCANNER_ENABLED?: string;
  PRIVATE_SCANNER_TOKEN?: string;
  PRIVATE_SCANNER_MAX_BYTES?: string;
  PRIVATE_SCANNER_INGRESS?: PrivateScannerBinding;
};

const unavailable = () => new Response('{}', { status: 503, headers: { 'cache-control': 'no-store' } });

/** Private service-binding gateway. The ingress binding must terminate on the
 * reviewed private TLS connection to the loopback scanner sidecar. */
export default {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    const token = env.PRIVATE_SCANNER_TOKEN ?? '';
    const limit = Number(env.PRIVATE_SCANNER_MAX_BYTES);
    if (env.PRIVATE_SCANNER_ENABLED !== 'true' || !/^[A-Za-z0-9_-]{48,128}$/.test(token) ||
      !/^\d+$/.test(env.PRIVATE_SCANNER_MAX_BYTES ?? '') || !Number.isSafeInteger(limit) ||
      limit < 1024 || limit > 10 * 1024 * 1024 || !env.PRIVATE_SCANNER_INGRESS) return unavailable();
    const url = new URL(request.url);
    if (url.origin !== 'https://vmms-private-scanner.internal' || url.pathname !== '/v1/scan' || url.search ||
      request.method !== 'POST' || request.headers.get('content-type') !== 'application/octet-stream' || !request.body)
      return new Response('{}', { status: 400, headers: { 'cache-control': 'no-store' } });
    let size = 0;
    const body = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > limit) throw new Error('Private scan limit exceeded.');
        controller.enqueue(chunk);
      },
    }));
    try {
      const upstream = await env.PRIVATE_SCANNER_INGRESS.fetch(new Request('https://private-scanner.invalid/v1/scan', {
        method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: 'Bearer ' + token },
        body, duplex: 'half', redirect: 'manual', signal: request.signal,
      } as RequestInit));
      if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.includes('application/json'))
        return unavailable();
      const reader = upstream.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 4096) return unavailable();
          chunks.push(part.value);
        }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const result = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
      return new Response(result, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff' } });
    } catch { return unavailable(); }
  },
};
