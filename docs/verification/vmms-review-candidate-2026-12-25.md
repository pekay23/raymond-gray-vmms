# VMMS verification-only candidate, 2026-12-25

This branch is deliberately **not a deployment release**. Only non-production synthetic verification may run here. Existing production Worker configurations, OIDC/ingress adapters and evidence/payroll/rates/tax activation are not approved by the candidate.

The local verified source included 170 ordered migrations through 375, 226 API tests, a separate direct private booking migration+HTTP integration, 49 configured web tests, API/web no-emit typechecks and builds, generated workshop/brand asset verification, local Cloudflare web build and a two-Worker private service-binding Workerd loopback proof. The fresh frozen offline dependency install passed. The local manual maxima/CSV browser test also verified explicit proposal payloads and invalid inputs at 375/1440 widths with mocked browser API and actual disposable PostgreSQL import/approval tests.

The remaining deployment blocker is recovering the reviewed deployed production and staging web/API source at the exact observed version identifiers in cloudflare-private-binding-local-proof.md, reviewing application ingress/secret header contract, source/proxy IP normalization, staging Access and central OIDC assurance, canonical hosts, private bindings and real protected staging end-to-end tests. The Vercel-only production API guard was not weakened or spoofed. No evidence or production policy activation is implied. The new local binding module is isolated and loopback-only.

This branch's workflow uses only disposable test-container services and synthetic data. It contains no deployment jobs, production secrets, or staging/production resource actions. Never merge or deploy simply because tests pass.
