import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Extra workers for the disposable PostgreSQL/Workerd fixture only. */
export async function prepareEvidenceJourney({ owner, env, manifest, databaseUrl }) {
  const apiPath = process.env.VMMS_EVIDENCE_API_FIXTURE_BUNDLE;
  const workerPath = process.env.VMMS_EVIDENCE_WORKER_FIXTURE_BUNDLE;
  assert.equal(Boolean(apiPath), Boolean(workerPath));
  if (!apiPath) return [];
  const password = randomBytes(24).toString('hex');
  await owner.query("CREATE ROLE vmms_cf_evidence_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '" + password + "'");
  await owner.query('GRANT vmms_evidence_worker TO vmms_cf_evidence_worker');
  const api = await readFile(resolve(apiPath), 'utf8');
  const worker = await readFile(resolve(workerPath), 'utf8');
  const web = await readFile(resolve(process.env.VMMS_P01_WEB_FIXTURE_BUNDLE), 'utf8');
  const text = value => ({ type: 'text', value });
  const bindings = {
    EVIDENCE_BUCKET: { type: 'r2', name: 'synthetic-evidence-journey' },
    EVIDENCE_SCANNER: { type: 'worker', worker: 'synthetic-evidence-scanner' },
  };
  const scanner = `export default {async fetch(request) {
    if(request.method!=='POST'||new URL(request.url).pathname!=='/v1/scan') return new Response(null,{status:400});
    const bytes=await request.arrayBuffer();
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    const infected=new TextDecoder().decode(bytes).includes('synthetic-infected-marker');
    return Response.json({kind:infected?'infected':'clean',engine:'ClamAV',version:'ClamAV synthetic fixture',
      sha256,detailCode:infected?'signature-found':'clean',scannedAt:new Date().toISOString()});
  }};`;
  const workerManifest = { mainModule: 'wrapper.js', modulesRoot: process.cwd(), modules: {
    'wrapper.js': { type: 'esm', contents: `import worker from './bundle.js';
      export default {async fetch(request,env,ctx) {
        if(new URL(request.url).pathname!=='/fixture/run') return new Response(null,{status:404});
        await worker.scheduled({},env,ctx); return new Response('ok');
      }};` },
    'bundle.js': { type: 'esm', contents: worker },
  } };
  return [
    { config: { name: 'evidence-api-review', manifest: manifest(api), compatibilityDate: '2026-12-23',
      compatibilityFlags: ['nodejs_compat','enable_nodejs_http_server_modules'],
      env: { ...env, ...bindings, EVIDENCE_CANDIDATE_ENABLED: text('true'), EVIDENCE_ALLOWED_MEDIA_TYPES: text('image/png') } } },
    { config: { name: 'evidence-web-review', manifest: manifest(web), compatibilityDate: '2026-11-10',
      env: { VMMS_DEPLOYMENT_STAGE: text('production'), VMMS_API_ORIGIN: text('https://api.raymond-gray.org'),
        VMMS_EDGE_TOKEN: env.VMMS_EDGE_TOKEN, VMMS_API: { type: 'worker', worker: 'evidence-api-review' },
        ASSETS: { type: 'worker', worker: 'p01-assets' } } } },
    { config: { name: 'evidence-worker-review', manifest: workerManifest, compatibilityDate: '2026-12-23',
      compatibilityFlags: ['nodejs_compat'],
      env: { ...bindings, EVIDENCE_CANDIDATE_ENABLED: text('true'),
        HYPERDRIVE: { type: 'hyperdrive', id: '00000000000000000000000000000001',
          dev: { remote: false, connectionString: databaseUrl('vmms_cf_evidence_worker', password) } } } } },
    { config: { name: 'synthetic-evidence-scanner', manifest: manifest(scanner), compatibilityDate: '2026-12-23' } },
  ];
}

