import { seedBillingExamples } from './seed-billing-examples.js';
import assert from 'node:assert/strict';
import { seedBrowserExamples } from './seed-browser-examples.js';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createServer, Socket } from 'node:net';
import { z } from 'zod';
import pg from 'pg';
import { createApp } from '../../src/routes.js';
import type { Config } from '../../src/config.js';
import { makePool } from '../../src/db.js';
import { hashPassword } from '../../src/identity.js';
import { createEvidenceServices, processNextEvidenceScanJob, type PrivateEvidenceStore, type EvidenceServices } from '../../src/evidence.js';

const roleSchema = z.object({ rolname: z.string(), rolsuper: z.boolean(), rolbypassrls: z.boolean() });
const count = z.number().int().nonnegative();
const factsSchema = z.object({
  evidence: count, jobs: count, attempts: count, links: count, events: count,
  receipts: count, outbox: count, access: count, version: z.number().int().positive(),
});

function localDatabase(value: string | undefined) {
  assert(value, 'A local test database setting is required.');
  const parsed = new URL(value);
  assert(['postgres:', 'postgresql:'].includes(parsed.protocol), 'PostgreSQL URLs are required.');
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'Only loopback PostgreSQL is permitted.');
  assert(!parsed.search && !parsed.hash, 'Database URL query overrides are not permitted.');
  return parsed;
}

class MemoryPrivateStore implements PrivateEvidenceStore {
  private readonly objects = new Map<string, Buffer>();
  constructor(private readonly maxBytes: number) {}

  async putQuarantine(key: string, body: Readable, sizeBytes: number) {
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of body) {
      const bytes = Buffer.from(chunk);
      received += bytes.length;
      assert(received <= sizeBytes && received <= this.maxBytes, 'Synthetic store byte limit exceeded.');
      chunks.push(bytes);
    }
    assert.equal(received, sizeBytes, 'Synthetic store received an incomplete body.');
    this.objects.set(key, Buffer.concat(chunks));
  }

  private stream(key: string) {
    const stored = this.objects.get(key);
    assert(stored, 'Synthetic private object is missing.');
    const bytes = new Uint8Array(stored);
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  }

  async readQuarantine(key: string) { return this.stream(key); }
  async readAccepted(key: string) { return this.stream(key); }
  async promoteAccepted(sourceKey: string, targetKey: string) {
    const bytes = this.objects.get(sourceKey);
    assert(bytes, 'Synthetic quarantine object is missing.');
    this.objects.set(targetKey, Buffer.from(bytes));
  }
  async delete(key: string) { this.objects.delete(key); }
  clear() { this.objects.clear(); }
}

