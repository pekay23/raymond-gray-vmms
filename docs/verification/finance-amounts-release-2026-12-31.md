# Finance amount presentation release · 31 December 2026

PR [35](https://github.com/pekay23/raymond-gray-vmms/pull/35) merged as
`a2fe720a1cb4feae1ded420682ff0f7ebe65c328`. Refund policies and proposals,
management journals and budgets, and service tariffs accept amounts in the
selected currency. Exact minor-unit API values and approval rules are unchanged.
Tariff details display formatted amounts.

## Verification

- `bun run lint`, `bun run typecheck` and `bun run --filter @vmms/web test` passed.
- `npm run verify` passed all 31 checks on disposable PostgreSQL after correcting
  the local test roles to use NOINHERIT and the evidence role to use NOLOGIN.
- `npm run verify:release-evidence` passed.
- [Merged CI](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52864904179)
  passed. PR CI also passed.
- Cloudflare web `f16bd487-2083-451e-b467-e12b831ffacb` and API
  `6c52fbef-0888-4c04-bf5b-0122a275da61` were activated at 100% from the
  clean merged source. Bindings matched the previous versions. Intake, health
  and anonymous session returned 200, shared Auth start returned 302, and
  direct API access remained denied. Previous versions remain available for
  rollback. No production data or financial policy was changed.

## Remaining acceptance

The automated gates do not establish real staff UAT, physical GPS/camera
acceptance, named site technical qualifications and independent inspection
authority, approved Finance policy and operational sign-off, or external EV
trust and evidence activation. Payroll activation remains separately governed.
