import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHealth, checkSignIn } from './vmms-vercel-public-smoke.mjs';

const origin = 'https://example.invalid';
const authorization = new URL('https://auth.raymond-gray.org/api/auth/oauth2/authorize');
authorization.search = new URLSearchParams({
  redirect_uri: 'https://vmms.raymond-gray.org/api/v1/auth/oidc/callback',
  code_challenge_method: 'S256', code_challenge: 'synthetic',
  state: 'synthetic', nonce: 'synthetic', acr_values: 'urn:raymond-gray:auth:mfa',
}).toString();
const redirect = url => new Response(null, { status: 302, headers: { location: url.toString() } });

test('health requires ready JSON and rejects HTML or failed requests', async () => {
  await checkHealth(origin, async () => Response.json({ status: 'ready' }));
  await assert.rejects(checkHealth(origin, async () => new Response('<html/>')));
  await assert.rejects(checkHealth(origin, async () => Response.json({ status: 'failed' })));
  await assert.rejects(checkHealth(origin, async () => Response.json({}, { status: 503 })));
});

test('sign-in checks issuer, callback, PKCE and MFA without following redirects', async () => {
  await checkSignIn(origin, async (_url, options) => {
    assert.equal(options.redirect, 'manual');
    return redirect(authorization);
  });
  for (const [key, value] of [
    ['redirect_uri', 'https://example.invalid/callback'], ['code_challenge_method', 'plain'],
    ['acr_values', ''], ['state', ''], ['nonce', ''], ['code_challenge', ''],
  ]) {
    const invalid = new URL(authorization);
    invalid.searchParams.set(key, value);
    await assert.rejects(checkSignIn(origin, async () => redirect(invalid)));
  }
  const wrongIssuer = new URL(authorization);
  wrongIssuer.hostname = 'example.invalid';
  await assert.rejects(checkSignIn(origin, async () => redirect(wrongIssuer)));
  await assert.rejects(checkSignIn(origin, async () => new Response(null, { status: 500 })));
});
