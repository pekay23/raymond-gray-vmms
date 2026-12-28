# Cloudflare frontend Worker to real VMMS API proxy check

Date: 2026-12-27
Result: **passed** at phase `streamed-evidence-upload`.
Environment: local Cloudflare workerd frontend Worker, real Fastify API in Node.js, disposable loopback PostgreSQL database, and a synthetic in-memory quarantine store. No customer data, remote database, provider account, production secret, DNS or deployment used.

## Checks

- Cloudflare frontend Worker served API requests from the real Fastify process and returned PostgreSQL-backed session state, CSRF cookies, and no-store headers.
- A real API OIDC-start redirect to the synthetic Google authorization origin and its state-binding cookie passed through the frontend Worker without following the redirect.
- Password sign-in through the Worker established a real PostgreSQL-backed staff session with same-origin CSRF validation.
- The configured static asset binding returned the VMMS single-page application at a deep route.
- Real PostgreSQL-backed intake, same-site read, same-tenant cross-site denial, and cross-tenant denial passed through the fixed-origin proxy.
- Two simultaneous same-version commands through the Worker produced one commit and one stale-version conflict.
- A real Fastify API accepted a 5299704-byte streamed PNG through the Cloudflare Worker; SHA-256 matched, all bytes reached local quarantine, scan state remained pending and unaccepted, and spoofed forwarding/identity headers were removed.
- API response no-store behavior was checked on session, OIDC, site reads, mutations, and evidence routes; no production OIDC exchange or scanner acceptance was attempted.

## Limits

- The test used a synthetic OIDC provider and did not authenticate with Google or another live identity provider.
- The evidence store was in-memory and the scanner was disabled. This proves request streaming and application quarantine state through the Worker, not S3/R2 durability, malware scanning, accepted downloads, backup or restore.
- Both API and Worker were bound to loopback. This does not prove private remote-origin ingress, Cloudflare account configuration, production upload limits, remote Hyperdrive pooling, cost, region, failover or rollback.
- The direct Fastify-in-workerd experiment remains documented separately as incompatible with the current router startup. This result supports hosting the web Worker separately from the Node API; it does not claim the API itself runs on Workers.

## Sanitized Worker output

```text

 ⛅️ wrangler 4.176.0 (update available 4.177.0)
───────────────────────────────────────────────
Your Worker has access to the following bindings:
Binding                               Resource                  Mode
env.ASSETS                            Assets                    local
env.VMMS_API_ORIGIN ("(hidden)")      Environment Variable      local

⎔ Starting local server...
[wrangler:info] Ready on [loopback origin]
[wrangler:info] GET /api/v1/health 200 OK (94ms)
[wrangler:info] GET /api/v1/session 200 OK (7ms)
[wrangler:info] GET /api/v1/auth/oidc/start 302 Found (11ms)
[wrangler:info] POST /api/v1/session 200 OK (48ms)
[wrangler:info] GET /sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/reception 200 OK (7ms) `Sec-Fetch-Mode: navigate` header present - using `not_found_handling` behavior
[wrangler:info] POST /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/intake-drafts 200 OK (59ms)
[wrangler:info] GET /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/work-orders 200 OK (14ms)
[wrangler:info] GET /api/v1/sites/6d3730ea-7216-4578-8ac2-282120ebcfab/work-orders 403 Forbidden (4ms)
[wrangler:info] GET /api/v1/sites/c14dd9a1-7a54-442d-814a-969af0b84c43/work-orders 403 Forbidden (4ms)
[wrangler:info] POST /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/work-orders/84d0d9e3-4f7d-416e-a52a-4a7eb015167f/complaints 200 OK (26ms)
[wrangler:info] POST /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/work-orders/84d0d9e3-4f7d-416e-a52a-4a7eb015167f/complaints 409 Conflict (27ms)
[wrangler:info] POST /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/work-orders/84d0d9e3-4f7d-416e-a52a-4a7eb015167f/evidence/intents 200 OK (12ms)
[wrangler:info] PUT /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/evidence/intents/38aa00fe-fc11-4b99-a4f5-d3a03bdc2da0/content 202 Accepted (26ms)
[wrangler:info] GET /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/evidence/intents/38aa00fe-fc11-4b99-a4f5-d3a03bdc2da0 200 OK (10ms)
[wrangler:info] GET /api/v1/sites/34bd0e25-4bd0-4b75-9722-2a82860b843c/evidence/5997f511-fbc4-4d9b-9380-2ba21bcac5dc 200 OK (10ms)
[wrangler:info] GET /api/v1/__spike/probe 200 OK (3ms)

```
