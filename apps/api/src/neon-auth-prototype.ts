import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/** Isolated prototype. Callers must resolve the verified subject to an existing
 * VMMS identity and enforce site membership and action grants separately. */
export function createNeonIdentityVerifier(config: { issuer: string; audience: string; jwks: URL }, keys?: JWTVerifyGetKey) {
  if (!config.issuer || !config.audience || config.jwks.protocol !== 'https:') throw new Error('Explicit HTTPS identity configuration required');
  const resolver = keys ?? createRemoteJWKSet(config.jwks);
  return async (token: string) => {
    const { payload } = await jwtVerify(token, resolver, {
      issuer: config.issuer, audience: config.audience, algorithms: ['EdDSA'], requiredClaims: ['sub', 'exp', 'iat'],
    });
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Missing identity subject');
    return { issuer: config.issuer, subject: payload.sub };
  };
}
