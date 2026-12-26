// The container wrapper is compiled by Wrangler, not the Node API build.
// @ts-nocheck
import { DurableObject } from 'cloudflare:workers';

interface Env {
  VMMS_API: DurableObjectNamespace<VmmsApiContainer>;
  HYPERDRIVE: { connectionString: string };
  SESSION_SECRET: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  WEB_ORIGIN: string;
  OIDC_ISSUER: string;
  OIDC_CALLBACK_URL: string;
  OIDC_LOGOUT_CALLBACK_URL: string;
  OIDC_REQUIRE_MFA_ASSURANCE: string;
  VMMS_DEPLOYMENT_STAGE: string;
}

export class VmmsApiContainer extends DurableObject<Env> {
  private starting?: Promise<void>;

  async fetch(request: Request): Promise<Response> {
    this.starting ??= this.startAndWait().finally(() => { this.starting = undefined; });
    await this.starting;
    const url = new URL(request.url);
    url.protocol = 'http:';
    url.hostname = 'container';
    const forwarded = new Request(url, request);
    forwarded.headers.delete('host');
    return this.ctx.container!.getTcpPort(4100).fetch(forwarded);
  }

  private async startAndWait(): Promise<void> {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: 'lite',
        enableInternet: true,
        env: {
          DATABASE_URL: this.env.HYPERDRIVE.connectionString,
          SESSION_SECRET: this.env.SESSION_SECRET,
          OIDC_CLIENT_ID: this.env.OIDC_CLIENT_ID,
          OIDC_CLIENT_SECRET: this.env.OIDC_CLIENT_SECRET,
          WEB_ORIGIN: this.env.WEB_ORIGIN,
          OIDC_ISSUER: this.env.OIDC_ISSUER,
          OIDC_CALLBACK_URL: this.env.OIDC_CALLBACK_URL,
          OIDC_LOGOUT_CALLBACK_URL: this.env.OIDC_LOGOUT_CALLBACK_URL,
          OIDC_REQUIRE_MFA_ASSURANCE: this.env.OIDC_REQUIRE_MFA_ASSURANCE,
          VMMS_DEPLOYMENT_STAGE: this.env.VMMS_DEPLOYMENT_STAGE,
          NODE_ENV: 'production',
          PORT: '4100',
          HOST: '0.0.0.0',
        },
      });
    }
    const port = container.getTcpPort(4100);
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await port.fetch('http://container/api/v1/health', { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        if (response.ok || response.status === 403) return;
      } catch { /* container is still starting */ }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error('VMMS API container did not become ready.');
  }
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return ctx.exports.VmmsApiContainer.getByName('production').fetch(request);
  },
};
