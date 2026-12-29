// Web-only release for the reviewed signed-out label removal.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
const sha = process.env.GITHUB_SHA ?? '';
assert.match(sha, /^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME, 'vmms-signedout-ui-' + sha);
const base = 'e49803067fb6e3ec9f58cd2cd6c3b5fc365ffbc5';
const previous = 'a4b50362-02f4-4568-84a1-a5835811d621';
const config = ['--config', 'apps/web/wrangler.production.jsonc', '--env='];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
assert.equal(git('rev-parse', 'HEAD').trim(), sha);
// Documentation changes do not enter the web bundle. All other changes must
// match the reviewed web-only release exactly.
const paths = git('diff', '--name-only', base, sha).trim().split('\n').filter(path => !path.startsWith('docs/')).sort();
assert.deepEqual(paths, [
  '.github/workflows/vmms-signedout-ui-release.yml',
  'apps/web/src/workspace.tsx',
  'scripts/vmms-signedout-ui-release.mjs',
].sort());
const source = git('show', base + ':apps/web/src/workspace.tsx');
const before = '          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800">Vehicle maintenance management</p>\n';
assert.ok(source.includes(before));
const expected = source.replace(before, '').replace('id="signed-out-title" className="mt-3 ', 'id="signed-out-title" className="');
assert.equal(git('show', sha + ':apps/web/src/workspace.tsx'), expected);

function wrangler(args) {
  const result = spawnSync('bunx', ['wrangler', ...args, ...config], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  if (result.status !== 0) throw new Error('Wrangler operation failed');
  return stripVTControlCharacters(result.stdout);
}
function active() {
  const deployments = JSON.parse(wrangler(['deployments', 'list', '--json']));
  const current = deployments.sort((a, b) => b.created_on.localeCompare(a.created_on))[0];
  assert.equal(current.versions.length, 1);
  assert.equal(current.versions[0].percentage, 100);
  return current.versions[0].version_id;
}
function bindings(id) {
  assert.match(id, uuid);
  const list = JSON.parse(wrangler(['versions', 'view', id, '--json'])).resources.bindings;
  const byName = new Map(list.map(binding => [binding.name, binding]));
  assert.equal(byName.get('VMMS_EDGE_TOKEN')?.type, 'secret_text');
  assert.equal(byName.get('VMMS_API')?.service, 'raymond-gray-vmms-api');
  assert.ok(byName.has('ASSETS'));
  return list.map(b => [b.name, b.type, b.service ?? null, b.id ?? null]).sort((a, b) => a[0].localeCompare(b[0]));
}
function activate(id) {
  assert.match(id, uuid);
  wrangler(['versions', 'deploy', id + '@100%', '--yes', '--message', 'VMMS signed-out UI ' + sha]);
  assert.equal(active(), id);
}
async function smoke() {
  const response = await fetch('https://vmms.raymond-gray.org/signed-out', {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  console.log('Signed-out public smoke status:', response.status);
  if (response.status === 403 && response.headers.get('cf-mitigated') === 'challenge' &&
      process.env.GITHUB_ACTIONS === 'true' &&
      process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK === 'yes') {
    await response.body?.cancel();
    console.log('Hosted public smoke challenged. Independent local public verification required.');
    return;
  }
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/i);
  assert.match(await response.text(), /<html/i);
}
let stage = 'preflight';
try {
  assert.equal(active(), previous);
  const originalBindings = bindings(previous);
  stage = 'upload';
  const output = wrangler(['versions', 'upload', '--tag', sha.slice(0, 12), '--message', 'VMMS signed-out UI ' + sha]);
  const version = output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
  assert.ok(version, 'Version ID missing');
  stage = 'binding comparison';
  assert.deepEqual(bindings(version), originalBindings);
  assert.equal(active(), previous);
  stage = 'activation and smoke';
  try {
    stage = 'activation';
    activate(version);
    stage = 'public smoke';
    await smoke();
  } catch (error) {
    if (active() === version) activate(previous);
    throw error;
  }
  console.log('Web-only release verified. Version:', version);
} catch {
  console.error('Web-only release stopped at', stage, 'Inspect deployment metadata before retrying.');
  process.exitCode = 1;
}
