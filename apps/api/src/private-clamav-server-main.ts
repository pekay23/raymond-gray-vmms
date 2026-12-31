import { ClamAvScanner } from './evidence.js';
import { createPrivateClamAvServer } from './private-clamav-server.js';

// This sidecar listens on loopback only. Its private TLS ingress and caller
// credential must be provisioned and reviewed separately.
function integer(name: string, min: number, max: number): number {
  const value = process.env[name] ?? '';
  if (!/^\d+$/.test(value)) throw new Error('Private scanner configuration is incomplete.');
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max)
    throw new Error('Private scanner configuration is invalid.');
  return number;
}

if (process.env.VMMS_PRIVATE_SCANNER_ENABLED !== 'true')
  throw new Error('Private scanner is not enabled.');

const port = integer('VMMS_PRIVATE_SCANNER_PORT', 1024, 65535);
const clamPort = integer('VMMS_CLAMAV_PORT', 1, 65535);
if (port === clamPort) throw new Error('Private scanner ports must differ.');
const server = createPrivateClamAvServer({
  scanner: new ClamAvScanner('127.0.0.1', clamPort, 60_000),
  callerToken: process.env.VMMS_PRIVATE_SCANNER_TOKEN ?? '',
  maxBytes: integer('VMMS_PRIVATE_SCANNER_MAX_BYTES', 1024, 10 * 1024 * 1024),
  maxConcurrent: integer('VMMS_PRIVATE_SCANNER_CONCURRENCY', 1, 16),
});
server.on('error', () => { console.error('Private scanner listener failed.'); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log('Private scanner loopback listener ready.'));
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close();
    const deadline = setTimeout(() => server.closeAllConnections(), 65_000);
    deadline.unref();
  });
}
