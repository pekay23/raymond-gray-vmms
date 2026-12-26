import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createNeonIdentityVerifier } from '../src/neon-auth-prototype.js';

test('prototype accepts only signed tokens for the configured issuer and audience', async () => {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA');
  const verify = createNeonIdentityVerifier({ issuer: 'https://issuer.example/auth', audience: 'vmms', jwks: new URL('https://issuer.example/jwks') }, async () => publicKey);
  const sign = (audience: string) => new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuer('https://issuer.example/auth').setAudience(audience).setSubject('synthetic-user').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  assert.deepEqual(await verify(await sign('vmms')), { issuer: 'https://issuer.example/auth', subject: 'synthetic-user' });
  await assert.rejects(verify(await sign('other')));
  await assert.rejects(verify('invalid'));
});
