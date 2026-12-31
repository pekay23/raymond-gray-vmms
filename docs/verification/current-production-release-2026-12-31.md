# Production release and acceptance boundary · 31 December 2026

## Released

[PR 40](https://github.com/pekay23/raymond-gray-vmms/pull/40) adds a readable
current payer-approved scope selector to the tariff attendance proposal. The
server still validates scope, payer, tariff, amount and independent approval.
[PR 41](https://github.com/pekay23/raymond-gray-vmms/pull/41) preserves the
redacted OIDC callback diagnostic and observability configuration.

The merged source is `42b9586cc14b4a97261eb43b71393569096c2867`.
[Main verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52882090650)
passed. Local `bun run lint`, `bun run typecheck`, `npm run verify` and
`npm run verify:release-evidence` passed with disposable PostgreSQL. PR 40
included the current/superseded scope and grant checks in the billing test.
The full gate includes synthetic Chromium, restricted PostgreSQL and scanner
checks.

Cloudflare web `10ca7867-706a-4578-a07b-9d3be2daa88f` and API
`dfd462af-4a12-43b3-910d-33d3e5b4dea9` were activated at 100%. The guarded
release compared bindings and checked public intake, health and anonymous
session (200), shared Auth start (302), and direct API denial (403). No
production migration, financial posting, staff grant or evidence activation
was performed.

## Acceptance still open

The [phase reconciliation](production-acceptance-reconciliation-2026-12-29.md)
remains the baseline. The newer G5, payroll, tariff and browser proofs refine
specific checks and do not close entire phases. The tracker contains planned,
in-progress and configuration-required requirements. A passing gate does not
prove all acceptance criteria.

- Confirm a fresh authenticated post-release staff journey with the actual
  account holder. The shared Auth sign-in screen was reached in the browser.
- Site owners must provide controlled procedures, equipment status,
  qualifications and independent inspection assignments for actual work.
- Finance must approve applicable site policies and real staff acceptance of
  invoice, payment, refund and handover paths. No live posting was used as proof.
- HR and operational owners must accept private access, attendance on physical
  devices, and staff lifecycle workflows.
- EV signer trust and recipient policy require external acceptance. Production
  evidence remains disabled pending the [private rollout review](private-evidence-rollout-review-2026-12-31.md).
- Record named staff, site, device, outcome and reviewer for the remaining
  journeys. Obtain management acceptance before closing the pilot.

The previous compatible versions remain available for rollback. No whole-phase
or full production acceptance is asserted by this release.
