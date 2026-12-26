# Cloudflare private binding local proof (not deployed)

Production metadata reviewed by the coordinator, names only:
- raymond-gray-vmms-web: ASSETS, VMMS_API -> raymond-gray-vmms-api, CLOUDFLARE_PRODUCTION_ENABLED, VMMS_EDGE_TOKEN (secret name only).
- raymond-gray-vmms-api: Hyperdrive, AUTH_PRODUCTION service, central OIDC configuration and VMMS_EDGE_TOKEN; nodejs_compat + enable_nodejs_http_server_modules.
- raymond-gray-vmms-staging: ASSETS, VMMS_STAGE_API -> raymond-gray-vmms-api-staging, STAGE_ACCESS_AUD and STAGE_TOKEN names.
- raymond-gray-vmms-api-staging: Hyperdrive, OIDC_AUTH_STAGE_GATE_TOKEN/CLIENT_SECRET/EXPECTED_SUBJECT/SESSION_SECRET names.

Coordinator-observed deployed versions for source recovery (not reviewed source provenance):
- API production: e9f7efa1-ab69-4572-bb84-4ff80a5756d5
- Web production: e21e427a-1125-43eb-9e01-074cd274c01a
- API staging: 0c50f831-4dd1-47eb-952e-182fafa9781b
- Web staging: 29a2bb85-3754-4114-83f5-fa10b4baa3a5

The local Git worktree and all known local/remote-tracking refs contain only the synthetic API spike. No reviewed prior production API manifest or source copy was found in the inspected VMMS project/worktree or named local audit directories. The version IDs above identify the actual artifacts the owner/deployment agent must recover; they are not approval to deploy or infer security behavior.

This local-only module is not the live worker entrypoint and must not be deployed to a real service. Its Wrangler file uses unmistakably local names; only loopback HTTP with the test-only flag accepts requests. It proves private service binding behavior, original URL/method/body, browser auth/CSRF/cookies, route-specific Vehicle Services and legacy Platform signed headers, redacted proxy headers, no Vercel bypass, no public fetch fallback, no-store responses. All test data are synthetic. It deliberately does not infer the edge token header or upstream trust and does not change the active production/staging configurations.

Required recovery before aligning checked-in production configuration: recover the reviewed exact deployed web and API entry source plus version-tag/commit provenance, host and service-auth/edge-token contract and IP header trust/normalization, protected staging Access gate and subject verification, and OIDC/Hyperdrive lifecycle wiring. Review the source/config without printing secret values. Compare staging and production resource bindings with approved metadata above. Preserve strict central issuer, callbacks, MFA, tenant scope and rate-limiting; preserve disabled evidence, staff messages, payroll/tax live activation gates. Replace the obsolete Vercel runtime guard only with a reviewed Cloudflare-specific boundary and corresponding synthetic and protected staging tests. Never copy production secret values into source or tests. No live changes, credential recovery, grants or provisioning are implied.
