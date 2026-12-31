import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { privateClamAvHandler } from './private-clamav-handler.js';
import type { MalwareScanner } from './evidence.js';

type PrivateScannerServerOptions = {
  scanner: MalwareScanner;
  callerToken: string;
  maxBytes: number;
  maxConcurrent: number;
};

const hash = (value: string) => createHash('sha256').update(value).digest();

/** Creates an unbound server. A separately reviewed private TLS ingress is required. */
export function createPrivateClamAvServer(options: PrivateScannerServerOptions) {
  if (!/^[A-Za-z0-9_-]{48,128}$/.test(options.callerToken) ||
    !Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1024 || options.maxBytes > 10 * 1024 * 1024 ||
    !Number.isSafeInteger(options.maxConcurrent) || options.maxConcurrent < 1 || options.maxConcurrent > 16)
    throw new Error('Private scanner server configuration is invalid.');

  const expected = hash('Bearer ' + options.callerToken);
  const scan = privateClamAvHandler(options.scanner, options.maxBytes);
  let active = 0;
  const reject = (response: ServerResponse, status: number) => {
    response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json',
      connection: 'close', 'x-content-type-options': 'nosniff' });
    response.end('{}');
  };
  const server = createServer({ maxHeaderSize: 8192 }, async (request, response) => {
    const supplied = request.headers.authorization;
    if (typeof supplied !== 'string' || !timingSafeEqual(hash(supplied), expected)) {
      reject(response, 401); return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/scan' ||
      request.headers['content-type'] !== 'application/octet-stream') {
      reject(response, 400); return;
    }
    const length = request.headers['content-length'];
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) < 1 || Number(length) > options.maxBytes)) {
      reject(response, 413); return;
    }
    if (active >= options.maxConcurrent) { reject(response, 503); return; }
    active++;
    try {
      const input = new Request('https://private-scanner.invalid/v1/scan', {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' },
        body: Readable.toWeb(request) as ReadableStream<Uint8Array>, duplex: 'half',
      } as RequestInit);
      const result = await scan(input);
      const body = await result.text();
      if (!response.destroyed) {
        response.writeHead(result.status, { 'cache-control': 'no-store', 'content-type': 'application/json',
          'x-content-type-options': 'nosniff' });
        response.end(body);
      }
    } catch {
      if (!response.headersSent && !response.destroyed) reject(response, 503);
      else response.destroy();
    } finally { active--; }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 65_000;
  server.keepAliveTimeout = 5_000;
  return server;
}
