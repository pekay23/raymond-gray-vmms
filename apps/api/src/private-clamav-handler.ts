import type { MalwareScanner } from './evidence.js';

const headers = { 'cache-control': 'no-store', 'content-type': 'application/json' };

/**
 * Handler for a separately hosted private scanner service. The host must enforce
 * private transport and caller identity before invoking it. This is never a
 * public HTTP route.
 */
export function privateClamAvHandler(scanner: MalwareScanner, maxBytes = 10 * 1024 * 1024) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== '/v1/scan' || request.method !== 'POST' || !request.body
      || request.headers.get('content-type') !== 'application/octet-stream')
      return new Response('{}', { status: 400, headers });
    let bytes = 0;
    let complete = false;
    const limited = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw new Error('Evidence exceeds the scan limit.');
        controller.enqueue(chunk);
      },
      flush() { complete = true; },
    }));
    try {
      const verdict = await scanner.scan(limited);
      if (!complete || bytes === 0) return new Response('{}', { status: 503, headers });
      return Response.json(verdict, { headers });
    } catch { return new Response('{}', { status: 503, headers }); }
  };
}
