# Commercial handover readiness · 31 December 2026

PR #31 merged as 05f76ab15b2727aef10df3c05dd7061c7f93eda1.
The workspace now explains current G5 blockers using the same settlement
checks as the command. The command retains its finance and work-order locks,
current grant check and atomic decision. No migration or policy changed.

## Verification

- `npm run verify` passed all 30 local checks with disposable PostgreSQL.
- `npm run verify:release-evidence` matched the candidate.
- Focused PostgreSQL and G5 tests passed 15/15, including pending refund,
  settled handover and a role without handover access.
- PR checks and [merged CI](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52851420613) passed.
- Cloudflare web b6eea211-e1e5-4458-927b-bb254d1a152e and API
  f188d921-a0f0-43c7-9f6c-5e6dc6cfde44 were activated at 100%.
  Bindings matched the previous versions. The branded intake, health and
  anonymous session returned 200, shared Auth start returned 302, and direct
  API access remained denied. Previous compatible versions remain available
  for rollback.

## Remaining acceptance

Authenticated staff journeys and physical GPS/camera checks require actual
staff and devices. Site technical qualifications, independent inspection,
Finance policy and operational sign-off remain subject to named owner
approval. Evidence activation, payroll and external EV trust require their
separate approved configuration and acceptance. No phase is closed by this
local proof or deployment.
