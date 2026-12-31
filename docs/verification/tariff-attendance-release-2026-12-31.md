# Tariff attendance and effective-time release · 31 December 2026

[PR 37](https://github.com/pekay23/raymond-gray-vmms/pull/37) corrected
service tariff effective times to use the service-centre timezone and replaced
UUID-only approval choices with service, currency and effective date.

[PR 38](https://github.com/pekay23/raymond-gray-vmms/pull/38) connected the
approved attendance tariff to the existing billing proposal and independent
approval path. The server checks the latest approved payer scope, payer identity,
matching estimate and currency, and the unique tariff approved and effective
when that response was recorded. The calculation and scope reference are retained
in the immutable command event and shown on proposal and charge details.
Separate accepted evidence and independent Finance approval are still required.
A superseded scope blocks approval. Additional labour and diagnostic charges
continue through their existing separately evidenced proposal paths.

## Proof

- `bun run lint`, `bun run typecheck`, `npm run verify` and
  `npm run verify:release-evidence` passed with disposable PostgreSQL.
- The billing PostgreSQL suite passed 4/4, including replay, unauthorized
  access, self-approval denial, exact amount, stale scope and mismatch.
- [Merged CI](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52874205791)
  passed. Cloudflare web `0392c273-61ac-41d4-9192-d003caf51de5` and API
  `40e17687-da35-487b-b84b-194038906b2c` were activated at 100% from
  `91071e85b6edbc6a0450e8a8520646079b189ad4`. Binding comparison,
  public intake, health, anonymous session, Auth start and direct API denial
  passed. No migration, policy activation or production financial transaction
  was performed.

## Remaining acceptance

This path covers a base attendance fee that exactly matches the approved
estimate. It does not derive additional labour or diagnostic authorization.
Their source and precision rules require the existing independent evidence
review. Real authenticated staff acceptance and site Finance sign-off remain
outstanding. Production evidence upload remains disabled.
