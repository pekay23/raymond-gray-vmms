import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { candidateDigest, evidenceLogDigest, fingerprintCandidate, sanitizeEvidenceLog } from './release-evidence-fingerprint.mjs';
import { verificationCommands as commands } from './release-checks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'docs/verification/checks');
await mkdir(output, { recursive: true });

// A fresh checkout lacks ignored generated brand derivatives. Materialise them
// before taking the candidate snapshot. The recorded generation check below
// still verifies that a second generation is stable.
await new Promise((done, reject) => {
  const windows = process.platform === 'win32';
  const child = windows
    ? spawn('npm run assets:generate --workspace @vmms/web', { cwd: root, shell: true, stdio: 'inherit', windowsHide: true })
    : spawn('npm', ['run', 'assets:generate', '--workspace', '@vmms/web'], { cwd: root, stdio: 'inherit' });
  child.on('error', reject);
  child.on('close', code => code === 0 ? done() : reject(new Error('Asset preparation failed.')));
});

const before = await fingerprintCandidate(root);

const results = [];
for (const [name, args] of commands) {
  const startedAt = new Date().toISOString();
  const npmCommand = ['npm', ...args].join(' ');
  const result = await new Promise((done, reject) => {
    // The command list above is a fixed set of repository scripts. Passing a
    // command string to the Windows shell avoids Node's deprecated
    // shell-with-argument-array mode while still supporting npm.cmd.
    const windows = process.platform === 'win32';
    const child = windows
      ? spawn(npmCommand, { cwd: root, shell: true, windowsHide: true })
      : spawn('npm', args, { cwd: root, windowsHide: true });
    let output = '';
    child.stdout.on('data', (data) => { output += data; process.stdout.write(data); });
    child.stderr.on('data', (data) => { output += data; process.stderr.write(data); });
    child.on('error', reject);
    child.on('close', (exitCode) => done({ name, command: npmCommand.split(' '), startedAt, finishedAt: new Date().toISOString(), exitCode, output }));
  });
  const cleanLog = sanitizeEvidenceLog(result.output, root, homedir());
  await writeFile(resolve(output, `${name}.log`), cleanLog);
  const { output: _log, ...metadata } = result;
  results.push({ ...metadata, evidence: `docs/verification/checks/${name}.log`, logSha256: evidenceLogDigest(cleanLog) });
}
const after = await fingerprintCandidate(root);
const beforeByPath = new Map(before);
const afterByPath = new Map(after);
const changedSourcePaths = [...new Set([...beforeByPath.keys(), ...afterByPath.keys()])]
  .filter((path) => beforeByPath.get(path) !== afterByPath.get(path))
  .sort();
const changedDuringChecks = changedSourcePaths.length > 0;
const resultsPath = resolve(output, 'results.json');
const resultsJson = JSON.stringify({ recordedAt: new Date().toISOString(), platform: process.platform, node: process.version, scope: 'Local development build and real PostgreSQL API integration; no production, provider backup/restore, device or staff UAT claim.', changedDuringChecks, changedSourcePaths, candidateFingerprint: candidateDigest(after), sourceHashes: after, results }, null, 2) + '\n';
for (let attempt = 0; ; attempt += 1) {
  try {
    await writeFile(resultsPath, resultsJson);
    break;
  } catch (error) {
    const transient = error && ['UNKNOWN', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code);
    if (!transient || attempt >= 4) throw error;
    await delay(100 * (attempt + 1));
  }
}
if (changedDuringChecks) process.stderr.write('Application source changed during verification: ' + changedSourcePaths.join(', ') + '\n');
process.exitCode = results.some((result) => result.exitCode !== 0) || changedDuringChecks ? 1 : 0;
