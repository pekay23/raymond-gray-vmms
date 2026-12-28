import { pathToFileURL } from 'node:url';

const web = 'https://vmms.raymond-gray.org';
const api = 'https://raymond-gray-vmms-api.vercel.app';
const callback = web + '/api/v1/auth/oidc/callback';

export async function checkHealth(origin, fetcher = fetch) {
  const response = await fetcher(origin + '/api/v1/health', {
    redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('HEALTH_RESPONSE');
  }
  const body = await response.json();
  if (body.status !== 'ok' && body.status !== 'ready' && body.status !== 'healthy') {
    throw new Error('HEALTH_BODY');
  }
}

export async function checkSignIn(origin, fetcher = fetch) {
  const response = await fetcher(origin + '/api/v1/auth/oidc/start', {
    redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 302 && response.status !== 303) throw new Error('SIGN_IN_RESPONSE');
  let location;
  try { location = new URL(response.headers.get('location') ?? ''); }
  catch { throw new Error('SIGN_IN_LOCATION'); }
  const params = location.searchParams;
  if (location.origin !== 'https://auth.raymond-gray.org' ||
      params.get('redirect_uri') !== callback ||
      params.get('code_challenge_method') !== 'S256' ||
      params.get('acr_values') !== 'urn:raymond-gray:auth:mfa' ||
      !params.get('code_challenge') || !params.get('state') || !params.get('nonce')) {
    throw new Error('SIGN_IN_PARAMETERS');
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--sign-in')) throw new Error('USAGE');
  const checks = [['web health', () => checkHealth(web)], ['API health', () => checkHealth(api)]];
  if (args.includes('--sign-in')) {
    checks.push(['web sign-in redirect', () => checkSignIn(web)],
      ['API sign-in redirect', () => checkSignIn(api)]);
  }
  for (const [name, check] of checks) {
    try { await check(); console.log(name + ': PASS'); }
    catch (error) {
      const code = /^[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'REQUEST_FAILED';
      console.error(name + ': FAIL (' + code + ')');
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Smoke check failed.'); process.exitCode = 1; });
}
