# Quality Inspector workspace review

## Reference and scope

Reviewed the locally supplied `EV Quality Inspector.pdf` in the EV Afriq documents folder. It describes reviewing repair items, coordinating with advisers and customers, reporting daily quality findings and hazards, and maintaining training and vehicle care. Its historical partner references do not establish current authority. The VMMS operating policy and approved vehicle-specific instructions govern actions.

## Changes

- Removed intake and customer-request shortcuts for Quality Inspector-only accounts. Combined roles retain their applicable navigation.
- Added a focused work-order view for concerns, repair items, evidence and holds, with the existing hold-reporting form.
- Added a daily report with site-local date selection, recorded independent inspection decisions, holds opened that day, links to work orders and page printing. Decisions are paginated. The hold section shows the latest 50 and flags truncation.
- The report requires an active Quality Inspector or Head of Service Centre role at the site. Reading does not require an inspection-signing grant. Reading it records bounded audit metadata. No grants or approvals are inferred from the role.

## Verification

- `bun run typecheck` passed.
- `bun run test` passed against a disposable PostgreSQL 17 cluster. API 273 passed and 1 skipped, web 60 passed. The final report query extension was subsequently checked with the targeted PostgreSQL check and typecheck.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --check=quality-inspection-report` passed for role-based access, denied unrelated roles, site isolation and date validation. The fixture verifies a synthetic stop hold. Populated independent decisions were not tested.
- `node scripts/quality-inspector-browser.mjs` passed with the local runner's loopback origin and temporary synthetic accounts file. Chrome verified sign-in, navigation, report access without a signing grant and widths 320, 390, 768 and 1440. [Browser results](quality-inspector-workspace/browser-results.json) and [screen](quality-inspector-workspace/daily-report.png).
- `node scripts/vmms-p02-database-proof.mjs` passed with an explicitly disposable PG17 container. The proof covered fresh install, concurrent migration, restore and restricted-role checks through migration 382.
- `bun run build`, `codegraph sync`, `codegraph affected` and `git diff --check` were run.

## Remaining review

The report is a projection of saved decisions and holds. It does not provide a new inspection sign-off form or replace the Head's separate inspection and release controls. Approved vehicle-specific policies, accepted evidence, independent actors and current grants still require proper authorization. Coordination with customers stays with the service-adviser workflow.

Migration 382 is included in the local review ledger only. The production ledger remains pinned at 381 and production migration execution rejects the changed manifest until a release review updates it. No production data, identity, deployment or grants were changed. Real staff acceptance and populated report browser review remain pending.
