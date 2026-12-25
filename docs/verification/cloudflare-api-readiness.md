# Cloudflare API and test-link readiness

Read-only assessment on 23 December 2026. No deployment or production data was changed.

Cloudflare metadata shows raymond-gray-vmms-api and raymond-gray-vmms-web Workers in one account. The API has Hyperdrive and receives the web Worker's production service binding. The web Worker has static assets, that service binding, and custom domains vmms.raymond-gray.org and api.raymond-gray.org. The API Worker's workers.dev endpoint is disabled. These are configuration facts, not proof of healthy requests.

The web client calls relative /api/v1 URLs, so it needs the checked-in web Worker proxy. A static Pages upload of dist would omit it. The checked-in API Wrangler file is a local spike with a placeholder Hyperdrive ID, synthetic identity, test configuration and in-memory evidence. It cannot be used as the production API artifact.

## Remaining gates

1. Compare deployed API Worker source and configuration with reviewed source without displaying secrets.
2. Verify the deployed Worker source and a real signed-in workflow. On 23 December, read-only HTTP checks showed vmms.raymond-gray.org returns HTML, both vmms.raymond-gray.org/api/v1/health and api.raymond-gray.org/api/v1/health return 200 JSON, and the API OIDC start route redirects to https://auth.raymond-gray.org. These checks do not verify a signed-in session or this branch.
3. Exercise a real frontend API request, named test-account sign-in, current membership and grants, cookies and CSRF.
4. Exercise permitted and denied site-scoped commands, stale versions, replay and concurrent transactions through Hyperdrive. The local spike proved startup queries only.
5. Verify private evidence, scanning or an explicitly disabled acceptance path. Verify restore, monitoring and staff acceptance.
6. Complete partner, finance, remuneration, and EV assessment flows from the December briefs before calling the full application ready.

## GitHub Actions

The Vercel job is removed. CI installs from bun.lock and deployment requires main, all five CI jobs, VMMS_CLOUDFLARE_DEPLOY_READY=true, Cloudflare token/account settings and JSON health at https://api.raymond-gray.org. Keep the ready variable unset until the above checks pass. Commit bun.lock. The repo has no reviewed production API Worker entrypoint or config, so CI does not deploy the API Worker.

The existing staging Worker URL is protected by Cloudflare Access. It is a possible link for authorised testers after verification, not proof that the current source or all brief requirements are live.