export async function verifyEvidenceJourney({ mf, cookie, peerCookie, site, foreignSite, workOrder }) {
  if (!process.env.VMMS_EVIDENCE_API_FIXTURE_BUNDLE) return;
  const api = await mf.getWorker('evidence-web-review');
  const worker = await mf.getWorker('evidence-worker-review');
  const base = 'https://vmms.raymond-gray.org';
  const ingress = { 'cf-connecting-ip': '192.0.2.10' };
  const session = await api.fetch(base + '/api/v1/session', { headers: { ...ingress, cookie } });
  if (session.status !== 200) {
    const result = await session.clone().json().catch(() => null);
    throw new Error('Synthetic evidence session preflight: ' + session.status + ' ' + (result?.error?.code ?? 'unknown'));
  }
  const csrfCookie = session.headers.getSetCookie().find(x => x.startsWith('vmms_csrf='))?.split(';')[0];
  assert.ok(csrfCookie, 'Synthetic session must provide a CSRF cookie.');
  const headers = { ...ingress, cookie: cookie + '; ' + csrfCookie, origin: 'https://vmms.raymond-gray.org',
    'x-csrftoken': decodeURIComponent(csrfCookie.slice('vmms_csrf='.length)) };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64');
  const path = '/api/v1/sites/' + site + '/evidence';
  async function upload(bytes, name, orderId) {
    const intentPath = orderId ? '/api/v1/sites/' + site + '/work-orders/' + orderId + '/evidence/intents' : path + '/intents';
    const intent = await api.fetch(base + intentPath, { method: 'POST', headers: {
      ...headers, 'content-type': 'application/json', 'idempotency-key': randomUUID(),
    }, body: JSON.stringify({ ...(orderId ? {} : { purpose: 'attachment' }), displayName: name, declaredMediaType: 'image/png', expectedBytes: bytes.length }) });
    assert.equal(intent.status, 200, 'create intent: ' + await intent.clone().text());
    const { id } = await intent.json();
    const content = await api.fetch(base + path + '/intents/' + id + '/content', { method: 'PUT',
      headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) },
      body: bytes });
    assert.equal(content.status, 202, 'upload: ' + await content.clone().text());
    return (await content.json()).evidenceId;
  }
  const clean = await upload(png, 'synthetic.png');
  const download = (siteId, id) => api.fetch(base + '/api/v1/sites/' + siteId + '/evidence/' + id + '/download', { headers });
  assert.equal((await download(site, clean)).status, 404);
  const run = await worker.fetch('https://synthetic-worker.invalid/fixture/run');
  assert.equal(run.status, 200, 'scan worker');
  const accepted = await download(site, clean);
  assert.equal(accepted.status, 200, 'accepted download: ' + await accepted.clone().text());
  assert.deepEqual(Buffer.from(await accepted.arrayBuffer()), png);
  assert.ok([403, 404].includes((await download(foreignSite, clean)).status));
  const infected = await upload(Buffer.concat([png, Buffer.from('synthetic-infected-marker')]), 'rejected.png');
  assert.equal((await worker.fetch('https://synthetic-worker.invalid/fixture/run')).status, 200);
  assert.equal((await download(site, infected)).status, 404);
  const orderPath = '/api/v1/sites/' + site + '/work-orders/' + workOrder;
  const order = await api.fetch(base + orderPath, { headers });
  assert.equal(order.status, 200, 'synthetic work order: ' + await order.clone().text());
  const { version } = await order.json();
  assert.ok(Number.isInteger(version) && version > 0);
  const linked = await upload(png, 'work-order.png', workOrder);
  const attach = (version, key) => api.fetch(base + orderPath + '/evidence', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ expectedVersion: version, evidenceId: linked }),
  });
  const pending = await attach(version, randomUUID());
  assert.equal(pending.status, 409, 'pending attachment: ' + await pending.clone().text());
  assert.equal((await pending.json()).error.code, 'EVIDENCE_NOT_ACCEPTED');
  assert.equal((await worker.fetch('https://synthetic-worker.invalid/fixture/run')).status, 200);
  const peerHeaders = { ...ingress, cookie: peerCookie };
  const peerRecord = () => api.fetch(base + path + '/' + linked, { headers: peerHeaders });
  const peerDownload = () => api.fetch(base + path + '/' + linked + '/download', { headers: peerHeaders });
  assert.equal((await peerRecord()).status, 404, 'unlinked metadata must remain private');
  assert.equal((await peerDownload()).status, 404, 'unlinked download must remain private');
  const key = randomUUID();
  const attached = await attach(version, key);
  assert.equal(attached.status, 200, 'attach: ' + await attached.clone().text());
  const updated = await attached.json();
  assert.equal(updated.version, version + 1);
  const replay = await attach(version, key);
  assert.equal(replay.status, 200, 'idempotent attachment replay');
  assert.equal((await replay.json()).version, updated.version);
  const stale = await attach(version, randomUUID());
  assert.equal(stale.status, 409, 'stale attachment');
  const orderDownload = await download(site, linked);
  assert.equal(orderDownload.status, 200, 'linked download: ' + await orderDownload.clone().text());
  assert.deepEqual(Buffer.from(await orderDownload.arrayBuffer()), png);
  assert.equal((await peerRecord()).status, 200, 'linked metadata for authorized peer');
  const peerFile = await peerDownload();
  assert.equal(peerFile.status, 200, 'linked download for authorized peer');
  assert.deepEqual(Buffer.from(await peerFile.arrayBuffer()), png);
  assert.ok([403, 404].includes((await download(foreignSite, linked)).status));
  console.log('PASS synthetic authenticated Workerd evidence upload, restricted scan, byte-exact download, foreign-site and infected denial.');
  console.log('PASS synthetic work-order evidence pending and peer denial, scan, attachment, replay, stale denial and authorized peer download.');
}
