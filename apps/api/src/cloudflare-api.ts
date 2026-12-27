import { httpServerHandler } from 'cloudflare:node';
import type { FastifyInstance } from 'fastify';
import { createApp } from './routes.js';
import { createEvidenceServices } from './evidence.js';
import { makePool } from './db.js';
import type { Config } from './config.js';

/** Production Worker environment. Secrets are supplied as Worker secrets, never checked in. */
export interface CloudflareApiEnv {
  HYPERDRIVE: { connectionString: string };
  SESSION_SECRET: string;
  WEB_ORIGIN: string;
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  OIDC_REQUIRE_MFA_ASSURANCE?: string;
  OIDC_CALLBACK_URL: string;
  OIDC_LOGOUT_CALLBACK_URL: string;
  TRUSTED_PROXY_CIDRS?: string;
  VMMS_DEPLOYMENT_STAGE?: string;
  [key: string]: unknown;
}

type Runtime = { app: FastifyInstance; fetch(request: Request): Promise<Response> };
let runtime: Promise<Runtime> | undefined;

function configFromEnv(env: CloudflareApiEnv): Config {
  return {
    DATABASE_URL: env.HYPERDRIVE.connectionString,
    SESSION_SECRET: env.SESSION_SECRET,
    WEB_ORIGIN: env.WEB_ORIGIN,
    OIDC_ISSUER: env.OIDC_ISSUER,
    OIDC_CLIENT_ID: env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: env.OIDC_CLIENT_SECRET,
    OIDC_REQUIRE_MFA_ASSURANCE: env.OIDC_REQUIRE_MFA_ASSURANCE === 'true',
    OIDC_CALLBACK_URL: env.OIDC_CALLBACK_URL,
    OIDC_LOGOUT_CALLBACK_URL: env.OIDC_LOGOUT_CALLBACK_URL,
    TRUSTED_PROXY_CIDRS: (env.TRUSTED_PROXY_CIDRS ?? '').split(',').map(value => value.trim()).filter(Boolean),
    PORT: 8787,
    HOST: '0.0.0.0',
    NODE_ENV: 'production',
    VMMS_DEPLOYMENT_STAGE: 'production',
    STAFF_MESSAGES_ENABLED: false,
  };
}

async function createRuntime(env: CloudflareApiEnv): Promise<Runtime> {
  if (!env.HYPERDRIVE?.connectionString) throw new Error('HYPERDRIVE binding is required.');
  for (const key of ['SESSION_SECRET', 'OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_CALLBACK_URL', 'OIDC_LOGOUT_CALLBACK_URL']) {
    if (typeof env[key] !== 'string' || !String(env[key]).trim()) throw new Error(`${key} is required.`);
  }
  const config = configFromEnv(env);
  const pool = makePool(config.DATABASE_URL);
  const evidence = createEvidenceServices({ ...(env as unknown as NodeJS.ProcessEnv), NODE_ENV: 'production' }, 'api');
  try {
    const app = await createApp(config, pool, undefined, evidence);
    await app.ready();
    const adapter = httpServerHandler(app.server);
    return { app, async fetch(request) { return adapter.fetch!(request, {} as never, {} as never); } };
  } catch (error) {
    await evidence.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
    throw error;
  }
}

export default {
  async fetch(request: Request, env: CloudflareApiEnv): Promise<Response> {
    try {
      runtime ??= createRuntime(env);
      return await (await runtime).fetch(request);
    } catch (error) {
      console.error('API Worker startup failed', error instanceof Error ? error.message : 'unknown error');
      runtime = undefined;
      return Response.json({ error: { code: 'API_STARTUP_FAILED', message: 'The API Worker could not start.' } }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  },
};
