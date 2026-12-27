import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  discovery,
  enableNonRepudiationChecks,
  customFetch as customFetchKey,
  randomPKCECodeVerifier,
  randomState,
  randomNonce,
  type CustomFetch,
} from 'openid-client';
import { z } from 'zod';
import type { Config } from './config.js';

const mfaAssuranceClass = 'urn:raymond-gray:auth:mfa';
const subjectClaims = z.object({ iss: z.string().url(), sub: z.string().min(1).max(255), sid: z.string().min(1).max(255).optional(), iat: z.number().int().positive(), auth_time:z.number().int().positive().optional(), acr: z.string().optional(), amr: z.array(z.string()).optional() });

export type AuthorizationParameters = {
  state: string;
  nonce: string;
  codeVerifier: string;
};

export type LogoutParameters = {
  state: string;
  postLogoutRedirectUri: string;
};

export type VerifiedSubject = { issuer: string; subject: string; sessionId?: string; issuedAt: number; mfaAt?:number };

export interface OidcProvider {
  createAuthorizationUrl(input: AuthorizationParameters): Promise<URL>;
  exchangeAuthorizationCode(input: AuthorizationParameters & { callbackUrl: URL }): Promise<VerifiedSubject>;
  createLogoutUrl(input: LogoutParameters): Promise<URL>;
}

export class OidcClient implements OidcProvider {
  private clientConfiguration: ReturnType<typeof discovery> | undefined;
  private readonly clientSecret: string;

  constructor(private readonly config: Config, private readonly customFetch?: CustomFetch) {
    const secret = config.OIDC_CLIENT_SECRET;
    if (!secret) throw new Error('OIDC client secret is required outside isolated tests.');
    this.clientSecret = secret;
  }

  async createAuthorizationUrl(input: AuthorizationParameters): Promise<URL> {
    const client = await this.configuration();
    const challenge = await calculatePKCECodeChallenge(input.codeVerifier);
    return buildAuthorizationUrl(client, {
      redirect_uri: this.config.OIDC_CALLBACK_URL,
      response_type: 'code',
      scope: 'openid profile email',
      state: input.state,
      nonce: input.nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(this.config.OIDC_REQUIRE_MFA_ASSURANCE ? { acr_values: mfaAssuranceClass, max_age:'300' } : {}),
    });
  }

  async exchangeAuthorizationCode(input: AuthorizationParameters & { callbackUrl: URL }): Promise<VerifiedSubject> {
    const client = await this.configuration();
    const tokens = await authorizationCodeGrant(client, input.callbackUrl, {
      expectedState: input.state,
      expectedNonce: input.nonce,
      pkceCodeVerifier: input.codeVerifier,
    });
    const claims = subjectClaims.parse(tokens.claims());
    if (claims.iss !== this.config.OIDC_ISSUER) throw new Error('The identity issuer did not match the configured issuer.');
    if (this.config.OIDC_REQUIRE_MFA_ASSURANCE && (claims.acr !== mfaAssuranceClass || !claims.amr?.includes('mfa'))) throw new Error('The identity provider did not prove fresh multi-factor authentication.');
    return { issuer: claims.iss, subject: claims.sub, ...(claims.sid ? { sessionId: claims.sid } : {}), issuedAt: claims.iat, ...(claims.acr===mfaAssuranceClass&&claims.amr?.includes('mfa')&&claims.auth_time?{mfaAt:claims.auth_time}:{}) };
  }

  async createLogoutUrl(input: LogoutParameters): Promise<URL> {
    const client = await this.configuration();
    return buildEndSessionUrl(client, {
      client_id: this.config.OIDC_CLIENT_ID,
      post_logout_redirect_uri: input.postLogoutRedirectUri,
      state: input.state,
    });
  }

  private async configuration() {
    if (!this.clientConfiguration) {
      const discoveryRequest = discovery(
        new URL(this.config.OIDC_ISSUER),
        this.config.OIDC_CLIENT_ID,
        undefined,
        ClientSecretBasic(this.clientSecret),
        { execute: new URL(this.config.OIDC_ISSUER).protocol==='http:'?[allowInsecureRequests]:[], ...(this.customFetch ? { [customFetchKey]: this.customFetch } : {}) },
      ).then((client) => {
        enableNonRepudiationChecks(client);
        return client;
      });
      this.clientConfiguration = discoveryRequest;
      try {
        return await discoveryRequest;
      } catch (error) {
        if (this.clientConfiguration === discoveryRequest) this.clientConfiguration = undefined;
        throw error;
      }
    }
    return this.clientConfiguration;
  }
}

export function newAuthorizationParameters(): AuthorizationParameters {
  return {
    state: randomState(),
    nonce: randomNonce(),
    codeVerifier: randomPKCECodeVerifier(),
  };
}
