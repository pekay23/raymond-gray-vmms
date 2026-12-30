// Disposable loopback-only scanner for the interactive synthetic workspace.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const exec = promisify(execFile);
const docker = async (...args) => (await exec('docker', args)).stdout.trim();

function version(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let response = '';
    socket.setTimeout(2000, () => socket.destroy(new Error('Scanner readiness timed out.')));
    socket.once('connect', () => socket.write('zVERSION\0'));
    socket.on('data', chunk => {
      response += chunk.toString('utf8');
      if (response.includes('\0')) { socket.destroy(); resolve(response.split('\0')[0]); }
    });
    socket.once('error', reject);
    socket.once('close', () => reject(new Error('Scanner closed before answering.')));
  });
}

export async function startLocalClamAv() {
  const name = 'vmms-local-clamav-' + randomBytes(8).toString('hex');
  let created = false;
  const close = async () => { if (created) { await docker('rm', '-f', '-v', name); created = false; } };
  try {
    await docker('run', '-d', '--rm', '--pull=never', '--platform', 'linux/amd64', '--name', name, '-e', 'CLAMAV_NO_FRESHCLAMD=true',
      '-p', '127.0.0.1::3310', 'clamav/clamav:1.4');
    created = true;
    const port = Number((await docker('port', name, '3310/tcp')).split(':').at(-1));
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      try { if (/^ClamAV\s/i.test(await version(port))) return { port, close }; } catch { /* Scanner may still be starting. */ }
      await delay(2000);
    }
    throw new Error('ClamAV did not become ready.');
  } catch (error) { await close(); throw error; }
}
