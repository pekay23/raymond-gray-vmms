import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FastifyRequest } from 'fastify';
import { clientNetworkKey, evidencePathBlocked } from '../src/cloudflare-ingress.js';
import { productionConfig } from '../src/cloudflare-production-config.js';
import type { Config } from '../src/config.js';

const request = (ip: string | undefined, method = 'GET', route = '/api/v1/health') => ({
  ip: '127.0.0.1', headers: { 'x-vmms-verified-client-ip': ip }, method, routeOptions: { url: route },
}) as unknown as FastifyRequest;
const verified = { cloudflareVerifiedIngress: true } as Config;

test('verified ingress accepts only an IP or the exact backchannel exception', () => {
  assert.equal(clientNetworkKey(request('192.0.2.5'), verified), '192.0.2.5');
  assert.equal(clientNetworkKey(request('2001:db8::5'), verified), '2001:db8::5');
  for (const value of [undefined, 'forged', 'auth-backchannel']) {
    assert.throws(() => clientNetworkKey(request(value), verified), /Verified ingress/);
  }
  assert.equal(clientNetworkKey(request('auth-backchannel', 'POST', '/api/v1/auth/oidc/backchannel-logout'), verified), 'auth-backchannel');
  assert.equal(clientNetworkKey(request('forged'), {} as Config), '127.0.0.1');
});

test('production evidence paths remain disabled', () => {
  assert.equal(evidencePathBlocked('/api/v1/sites/example/evidence/intents'), true);
  assert.equal(evidencePathBlocked('/api/v1/sites/example/download'), true);
  assert.equal(evidencePathBlocked('/api/v1/health'), false);
});

test('production configuration requires exact identity, MFA and disabled evidence', () => {
  const env = {
    SESSION_SECRET: 's'.repeat(32), OIDC_CLIENT_SECRET: 'c'.repeat(32),
    OIDC_CLIENT_ID: 'iWhmINEHowvMTCbzcFLfjUPkLgLeDFDr',
    OIDC_ISSUER: 'https://auth.raymond-gray.org/api/auth',
    WEB_ORIGIN: 'https://vmms.raymond-gray.org',
    OIDC_CALLBACK_URL: 'https://vmms.raymond-gray.org/api/v1/auth/oidc/callback',
    OIDC_LOGOUT_CALLBACK_URL: 'https://vmms.raymond-gray.org/api/v1/auth/oidc/logout/callback',
    OIDC_REQUIRE_MFA_ASSURANCE: 'true', STAFF_MESSAGES_ENABLED: 'false',
    EVIDENCE_MODE: 'disabled', CLOUDFLARE_PRODUCTION_ENABLED: 'true',
  };
  assert.equal(productionConfig(env, 'synthetic').cloudflareVerifiedIngress, true);
  for (const change of [{ OIDC_REQUIRE_MFA_ASSURANCE: 'false' }, { EVIDENCE_MODE: 'enabled' },
    { WEB_ORIGIN: 'https://preview.example' }, { OIDC_CLIENT_SECRET: '' }]) {
    assert.throws(() => productionConfig({ ...env, ...change }, 'synthetic'));
  }
});
