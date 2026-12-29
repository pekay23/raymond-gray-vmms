import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeOidcLogin } from '../src/oidc-login.js';
import { OidcExchangeFailure } from '../src/oidc-client.js';

test('callback diagnostics contain only fixed categories', async t => {
  const messages: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => { messages.push(args); });
  const state = 'a'.repeat(43);
  const cookieName = 'vmms_oidc_' + state.slice(0,16);
  const input = {
    request: { query: { state, code: 'synthetic-sensitive-code' }, cookies: {}, unsignCookie: () => ({ valid: true, value: 'synthetic-binding' }) },
    pool: { query: async () => ({ rows: [{ nonce: 'synthetic-nonce', codeVerifier: 'synthetic-verifier', loginIntent: 'staff', ownerInvitationTokenHash: null }] }) },
    reply: {},
    config: { OIDC_CALLBACK_URL: 'https://example.test/callback' },
    provider: { exchangeAuthorizationCode: async () => { throw new OidcExchangeFailure('grant-invalid-client', 'synthetic-sensitive-provider-message'); } },
  };
  const invoke = () => completeOidcLogin(input as unknown as Parameters<typeof completeOidcLogin>[0]);
  await assert.rejects(invoke());
  assert.deepEqual(messages.pop(), ['VMMS OIDC callback rejected', 'binding-missing']);
  input.request.cookies = { [cookieName]: 'synthetic-cookie' } as typeof input.request.cookies;
  await assert.rejects(invoke());
  assert.deepEqual(messages.pop(), ['VMMS OIDC callback rejected', 'exchange', 'grant-invalid-client']);
  input.request.query = { state: 'invalid', code: 'synthetic-sensitive-code' };
  await assert.rejects(invoke());
  assert.deepEqual(messages.pop(), ['VMMS OIDC callback rejected', 'state']);
  assert.equal(messages.length, 0);
});
