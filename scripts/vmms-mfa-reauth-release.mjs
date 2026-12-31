// Cloudflare code-only release. No database mutation or binding provisioning.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

const source = '6cfdf914ae0071c61b3fadbfe178b54ca0278882';
const baseline = '42b9586cc14b4a97261eb43b71393569096c2867';
const previous = {
  api: '7d97e0bb-c654-4a96-8851-d336246db90d',
  web: 'c60ac5b1-c2f4-40a4-a0ad-17d99bb89709',
};
const configs = {
  api: ['--config', 'apps/api/wrangler.production.jsonc'],
  web: ['--config', 'apps/web/wrangler.production.jsonc', '--env='],
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = process.env.GITHUB_SHA ?? '';
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.match(sha, /^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME, 'vmms-mfa-reauth-' + sha);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), sha);
assert.equal(git('merge-base', source, sha), source);
// The reviewed application and schema must exactly match the verified source.
assert.equal(git('diff', '--name-only', source, sha, '--', 'apps'), '');
assert.equal(git('diff', '--name-only', baseline, source, '--', 'apps/api/migrations'), '');

function wrangler(args) {
  const r = spawnSync('bunx', ['wrangler', ...args], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  if (r.status !== 0) throw Error('Wrangler operation failed');
  return stripVTControlCharacters(r.stdout);
}
function active(kind) {
  const list = JSON.parse(wrangler(['deployments', 'list', ...configs[kind], '--json']));
  const latest = list.sort((a,b) => b.created_on.localeCompare(a.created_on))[0];
  assert.equal(latest.versions.length, 1);
  assert.equal(latest.versions[0].percentage, 100);
  return latest.versions[0].version_id;
}
function bindings(kind, id) {
  assert.match(id, uuid);
  const list = JSON.parse(wrangler(['versions', 'view', id, ...configs[kind], '--json'])).resources.bindings;
  const byName = new Map(list.map(b => [b.name, b]));
  assert.equal(byName.get('VMMS_EDGE_TOKEN')?.type, 'secret_text');
  if (kind === 'api') {
    for (const n of ['SESSION_SECRET', 'OIDC_CLIENT_SECRET']) assert.equal(byName.get(n)?.type, 'secret_text');
    assert.equal(byName.get('AUTH_PRODUCTION')?.service, 'raymond-gray-auth');
    assert.equal(byName.get('HYPERDRIVE')?.id, '7786e1e6bd8f49ffa966902cbe610a4d');
  } else {
    assert.equal(byName.get('VMMS_API')?.service, 'raymond-gray-vmms-api');
    assert.ok(byName.has('ASSETS'));
  }
  // Compare binding identities only. Never log binding values.
  return list.map(b => [b.name, b.type, b.service ?? null, b.id ?? null]).sort((a,b) => a[0].localeCompare(b[0]));
}
function activate(kind, id) {
  assert.match(id, uuid);
  wrangler(['versions', 'deploy', id + '@100%', ...configs[kind], '--yes', '--message', 'VMMS MFA reauthentication ' + sha]);
  assert.equal(active(kind), id);
}
let hostedChallenge = false;
async function smoke() {
  async function get(path, status) {
    const r = await fetch('https://vmms.raymond-gray.org' + path, {
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
    });
    console.log('Public smoke', path, r.status);
    if (r.status === 403 && r.headers.get('cf-mitigated') === 'challenge' &&
        process.env.GITHUB_ACTIONS === 'true' && process.env.VMMS_HOSTED_PUBLIC_CHALLENGE_OK === 'yes') {
      await r.body?.cancel();
      hostedChallenge = true;
      const error = Error('Hosted public challenge requires independent verification');
      error.hostedChallenge = true;
      throw error;
    }
    assert.equal(r.status, status, 'Public smoke status');
    return r;
  }
  assert.equal((await (await get('/api/v1/health', 200)).json()).status, 'ready');
  assert.equal((await (await get('/api/v1/session', 200)).json()).authenticated, false);
  const start = await get('/api/v1/auth/oidc/start', 302);
  assert.equal(new URL(start.headers.get('location')).origin, 'https://auth.raymond-gray.org');
  const direct = await fetch('https://api.raymond-gray.org/api/v1/health', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  assert.equal(direct.status, 403);
}

let stage = 'preflight API version', api, web, activated = false;
try {
  assert.equal(active('api'), previous.api);
  stage = 'preflight web version';
  assert.equal(active('web'), previous.web);
  stage = 'preflight bindings';
  const oldBindings = { api: bindings('api', previous.api), web: bindings('web', previous.web) };
  stage = 'preflight public smoke';
  try { await smoke(); } catch (error) {
    if (!error.hostedChallenge) throw error;
    console.log('Hosted challenge recorded; independent public verification required.');
  }
  stage = 'upload';
  for (const kind of ['api','web']) {
    const output = wrangler(['versions', 'upload', ...configs[kind], '--tag', sha.slice(0,12), '--message', 'VMMS MFA reauthentication ' + sha]);
    const id = output.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
    assert.ok(id, 'Version ID missing');
    assert.deepEqual(bindings(kind, id), oldBindings[kind]);
    if (kind === 'api') api = id; else web = id;
  }
  assert.equal(active('api'), previous.api);
  assert.equal(active('web'), previous.web);
  stage = 'API activation';
  activated = true;
  activate('api', api);
  try { await smoke(); } catch (error) {
    if (!error.hostedChallenge) throw error;
    console.log('Hosted challenge recorded; independent public verification required.');
  }
  stage = 'web activation';
  assert.equal(active('api'), api);
  assert.equal(active('web'), previous.web);
  activate('web', web);
  try { await smoke(); } catch (error) {
    if (!error.hostedChallenge) throw error;
    console.log('Hosted challenge recorded; independent public verification required.');
  }
  console.log('Activated code-only release', JSON.stringify({ sha, api, web, independentPublicVerificationRequired: hostedChallenge }));
} catch {
  // Restore only versions uploaded by this run. Never overwrite a concurrent deployment.
  if (activated) try {
    const currentWeb = active('web'), currentApi = active('api');
    if (web && currentWeb === web) activate('web', previous.web);
    else assert.equal(currentWeb, previous.web);
    if (api && currentApi === api) activate('api', previous.api);
    else assert.equal(currentApi, previous.api);
    await smoke();
  } catch {
    console.error('Rollback could not be verified. Inspect active deployment metadata before further action.');
  }
  console.error('Release stopped at', stage);
  process.exitCode = 1;
}
