import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
// All credentials and records below belong only to the disposable fixture.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// Workerd's Node compatibility debug output can be very large. Keep the
// release evidence concise while retaining a bounded diagnostic on failure.
if (!process.argv.includes('--fixture-child')) {
    const fixtureId = randomUUID();
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--fixture-child'],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 180000,
          env: { ...process.env, VMMS_EVIDENCE_PROOF_ID: fixtureId } });
    // Also clean up if the child timed out before its finally block.
    spawnSync('docker', ['rm', '-f', 'vmms-evidence-proof-' + fixtureId], { timeout: 30000 });
    if (result.status !== 0) {
        console.error('Disposable evidence proof failed.', result.error?.message ?? '',
            (result.stderr ?? '').slice(-4000), (result.stdout ?? '').slice(-2000));
        process.exit(1);
    }
    const pass = result.stdout.split('\n').findLast(line => line.startsWith('PASS bundled Workerd'));
    assert.ok(pass, 'The disposable evidence proof did not report success.');
    console.log(pass);
    process.exit(0);
}
const root = process.cwd(), require = createRequire(resolve('apps/api/package.json'));
const pg = require('pg'), { Signer } = require('@fastify/cookie');
// Mirror the baseline runtime grants into the restricted edge fixture before
// applying the later migrations, which contain their own edge-specific grants.
const grantQuery = `
  SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;', a.privilege_type,
    CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, n.nspname, c.relname) AS statement,
    a.is_grantable, a.privilege_type
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN LATERAL aclexplode(c.relacl) a
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')
    AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL
  SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',
    a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type
  FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a
  WHERE n.nspname='public' AND NOT att.attisdropped
    AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL
  SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',
    a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),
    a.is_grantable,a.privilege_type
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a
  WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  UNION ALL
  SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),
    a.is_grantable,a.privilege_type
  FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
  WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime')
  ORDER BY statement`;