export async function startEvidenceBrowserRuntime(options: {
  migrationDatabaseUrl: string | undefined;
  runtimeDatabaseUrl: string | undefined;
  webOrigin: string;
  deviceTestOrigin?: string;
  evidenceMode?: 'synthetic' | 'configured';
  localStaffSignOut?: boolean;
  includeQualityInspector?: boolean;
  includePartsInventory?: boolean;
  includeAllRoles?: boolean;
  enableSyntheticStaffMessages?: boolean;
  syntheticAccountPassword?: string;
  syntheticMaxUploadBytes?: number;
  localClamAvPort?: number;
}) {
  assert(process.env.NODE_ENV !== 'production', 'Browser recovery tests cannot run in production.');
  const web = new URL(options.webOrigin);
  assert.equal(web.hostname, '127.0.0.1', 'The browser origin must bind IPv4 loopback.');
  const deviceOrigin = options.deviceTestOrigin ? new URL(options.deviceTestOrigin) : undefined;
  if (deviceOrigin) {
    const octets = deviceOrigin.hostname.split('.').map(Number);
    const privateAddress = octets.length === 4 && octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
      && (octets[0] === 10 || (octets[0] === 172 && octets[1]! >= 16 && octets[1]! <= 31) || (octets[0] === 192 && octets[1] === 168));
    assert(deviceOrigin.protocol === 'https:' && privateAddress && deviceOrigin.port && deviceOrigin.origin === options.deviceTestOrigin,
      'Device tests require an explicit private IPv4 HTTPS origin and port.');
  }
  const ownerUrl = localDatabase(options.migrationDatabaseUrl);
  const runtimeUrl = localDatabase(options.runtimeDatabaseUrl);
  assert.equal(ownerUrl.hostname, runtimeUrl.hostname, 'Test database connections must use the same cluster.');
  assert.equal(ownerUrl.port, runtimeUrl.port, 'Test database connections must use the same port.');
  assert.equal(decodeURIComponent(runtimeUrl.username), 'vmms_runtime', 'Migrations require the existing vmms_runtime role.');
  ownerUrl.pathname = '/postgres';
  const suffix = `${process.pid}_${randomBytes(5).toString('hex')}`;
  const databaseName = `vmms_evidence_browser_${suffix}`;
  const workerName = `vmms_evidence_browser_worker_${suffix}`;
  assert(/^vmms_evidence_browser_\d+_[a-f0-9]{10}$/.test(databaseName));
  const owner = new pg.Pool({ connectionString: ownerUrl.href, max: 12, connectionTimeoutMillis: 5000, statement_timeout: 0, idle_in_transaction_session_timeout: 0 });
  const testOwnerUrl = new URL(ownerUrl); testOwnerUrl.pathname = `/${databaseName}`;
  runtimeUrl.pathname = `/${databaseName}`;
  const workerUrl = new URL(runtimeUrl);
  workerUrl.username = workerName;
  workerUrl.password = randomBytes(24).toString('hex');
  const dbOwner = new pg.Pool({ connectionString: testOwnerUrl.href, max: 12, connectionTimeoutMillis: 5000, statement_timeout: 0, idle_in_transaction_session_timeout: 0 });
  // Browser journeys open several independent sessions and load multiple scoped
  // projections at once. Keep the disposable test API's pool large enough for
  // that concurrency, and report pool pressure when diagnosing a failed run.
  const runtime = new pg.Pool({ connectionString: runtimeUrl.href, max: 12, connectionTimeoutMillis: 15000, statement_timeout: 10000, idle_in_transaction_session_timeout: 10000 });
  const worker = makePool(workerUrl.href);
  const evidenceMode = options.evidenceMode ?? 'synthetic';
  const syntheticMaxUploadBytes = options.syntheticMaxUploadBytes ?? 1024 * 1024;
  assert(Number.isSafeInteger(syntheticMaxUploadBytes) && syntheticMaxUploadBytes >= 1024
    && syntheticMaxUploadBytes <= 25 * 1024 * 1024, 'Invalid synthetic upload limit.');
  const syntheticStore = evidenceMode === 'synthetic' ? new MemoryPrivateStore(syntheticMaxUploadBytes) : undefined;
  let databaseCreated = false;
  let databaseOid: number | null = null;
  let workerCreated = false;
  let closed = false;
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  let apiEvidenceServices: EvidenceServices | undefined;
  let workerEvidenceServices: EvidenceServices | undefined;
  let scanVerdict: 'clean' | 'infected' | 'unavailable' = 'clean';
  if (evidenceMode === 'synthetic') {
    const syntheticServices: EvidenceServices = {
      store: syntheticStore!,
      maxUploadBytes: syntheticMaxUploadBytes,
      allowedMediaTypes: new Set(['application/pdf','image/png','image/jpeg','image/webp']),
      close: async () => {},
      scanner: { async scan(input) {
        const hash = createHash('sha256');
        for await (const chunk of Readable.fromWeb(input)) hash.update(Buffer.from(chunk));
        const sha256 = hash.digest('hex');
        if (scanVerdict === 'unavailable') {
          return { kind: 'unavailable', engine: 'synthetic-browser-test', version: '1', detailCode: 'scanner-unavailable', scannedAt: new Date() };
        }
        return { kind: scanVerdict, sha256, engine: 'synthetic-browser-test', version: '1', detailCode: scanVerdict, scannedAt: new Date() };
      } },
    };
    apiEvidenceServices = syntheticServices;
    if (options.localClamAvPort !== undefined) {
      assert(Number.isInteger(options.localClamAvPort) && options.localClamAvPort > 0 && options.localClamAvPort <= 65535);
      const scannerServices = createEvidenceServices({
        NODE_ENV: 'test', VMMS_EVIDENCE_CLAMAV_HOST: '127.0.0.1',
        VMMS_EVIDENCE_CLAMAV_PORT: String(options.localClamAvPort),
      }, 'worker');
      assert(scannerServices.scanner, 'A local ClamAV scanner is required.');
      workerEvidenceServices = { ...syntheticServices, scanner: scannerServices.scanner,
        close: () => scannerServices.close() };
    } else {
      workerEvidenceServices = syntheticServices;
    }
  }

  async function close() {
    if (closed) return;
    closed = true;
    const failures: string[] = [];
    async function cleanup(label: string, run: () => Promise<unknown>) {
      try { await run(); } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown cleanup error.';
        failures.push(`${label}: ${message}`);
      }
    }
    if (app) await cleanup('api', () => app ? app.close() : runtime.end());
    else await cleanup('api-pool', () => runtime.end());
    if (!app && apiEvidenceServices) await cleanup('api-evidence', () => apiEvidenceServices!.close());
    if (workerEvidenceServices && workerEvidenceServices !== apiEvidenceServices) {
      await cleanup('worker-evidence', () => workerEvidenceServices!.close());
    }
    await cleanup('worker-pool', () => worker.end());
    await cleanup('assertion-pool', () => dbOwner.end());
    if (databaseCreated) {
      await cleanup(`database:${databaseName}`, async () => {
        assert(/^vmms_evidence_browser_\d+_[a-f0-9]{10}$/.test(databaseName));
        const identity = z.object({ oid: z.number().int().positive() }).parse((await owner.query('SELECT oid::int AS oid FROM pg_database WHERE datname=$1', [databaseName])).rows[0]);
        assert.equal(identity.oid, databaseOid, 'Refusing to drop a database whose identity changed.');
        await owner.query(`DROP DATABASE "${databaseName}"`);
        databaseCreated = false;
      });
    }
    if (workerCreated && !databaseCreated) await cleanup(`role:${workerName}`, async () => {
      assert(/^vmms_evidence_browser_worker_\d+_[a-f0-9]{10}$/.test(workerName));
      await owner.query(`DROP ROLE "${workerName}"`);
    });
    await cleanup('provisioning-pool', () => owner.end());
    syntheticStore?.clear();
    assert.deepEqual(failures, [], `Owned resource cleanup failed: ${failures.join(', ')}`);
  }

  try {
    if (evidenceMode === 'configured') {
      apiEvidenceServices = createEvidenceServices(process.env, 'api');
      workerEvidenceServices = createEvidenceServices(process.env, 'worker');
      assert(apiEvidenceServices.store && apiEvidenceServices.scanner, 'Configured browser mode requires API storage and scanner settings.');
      assert(workerEvidenceServices.store && workerEvidenceServices.scanner, 'Configured browser mode requires worker storage and scanner settings.');
    }
    const client = await owner.connect();
    try {
      const connection: unknown = Reflect.get(client, 'connection');
      assert(typeof connection === 'object' && connection !== null, 'Cannot inspect provisioning socket.');
      const socket: unknown = Reflect.get(connection, 'stream');
      assert(socket instanceof Socket, 'Cannot inspect provisioning socket.');
      assert(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress ?? ''), 'Provisioning socket peer is not loopback.');
      z.object({ database: z.literal('postgres') }).parse((await client.query('SELECT current_database() AS database')).rows[0]);
    } finally { client.release(); }
    const roles = z.array(roleSchema).parse((await owner.query("SELECT rolname,rolsuper,rolbypassrls FROM pg_roles WHERE rolname IN ('vmms_runtime','vmms_evidence_worker')")).rows);
    assert.equal(roles.length, 2, 'Provision the local runtime and worker capability roles before running this test.');
    assert(roles.every(role => !role.rolsuper && !role.rolbypassrls), 'Runtime capability roles cannot bypass RLS.');
    await owner.query(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;
    databaseOid = z.object({ oid: z.number().int().positive() }).parse((await owner.query('SELECT oid::int AS oid FROM pg_database WHERE datname=$1', [databaseName])).rows[0]).oid;
    for (const filename of (await readdir(new URL('../../migrations/', import.meta.url))).filter(name => name.endsWith('.sql')).sort()) {
      await dbOwner.query(await readFile(new URL(`../../migrations/${filename}`, import.meta.url), 'utf8'));
    }
    await owner.query(`CREATE ROLE "${workerName}" LOGIN INHERIT PASSWORD '${workerUrl.password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    workerCreated = true;
    await owner.query(`GRANT vmms_evidence_worker TO "${workerName}"`);
    const workerRole = roleSchema.parse((await worker.query('SELECT rolname,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0]);
    assert(!workerRole.rolsuper && !workerRole.rolbypassrls);
    const organisationId = randomUUID(), otherOrganisationId = randomUUID();
    const siteId = randomUUID(), secondSiteId = randomUUID(), otherSiteId = randomUUID();
    const password = options.syntheticAccountPassword ?? randomBytes(24).toString('hex');
    assert(/^[a-f0-9]{48}$/.test(password), 'Synthetic account password must be a 24-byte hex token.');
    const existingRoleCodes=new Set(['head-service-centre','ev-team-lead','supervisor',
      'technician-engineer-trainee','service-advisor',
      ...(options.includeQualityInspector?['quality-inspector']:[]),
      ...(options.includePartsInventory?['parts-inventory']:[])]);
    const catalogue=options.includeAllRoles
      ? z.array(z.object({code:z.string().regex(/^[a-z][a-z0-9-]+$/),label:z.string()}))
        .parse((await dbOwner.query('SELECT code,label FROM staff_role_profiles WHERE active ORDER BY label,code')).rows)
      : [];
    const extraRoles=catalogue.filter(role=>!existingRoleCodes.has(role.code));
    const extraActors:Record<string,{id:string;username:string;password:string}>=Object.fromEntries(
      extraRoles.map(role=>['role:'+role.code,{id:randomUUID(),username:'browser-role-'+role.code,password}]));
    const actors = {
      creator: { id: randomUUID(), username: 'browser-creator', password },
      peer: { id: randomUUID(), username: 'browser-peer', password },
      otherTenant: { id: randomUUID(), username: 'browser-other-tenant', password },
      teamLead: { id: randomUUID(), username: 'browser-team-lead', password },
      supervisor: { id: randomUUID(), username: 'browser-supervisor', password },
      technician: { id: randomUUID(), username: 'browser-technician', password },
      advisor: { id: randomUUID(), username: 'browser-advisor', password },
      ...(options.includeQualityInspector ? {
        qualityInspector: { id: randomUUID(), username: 'browser-quality-inspector', password },
      } : {}),
      ...(options.includePartsInventory ? {
        partsInventory: { id: randomUUID(), username: 'browser-parts-inventory', password },
      } : {}),
      ...extraActors,
    };
    const passwordHash = await hashPassword(password);
    await dbOwner.query('INSERT INTO organisations(id,name) VALUES($1,$2),($3,$4)', [organisationId, 'Synthetic Browser Organisation', otherOrganisationId, 'Synthetic Other Organisation']);
    await dbOwner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4),($5,$2,$6,$7),($8,$9,$10,$11)', [siteId, organisationId, 'BROWSE', 'Synthetic Browser Site', secondSiteId, 'SECOND', 'Synthetic Second Site', otherSiteId, otherOrganisationId, 'OTHER', 'Synthetic Other Site']);
    for (const actor of Object.values(actors)) await dbOwner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)', [actor.id, actor.username, `Synthetic ${actor.username}`, passwordHash]);
    await dbOwner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true),($1,$3,true),($4,$2,true),($5,$6,true),($7,$2,true),($8,$2,true),($9,$2,true),($10,$2,true)', [actors.creator.id, siteId, secondSiteId, actors.peer.id, actors.otherTenant.id, otherSiteId, actors.teamLead.id, actors.supervisor.id, actors.technician.id, actors.advisor.id]);
    if (actors.qualityInspector) {
      await dbOwner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)', [actors.qualityInspector.id, siteId]);
    }
    if (actors.partsInventory) {
      await dbOwner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)', [actors.partsInventory.id, siteId]);
    }
    for(const role of extraRoles) {
      await dbOwner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',
        [extraActors['role:'+role.code]!.id,siteId]);
    }
    const placements = new Map<string, string>();
    for (const [staffUserId, roleCode] of [
      [actors.creator.id, 'head-service-centre'],
      [actors.peer.id, 'ev-team-lead'],
      [actors.teamLead.id, 'ev-team-lead'],
      [actors.supervisor.id, 'supervisor'],
      [actors.technician.id, 'technician-engineer-trainee'],
      [actors.advisor.id, 'service-advisor'],
      ...(actors.qualityInspector ? [[actors.qualityInspector.id, 'quality-inspector'] as const] : []),
      ...(actors.partsInventory ? [[actors.partsInventory.id, 'parts-inventory'] as const] : []),
      ...extraRoles.map(role=>[extraActors['role:'+role.code]!.id,role.code] as const),
    ] as const) {
      const placementId = randomUUID();
      placements.set(staffUserId, placementId);
      await dbOwner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')", [placementId, organisationId, siteId]);
      const reportsToPlacementId = staffUserId === actors.technician.id ? placements.get(actors.supervisor.id)! : null;
      await dbOwner.query('INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,reports_to_placement_id,revision,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,1,$7,$7)', [placementId, organisationId, siteId, staffUserId, roleCode, reportsToPlacementId, actors.creator.id]);
      await dbOwner.query("INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,reports_to_placement_id,state,changed_by) VALUES($1,$2,$3,1,$4,$5,$6,'active',$7)", [organisationId, siteId, placementId, staffUserId, roleCode, reportsToPlacementId, actors.creator.id]);
    }
    if(options.includeAllRoles) {
      // A separate organisation exercises tenant isolation with a usable account.
      const placementId=randomUUID();
      await dbOwner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",
        [placementId,otherOrganisationId,otherSiteId]);
      await dbOwner.query(`INSERT INTO staff_role_placements
        (id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by)
        VALUES($1,$2,$3,$4,'head-service-centre',1,$4,$4)`,
        [placementId,otherOrganisationId,otherSiteId,actors.otherTenant.id]);
      await dbOwner.query(`INSERT INTO staff_role_placement_history
        (organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by)
        VALUES($1,$2,$3,1,$4,'head-service-centre','active',$4)`,
        [otherOrganisationId,otherSiteId,placementId,actors.otherTenant.id]);
    }
    const accountLabels:Record<string,string>={
      [actors.creator.username]:'Creator · Head of Service Centre',
      [actors.peer.username]:'Peer · EV Team Lead',
      [actors.otherTenant.username]:'Other tenant · Head of Service Centre (separate organisation)',
      [actors.teamLead.username]:'EV Team Lead',
      [actors.supervisor.username]:'Supervisor',
      [actors.technician.username]:'Technician / Engineer / Trainee',
      [actors.advisor.username]:'Service Advisor',
      ...(actors.qualityInspector?{[actors.qualityInspector.username]:'Quality Inspector'}:{}),
      ...(actors.partsInventory?{[actors.partsInventory.username]:'Parts & Inventory'}:{}),
    };
    for(const role of extraRoles) accountLabels[extraActors['role:'+role.code]!.username]=role.label;
    const accountRoleCodes:Record<string,string>={
      [actors.creator.username]:'head-service-centre',[actors.peer.username]:'ev-team-lead',
      [actors.teamLead.username]:'ev-team-lead',[actors.supervisor.username]:'supervisor',
      [actors.technician.username]:'technician-engineer-trainee',[actors.advisor.username]:'service-advisor',
      ...(options.includeAllRoles?{[actors.otherTenant.username]:'head-service-centre'}:{}),
      ...(actors.qualityInspector?{[actors.qualityInspector.username]:'quality-inspector'}:{}),
      ...(actors.partsInventory?{[actors.partsInventory.username]:'parts-inventory'}:{}),
    };
    for(const role of extraRoles) accountRoleCodes[extraActors['role:'+role.code]!.username]=role.code;
    if(options.includeAllRoles) {
      const covered=new Set(Object.values(accountRoleCodes));
      assert(catalogue.every(role=>covered.has(role.code)),'Every active role must have a synthetic account.');
      assert.equal(new Set(Object.values(actors).map(actor=>actor.username)).size,Object.keys(actors).length);
    }
    for (const [staffUserId, capability, revision] of [
      [actors.creator.id, 'work-order.operations-review', 1],
      [actors.creator.id, 'work-order.assign-lead', 1],
      [actors.teamLead.id, 'work-order.prepare-work-plan', 1],
      [actors.teamLead.id, 'work-order.handoff-supervisor', 1],
    ] as const) {
      await dbOwner.query(
        'INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()-interval \'1 minute\')',
        [randomUUID(), organisationId, siteId, staffUserId, capability, revision, actors.creator.id, 'Synthetic browser work-plan test grant'],
      );
    }
    await dbOwner.query(
      'INSERT INTO staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,qualification_revision,state,evidence_reference,assessed_by,assessed_at,valid_from,valid_until,powertrain_classes) VALUES($1,$2,$3,$4,\'EV-TEAM-LEAD\',1,\'accepted\',\'synthetic-browser-work-plan-qualification\',$5,now(),now()-interval \'1 minute\',now()+interval \'1 day\',ARRAY[\'EV\'])',
      [randomUUID(), organisationId, siteId, actors.teamLead.id, actors.creator.id],
    );
    await dbOwner.query(
      'INSERT INTO staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,qualification_revision,state,evidence_reference,assessed_by,assessed_at,valid_from,valid_until,powertrain_classes) VALUES($1,$2,$3,$4,\'EV-SUPERVISOR\',1,\'accepted\',\'synthetic-browser-work-plan-qualification\',$5,now(),now()-interval \'1 minute\',now()+interval \'1 day\',ARRAY[\'EV\'])',
      [randomUUID(), organisationId, siteId, actors.supervisor.id, actors.creator.id],
    );
    const config: Config = {
      DATABASE_URL: runtimeUrl.href,
      SESSION_SECRET: randomBytes(32).toString('hex'),
      WEB_ORIGIN: web.origin,
      OIDC_ISSUER: 'http://127.0.0.1:1/unused', OIDC_CLIENT_ID: 'synthetic-browser-test',
      OIDC_REQUIRE_MFA_ASSURANCE: false,
      OIDC_CALLBACK_URL: 'http://127.0.0.1:1/unused', PORT: 4100, HOST: '127.0.0.1', NODE_ENV: 'test',
      OIDC_LOGOUT_CALLBACK_URL: 'http://127.0.0.1:1/api/v1/auth/oidc/logout/callback',
      TRUSTED_PROXY_CIDRS: [],
      STAFF_MESSAGES_ENABLED: options.enableSyntheticStaffMessages === true,
    };
    // The interactive fixture has no shared identity provider. Register the
    // logout route so it can revoke the local session and report that clearly.
    const unavailableProvider = options.localStaffSignOut ? {
      async createAuthorizationUrl(): Promise<URL> { throw new Error('Shared sign-in is unavailable in this fixture.'); },
      async exchangeAuthorizationCode(): Promise<never> { throw new Error('Shared sign-in is unavailable in this fixture.'); },
      async createLogoutUrl(): Promise<URL> { throw new Error('Shared sign-out is unavailable in this fixture.'); },
    } : undefined;
    app = await createApp(config, runtime, unavailableProvider, apiEvidenceServices, undefined, dbOwner);
    const apiOrigin = await app.listen({ host: '127.0.0.1', port: 0 });
    return {
      apiOrigin, databaseName, actors, accountLabels, accountRoleCodes, organisationId, siteId, secondSiteId, otherSiteId,
      async seedG2ForTest() {
        const {seedG2Browser}=await import('./seed-g2-browser.js');
        return seedG2Browser(dbOwner,organisationId,siteId,actors,Boolean(options.includeQualityInspector));
      },
      async seedG5ForTest() {
        assert(options.includeAllRoles, 'G5 browser proof requires the synthetic role catalogue.');
        const {seedG2Browser}=await import('./seed-g2-browser.js');
        const technical=await seedG2Browser(dbOwner,organisationId,siteId,actors);
        const records=await seedBillingExamples(dbOwner,runtime,organisationId,siteId,Object.values(actors));
        // Historical decisions exist only in this disposable browser fixture.
        const grant=async(actorId:string,capability:string)=>{
          const row=await dbOwner.query(`SELECT id FROM staff_authority_grants WHERE organisation_id=$1
            AND site_id=$2 AND staff_user_id=$3 AND capability=$4 ORDER BY grant_revision DESC LIMIT 1`,
            [organisationId,siteId,actorId,capability]);
          assert(row.rows[0], 'Synthetic grant is required.');
          return row.rows[0].id as string;
        };
        const completionGrant=await grant(actors.supervisor.id,'work-order.complete-technical');
        const releaseGrant=await grant(actors.teamLead.id,'work-order.release-technical');
        const inspectionGrant=await grant(actors.creator.id,'work-order.inspect-post-release');
        for(const record of records) {
          const completion=randomUUID(),release=randomUUID();
          const version=Number((await dbOwner.query('SELECT version FROM work_orders WHERE id=$1',[record.order])).rows[0].version);
          await dbOwner.query(`INSERT INTO vehicle_technical_completion_decisions
            (id,organisation_id,site_id,work_order_id,policy_id,work_order_version,signed_by,sign_grant_id,sign_grant_revision,reason,qualification_snapshot)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,'Synthetic historical completion','[]')`,
            [completion,organisationId,siteId,record.order,technical.policy,version,actors.supervisor.id,completionGrant]);
          await dbOwner.query(`INSERT INTO vehicle_technical_release_decisions
            (id,organisation_id,site_id,work_order_id,completion_id,policy_id,work_order_version,released_by,release_grant_id,release_grant_revision,reason,collection_zone_reference)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,'Synthetic historical release','Synthetic collection zone')`,
            [release,organisationId,siteId,record.order,completion,technical.policy,version,actors.teamLead.id,releaseGrant]);
          const evidence=randomUUID();
          await dbOwner.query(`INSERT INTO evidence_records
            (id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id,display_name)
            VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6,'Synthetic inspection')`,
            [evidence,organisationId,siteId,'c'.repeat(64),actors.creator.id,record.order]);
          await dbOwner.query(`INSERT INTO vehicle_post_release_inspections
            (id,organisation_id,site_id,work_order_id,release_id,policy_id,instruction_revision_id,work_order_version,outcome,
             evidence_id,actor_id,grant_id,grant_revision,reason)
            VALUES($1,$2,$3,$4,$5,$6,(SELECT instruction_revision_id FROM vehicle_technical_policy_packages WHERE id=$6),
              $7,'passed',$8,$9,$10,1,'Synthetic historical inspection')`,
            [randomUUID(),organisationId,siteId,record.order,release,technical.policy,version,evidence,actors.creator.id,inspectionGrant]);
          await dbOwner.query("UPDATE work_orders SET service_kind='repair-maintenance',version=version+1 WHERE id=$1",[record.order]);
        }
        return {settled:records[0]!.order,unsettled:records[1]!.order};
      },
      async seedHvPermitForTest() {
        const {seedHvPermit}=await import('./seed-hv-permit.js');
        return seedHvPermit(dbOwner,organisationId,siteId,actors);
      },
      async seedInvoicePreviewForTest() {
        assert(options.includeAllRoles, 'Synthetic role catalogue required.');
        const records=await seedBillingExamples(dbOwner,runtime,organisationId,siteId,Object.values(actors));
        const approver=Object.values(actors).find(actor=>actor.username==='browser-role-finance-approver');
        assert(approver);
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,'invoice.check',1,$4,'Synthetic preview fixture',now()-interval '1 hour')`,
          [randomUUID(),organisationId,siteId,approver.id]);
        return {orderId:records[0]!.order,actor:approver};
      },
      async seedBillingExamplesForTest() {
        await seedBillingExamples(dbOwner,runtime,organisationId,siteId,Object.values(actors));
      },
      async seedHrExamplesForTest() {
        await seedBrowserExamples(dbOwner, runtime, organisationId, siteId, Object.values(actors), otherOrganisationId, otherSiteId, secondSiteId);
      },
      databasePoolStats() {
        return { totalConnections: runtime.totalCount, idleConnections: runtime.idleCount, waitingRequests: runtime.waitingCount };
      },
      setWebOrigin(value: string) {
        const origin = new URL(value);
        assert(origin.hostname === '127.0.0.1' || (deviceOrigin && origin.origin === deviceOrigin.origin),
          'Only loopback or the explicitly configured device-test origin is allowed.');
        config.WEB_ORIGIN = origin.origin;
      },
      async seedPartsInventoryForTest() {
        assert(actors.partsInventory&&actors.qualityInspector,'Synthetic parts and quality accounts are required.');
        const {associateSupplier,receiveParts,moveParts}=await import('../../src/parts-inventory.js');
        const {saveCatalogue}=await import('../../src/parts-catalogue.js');
        const partsScope={organisationId,siteId,actorId:actors.partsInventory.id};
        const inspectionScope={organisationId,siteId,actorId:actors.qualityInspector.id};
        const supplier=await associateSupplier(runtime,partsScope,randomUUID(),{name:'Synthetic Parts Supplier',reason:'Synthetic inventory fixture'});
        const proposalId=randomUUID();
        await saveCatalogue(runtime,partsScope,proposalId,proposalId,{expectedRevision:0,manufacturerPartNumber:'SYN-FILTER-01',
          description:'Synthetic workshop filter',variantClaims:[],sourceReference:'Synthetic parts catalogue',reason:'Synthetic inventory fixture'});
        const receipt=await receiveParts(runtime,partsScope,randomUUID(),{supplierId:supplier.id,proposalId,proposalRevision:1,
          quantity:'10',unit:'piece',serial:null,supplierLot:'SYN-LOT-1',documentReference:'SYN-DELIVERY-001',
          receivedAt:new Date().toISOString(),replacesId:null,reason:'Synthetic delivery fixture'});
        await this.grantPartsReleaseForTest();
        await moveParts(runtime,inspectionScope,randomUUID(),{receiptId:receipt.id,kind:'release',quantity:'6',reservationId:null,
          workOrderId:null,taskId:null,evidenceReference:'Synthetic independent inspection',reason:'Synthetic inspection fixture'});
      },
      async grantPartsReleaseForTest() {
        assert(actors.qualityInspector,'A synthetic quality inspector is required.');
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,'parts.stock.release',1,$5,'Synthetic inspection grant only',now()-interval '1 minute')`,
          [randomUUID(),organisationId,siteId,actors.qualityInspector.id,actors.creator.id]);
      },
      async grantPartsCatalogueForTest(staffUserId: string) {
        assert(Object.values(actors).some(actor => actor.id === staffUserId), 'Only an isolated synthetic actor can receive this grant.');
        for(const capability of ['parts.catalogue-proposal.read','parts.catalogue-proposal.prepare']) {
          await dbOwner.query(`INSERT INTO staff_authority_grants
            (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
            VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic browser verification grant only',now()-interval '1 minute')`,
            [randomUUID(),organisationId,siteId,staffUserId,capability,actors.creator.id]);
        }
      },
      async grantVehicleLearningReviewerForTest(staffUserId: string) {
        assert(Object.values(actors).some(actor => actor.id === staffUserId), 'Only an isolated synthetic browser actor can receive this test grant.');
        const id = randomUUID();
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,'vehicle-learning.review',1,$5,'Synthetic browser verification grant only',now()-interval '1 minute')`,
        [id, organisationId, siteId, staffUserId, actors.creator.id]);
        return id;
      },
      async grantFinanceConfigurationForTest(staffUserId: string, access: 'read' | 'manage') {
        assert(Object.values(actors).some(actor => actor.id === staffUserId), 'Only an isolated synthetic browser actor can receive this test grant.');
        const id = randomUUID();
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic browser verification grant only',now()-interval '1 minute')`,
        [id, organisationId, siteId, staffUserId, `finance.configuration-draft.${access}`, actors.creator.id]);
        return id;
      },
      async grantScopeCapabilityForTest(staffUserId: string, capability: 'work-order.prepare-scope-proposal' | 'work-order.record-payer-scope-response') {
        assert(Object.values(actors).some(actor => actor.id === staffUserId), 'Only an isolated synthetic browser actor can receive this test grant.');
        const id = randomUUID();
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic browser verification grant only',now()-interval '1 minute')`,
        [id, organisationId, siteId, staffUserId, capability, actors.creator.id]);
        return id;
      },
      async grantWorkOrderHoldResolutionForTest(staffUserId: string) {
        assert(Object.values(actors).some(actor => actor.id === staffUserId), 'Only an isolated synthetic browser actor can receive this test grant.');
        const id = randomUUID();
        await dbOwner.query(`INSERT INTO staff_authority_grants
          (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
          VALUES($1,$2,$3,$4,'work-order.hold.resolve',1,$5,'Synthetic browser hold-resolution verification grant only',now()-interval '1 minute')`,
        [id, organisationId, siteId, staffUserId, actors.creator.id]);
        return id;
      },
      async runLocalScanner(signal: AbortSignal) {
        assert(options.localClamAvPort !== undefined, 'A real local scanner is required.');
        const { runEvidenceWorker } = await import('../../src/evidence.js');
        await runEvidenceWorker(worker, workerEvidenceServices!, signal);
      },
      async scanNext(verdict: 'clean' | 'infected' | 'unavailable' = 'clean') {
        if (evidenceMode === 'configured') {
          if (verdict !== 'unavailable') {
            // Clean and infected outcomes are determined by the configured scanner and uploaded bytes.
            return processNextEvidenceScanJob(worker, workerEvidenceServices!);
          }
          const probe = createServer();
          const port = await new Promise<number>((resolve, reject) => {
            probe.once('error', reject);
            probe.listen(0, '127.0.0.1', () => {
              const address = probe.address();
              if (!address || typeof address === 'string') return reject(new Error('Could not reserve a loopback port for the unavailable-scanner case.'));
              probe.close((error) => error ? reject(error) : resolve(address.port));
            });
          });
          const unavailableServices = createEvidenceServices({
            ...process.env,
            VMMS_EVIDENCE_CLAMAV_HOST: '127.0.0.1',
            VMMS_EVIDENCE_CLAMAV_PORT: String(port),
          }, 'worker');
          try {
            assert(unavailableServices.store, 'Unavailable-scanner verification still requires configured object storage.');
            return await processNextEvidenceScanJob(worker, unavailableServices);
          } finally {
            await unavailableServices.close();
          }
        }
        scanVerdict = verdict;
        try { return await processNextEvidenceScanJob(worker, workerEvidenceServices!); }
        finally { scanVerdict = 'clean'; }
      },
      async makeScanRetryAvailable(evidenceId: string) {
        z.uuid().parse(evidenceId);
        const result = await dbOwner.query(
          "UPDATE evidence_scan_jobs SET available_at=clock_timestamp() WHERE evidence_id=$1 AND state='pending' RETURNING id",
          [evidenceId],
        );
        assert.equal(result.rowCount, 1, 'Expected one scheduled retry for the selected synthetic evidence.');
      },
      async inspect(orderId: string, attachmentCommandId: string | null = null) {
        z.uuid().parse(orderId);
        if (attachmentCommandId) z.uuid().parse(attachmentCommandId);
        const facts = await dbOwner.query(`SELECT
          (SELECT count(*)::int FROM evidence_records WHERE target_id=$1 AND purpose_kind='work-order') AS evidence,
          (SELECT count(*)::int FROM evidence_scan_jobs j JOIN evidence_records e ON e.id=j.evidence_id WHERE e.target_id=$1 AND e.purpose_kind='work-order') AS jobs,
          (SELECT count(*)::int FROM evidence_scan_attempts a JOIN evidence_records e ON e.id=a.evidence_id WHERE e.target_id=$1 AND e.purpose_kind='work-order') AS attempts,
          (SELECT count(*)::int FROM work_order_evidence_links WHERE work_order_id=$1) AS links,
          (SELECT count(*)::int FROM domain_events WHERE aggregate_id=$1 AND event_type='work-order.evidence-attached') AS events,
          (SELECT count(*)::int FROM command_receipts WHERE command_id=$2) AS receipts,
          (SELECT count(*)::int FROM outbox o JOIN domain_events e ON e.id=o.event_id WHERE e.aggregate_id=$1 AND e.event_type='work-order.evidence-attached') AS outbox,
          (SELECT count(*)::int FROM evidence_access_events a JOIN evidence_records e ON e.id=a.evidence_id WHERE e.target_id=$1 AND e.purpose_kind='work-order') AS access,
          (SELECT version FROM work_orders WHERE id=$1) AS version`, [orderId, attachmentCommandId]);
        return factsSchema.parse(facts.rows[0]);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
