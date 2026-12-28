import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/errors.js';
import { SignInUnavailable, signInStep } from '../src/oidc-login.js';

test('sign-in failures expose only a stage and bounded database code', async () => {
  const failure = Object.assign(new Error('private connection detail'), { code: '42501' });
  await assert.rejects(signInStep('transaction-create', async () => { throw failure; }), error => {
    assert.ok(error instanceof SignInUnavailable);
    assert.equal(error.stage, 'transaction-create');
    assert.equal(error.sqlState, '42501');
    assert.equal(error.status, 503);
    assert.doesNotMatch(error.message, /private|42501/);
    return true;
  });
  await assert.rejects(signInStep('provider-discovery', async () => {
    throw Object.assign(new Error('private provider detail'), { code: 'private-token-value' });
  }), error => error instanceof SignInUnavailable && error.sqlState === undefined);
});

test('sign-in preserves deliberate access and rate-limit decisions', async () => {
  const denied = new ApiError(429, 'TOO_MANY_ATTEMPTS', 'Wait before trying again.');
  await assert.rejects(signInStep('attempt-limit', async () => { throw denied; }), error => error === denied);
  assert.equal(await signInStep('transaction-expiry', async () => 42), 42);
});