const webRequire = createRequire(resolve('apps/web/package.json'));
const { Miniflare: MF, Log, LogLevel } = createRequire(webRequire.resolve('wrangler'))('miniflare');
// Always create a fresh, isolated database. Never accept an external connection string.
assert.match(process.env.VMMS_EVIDENCE_PROOF_ID ?? '', /^[0-9a-f-]{36}$/);
const container = 'vmms-evidence-proof-' + process.env.VMMS_EVIDENCE_PROOF_ID;
function docker(args, allowFailure = false) {
    const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 120000 });
    if (!allowFailure)
        assert.equal(result.status, 0, 'Docker fixture command failed: ' + args[0]);
    return result;
}
let owner, mf, out, created = false;
try {
    docker(['run', '--rm', '-d', '--name', container, '-e', 'POSTGRES_DB=raymond_gray_vmms',
        '-e', 'POSTGRES_USER=fixture_owner', '-e', 'POSTGRES_PASSWORD=synthetic_fixture_only',
        '-p', '127.0.0.1::5432', 'postgres:18-alpine']);
    created = true;
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
        if (docker(['exec', container, 'pg_isready', '-U', 'fixture_owner', '-d', 'raymond_gray_vmms'], true).status === 0) {
            ready = true;
            break;
        }
        await delay(1000);
    }
    assert.ok(ready, 'Disposable PostgreSQL did not start.');
    const port = Number(docker(['port', container, '5432/tcp']).stdout.trim().split(':').at(-1));
    assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
    const target = new URL('postgresql://fixture_owner:synthetic_fixture_only@127.0.0.1:' + port + '/raymond_gray_vmms');
    owner = new pg.Pool({ connectionString: target.href });
    out = await mkdtemp(join(tmpdir(), 'vmms-evidence-full-'));
    const empty = await owner.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'");
    assert.equal(empty.rows[0].n, 0);
    await owner.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
    await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD 'synthetic-edge-fixture-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
    await owner.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
    const dir = resolve('apps/api/migrations'), files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort();
    async function migrate(file) { const c = await owner.connect(); try {
        await c.query('BEGIN');
        await c.query(await readFile(join(dir, file), 'utf8'));
        await c.query('INSERT INTO schema_migrations(name) VALUES($1)', [file]);
        await c.query('COMMIT');
    }
    catch (e) {
        await c.query('ROLLBACK');
        throw Error('Migration failed ' + file, { cause: e });
    }
    finally {
        c.release();
    } }
    for (const f of files.filter(f => Number(f.slice(0, 3)) <= 376))
        await migrate(f);
    const grants = (await owner.query(grantQuery)).rows;
    for (const g of grants) {
        assert.equal(g.is_grantable, false);
        assert.ok(!['TRUNCATE', 'CREATE'].includes(g.privilege_type));
        await owner.query(g.statement);
    }
    for (const f of files.filter(f => Number(f.slice(0, 3)) > 376))
        await migrate(f);
    await owner.query('GRANT SELECT ON schema_migrations TO vmms_cf_runtime');
    await owner.query("CREATE ROLE vmms_cf_evidence_worker LOGIN NOINHERIT PASSWORD 'synthetic-worker-fixture-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await owner.query('GRANT vmms_evidence_worker TO vmms_cf_evidence_worker');
    const org = randomUUID(), site = randomUUID(), actor = randomUUID(), placement = randomUUID();
    await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)', [org, 'Synthetic evidence organisation']);
    await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)', [site, org, 'SYN', 'Synthetic evidence site']);
    await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)', [actor, 'synthetic-evidence', 'Synthetic Evidence Staff', 'unused']);
    await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)', [actor, site]);
    await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')", [placement, org, site]);
    await owner.query("INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by) VALUES($1,$2,$3,$4,'head-service-centre',1,$4,$4)", [placement, org, site, actor]);
    await owner.query("INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by) VALUES($1,$2,$3,1,$4,'head-service-centre','active',$4)", [org, site, placement, actor]);
    const token = randomUUID() + randomUUID(), hash = createHash('sha256').update(token).digest('hex');
    await owner.query('SELECT public.create_staff_session($1,$2,NULL,NULL,NULL,NULL,NULL)', [hash, actor]);
    const secret = 'synthetic-session-secret-'.repeat(4), cookie = 'vmms_session=' + encodeURIComponent(new Signer(secret).sign(token));
    const bundles = {};
    for (const config of ['wrangler.evidence-api-candidate.jsonc', 'wrangler.evidence-storage-candidate.jsonc',
        'wrangler.evidence-candidate.jsonc', 'wrangler.private-scanner-gateway-review.jsonc']) {
        const r = spawnSync('./node_modules/.bin/wrangler', ['deploy', '--dry-run', '--config', config, '--outdir', out], { cwd: resolve('apps/api'), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        const main = JSON.parse(await readFile(resolve('apps/api', config), 'utf8')).main.split('/').at(-1).replace(/\.ts$/, '.js');
        bundles[config] = await readFile(join(out, main), 'utf8');
    }
    const manifest = contents => ({ mainModule: 'worker.js', modulesRoot: root, modules: { 'worker.js': { type: 'esm', contents } } });
    const txt = value => ({ type: 'text', value }), canonical = 'https://vmms.raymond-gray.org';
    const runtimeUrl = new URL(target);
    runtimeUrl.username = 'vmms_cf_runtime';
    runtimeUrl.password = 'synthetic-edge-fixture-only';
    const workerUrl = new URL(target);
    workerUrl.username = 'vmms_cf_evidence_worker';
    workerUrl.password = 'synthetic-worker-fixture-only';
    const workerManifest = { mainModule: 'worker.js', modulesRoot: root, modules: {
            'worker.js': { type: 'esm', contents: `import candidate from './candidate.js';export default {async fetch(r,env){if(new URL(r.url).pathname!=='/__fixture/scan')return new Response(null,{status:404});await candidate.scheduled({},env);return new Response('scanned');}}` },
            'candidate.js': { type: 'esm', contents: bundles['wrangler.evidence-candidate.jsonc'] }
        } };
    const scannerToken = 'synthetic-private-scanner-token-'.repeat(2);
    const scanSource = `export default {async fetch(r,env){
      if(r.headers.get('authorization')!=='Bearer '+env.TOKEN || new URL(r.url).pathname!=='/v1/scan')
        return new Response('{}',{status:401});
      const bytes=await r.arrayBuffer();
      const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
      const infected=new TextDecoder().decode(bytes).includes('synthetic-infected-marker');
      return Response.json({kind:infected?'infected':'clean',engine:'ClamAV',version:'ClamAV synthetic fixture',
        sha256,detailCode:infected?'signature-found':'clean',scannedAt:new Date().toISOString()});
    }}`;
    const env = { HYPERDRIVE: { type: 'hyperdrive', id: '00000000000000000000000000000000', dev: { remote: false, connectionString: runtimeUrl.href } },
        AUTH_PRODUCTION: { type: 'worker', worker: 'auth' }, EVIDENCE_STORAGE: { type: 'worker', worker: 'storage' }, EVIDENCE_SCANNER: { type: 'worker', worker: 'scanner-gateway' },
        VMMS_EDGE_TOKEN: txt('synthetic-edge-token-'.repeat(4)), SESSION_SECRET: txt(secret), OIDC_CLIENT_SECRET: txt('b'.repeat(64)),
        OIDC_CLIENT_ID: txt('iWhmINEHowvMTCbzcFLfjUPkLgLeDFDr'), OIDC_ISSUER: txt('https://auth.raymond-gray.org/api/auth'),
        WEB_ORIGIN: txt(canonical), OIDC_CALLBACK_URL: txt(canonical + '/api/v1/auth/oidc/callback'),
        OIDC_LOGOUT_CALLBACK_URL: txt(canonical + '/api/v1/auth/oidc/logout/callback'), OIDC_REQUIRE_MFA_ASSURANCE: txt('true'),
        STAFF_MESSAGES_ENABLED: txt('false'), EVIDENCE_MODE: txt('disabled'), CLOUDFLARE_PRODUCTION_ENABLED: txt('true'),
        EVIDENCE_CANDIDATE_ENABLED: txt('true'), EVIDENCE_POLICY_REFERENCE: txt('synthetic review only'),
        EVIDENCE_MAX_UPLOAD_BYTES: txt('1048576'), EVIDENCE_ALLOWED_MEDIA_TYPES: txt('application/pdf') };
    mf = new MF({ log: new Log(LogLevel.ERROR), host: '127.0.0.1', port: 0, workers: [
            { config: { name: 'caller', compatibilityDate: '2026-12-23', manifest: manifest(`export default {async fetch(r,env){const u=new URL(r.url);const h=new Headers(r.headers);if(r.method!=='GET')h.set('origin','https://vmms.raymond-gray.org');return env.API.fetch(new Request('https://vmms-production-api.internal'+u.pathname+u.search,{method:r.method,headers:h,...(r.body?{body:r.body,duplex:'half'}:{})}));}}`), env: { API: { type: 'worker', worker: 'api' } } } },
            { config: { name: 'api', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'], manifest: manifest(bundles['wrangler.evidence-api-candidate.jsonc']), env } },
            { config: { name: 'storage', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'], manifest: manifest(bundles['wrangler.evidence-storage-candidate.jsonc']), env: { EVIDENCE_STORAGE_CANDIDATE_ENABLED: txt('true'), EVIDENCE_BUCKET: { type: 'r2', name: 'synthetic-full-evidence' } } } },
            { config: { name: 'auth', compatibilityDate: '2026-12-23', manifest: manifest("export default {fetch(){return new Response('not used',{status:503})}}") } },
            { config: { name: 'scanner', compatibilityDate: '2026-12-23', manifest: manifest(scanSource),
                env: { TOKEN: txt(scannerToken) } } },
            { config: { name: 'scanner-gateway', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
                manifest: manifest(bundles['wrangler.private-scanner-gateway-review.jsonc']), env: {
                    PRIVATE_SCANNER_ENABLED: txt('true'), PRIVATE_SCANNER_TOKEN: txt(scannerToken),
                    PRIVATE_SCANNER_MAX_BYTES: txt('1048576'), PRIVATE_SCANNER_INGRESS: { type: 'worker', worker: 'scanner' },
                } } },
            { config: { name: 'worker', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'], manifest: workerManifest, env: {
                        EVIDENCE_CANDIDATE_ENABLED: txt('true'), HYPERDRIVE: { type: 'hyperdrive', id: '00000000000000000000000000000000', dev: { remote: false, connectionString: workerUrl.href } },
                        EVIDENCE_BUCKET: { type: 'r2', name: 'synthetic-full-evidence' }, EVIDENCE_SCANNER: { type: 'worker', worker: 'scanner-gateway' }
                    } } },
        ] });
    const api = await mf.getWorker('caller');
    const headers = { 'x-vmms-edge-to-api': 'synthetic-edge-token-'.repeat(4), 'x-vmms-verified-client-ip': '192.0.2.10', cookie };
    const call = (path, options = {}) => { const h = { ...headers, ...options.headers }; delete h.origin; return api.fetch('http://fixture.local' + path, { ...options, headers: h }); };
    const session = await call('/api/v1/session');
    assert.equal(session.status, 200, await session.clone().text());
    const sessionBody = await session.json();
    assert.equal(sessionBody.user.id, actor);
    const csrfResponse = await api.fetch('http://fixture.local/api/v1/session', { headers: { ...headers, cookie: '' } });
    const csrfCookie = csrfResponse.headers.getSetCookie().find(x => x.startsWith('vmms_csrf='))?.split(';')[0];
    assert.ok(csrfCookie);
    const csrf = decodeURIComponent(csrfCookie.slice('vmms_csrf='.length));
    const secured = { cookie: cookie + '; ' + csrfCookie, origin: canonical, 'x-csrftoken': csrf, 'idempotency-key': randomUUID(), 'content-type': 'application/json' };
    const bytes = Buffer.from('%PDF-1.4\nSynthetic evidence\n%%EOF\n');
    const intent = await call('/api/v1/sites/' + site + '/evidence/intents', { method: 'POST', headers: secured, body: JSON.stringify({ purpose: 'attachment', displayName: 'synthetic.pdf', declaredMediaType: 'application/pdf', expectedBytes: bytes.length }) });
    const ib = await intent.text();
    assert.equal(intent.status, 200, ib);
    const id = JSON.parse(ib).id;
    const upload = await call('/api/v1/sites/' + site + '/evidence/intents/' + id + '/content', { method: 'PUT', headers: { ...secured, 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) }, body: bytes });
    const ub = await upload.text();
    assert.equal(upload.status, 202, ub);
    const evidence = JSON.parse(ub).evidenceId;
    const pending = await call('/api/v1/sites/' + site + '/evidence/' + evidence + '/download');
    assert.notEqual(pending.status, 200);
    const cross = await call('/api/v1/sites/' + randomUUID() + '/evidence/' + evidence + '/download');
    assert.equal(cross.status, 403);
    const worker = await mf.getWorker('worker');
    const scanned = await worker.fetch('http://fixture.local/__fixture/scan');
    assert.equal(scanned.status, 200, await scanned.text());
    const downloaded = await call('/api/v1/sites/' + site + '/evidence/' + evidence + '/download');
    assert.equal(downloaded.status, 200, await downloaded.clone().text());
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
    const infectedBytes = Buffer.from('%PDF-1.4\nsynthetic-infected-marker\n%%EOF\n');
    const infectedIntent = await call('/api/v1/sites/' + site + '/evidence/intents', { method: 'POST',
        headers: { ...secured, 'idempotency-key': randomUUID() }, body: JSON.stringify({ purpose: 'attachment',
            displayName: 'synthetic-infected.pdf', declaredMediaType: 'application/pdf', expectedBytes: infectedBytes.length }) });
    const infectedIntentBody = await infectedIntent.text();
    assert.equal(infectedIntent.status, 200, infectedIntentBody);
    const infectedId = JSON.parse(infectedIntentBody).id;
    const infectedUpload = await call('/api/v1/sites/' + site + '/evidence/intents/' + infectedId + '/content', { method: 'PUT',
        headers: { ...secured, 'content-type': 'application/octet-stream', 'content-length': String(infectedBytes.length) }, body: infectedBytes });
    const infectedUploadBody = await infectedUpload.text();
    assert.equal(infectedUpload.status, 202, infectedUploadBody);
    const infectedEvidence = JSON.parse(infectedUploadBody).evidenceId;
    const infectedScan = await worker.fetch('http://fixture.local/__fixture/scan');
    assert.equal(infectedScan.status, 200, await infectedScan.text());
    const rejected = await call('/api/v1/sites/' + site + '/evidence/' + infectedEvidence);
    assert.equal((await rejected.json()).state, 'rejected');
    const rejectedDownload = await call('/api/v1/sites/' + site + '/evidence/' + infectedEvidence + '/download');
    assert.notEqual(rejectedDownload.status, 200);
    const status = await call('/api/v1/sites/' + site + '/evidence/' + evidence);
    assert.equal((await status.json()).state, 'accepted');
    const badCsrf = await call('/api/v1/sites/' + site + '/evidence/intents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(badCsrf.status, 403);
    const anon = await call('/api/v1/session', { headers: { cookie: '' } });
    assert.equal((await anon.json()).authenticated, false);
    console.log('PASS bundled Workerd authenticated upload, restricted PostgreSQL scan worker, R2 byte-matched download, infected rejection, CSRF, pending and cross-site denial.');
}
finally {
    try {
        if (mf)
            await mf.dispose();
    }
    finally {
        try {
            if (owner)
                await owner.end();
        }
        finally {
            try { if (out) await rm(out, { recursive: true, force: true }); }
            finally { if (created) docker(['stop', container], true); }
        }
    }
}
