# Attendance and employment review

The disposable local workspace was seeded through HR commands with three synthetic profiles and five attendance events. Test-only grants expire after eight hours.

Chrome signed in as Head, Finance Billing, Finance Approver, Billing, HR and Compliance Records HR. Each account saw four selector options including the placeholder and loaded attendance without a displayed permission error.

Read access uses `hr.record.read` or `hr.attendance.review`. Employment approval, attendance correction review, leave review and restricted document reading retain separate grants. Role labels alone confer no approval.

Commands run included `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples`, `bun run typecheck`, `bun run build`, `codegraph sync`, `codegraph affected apps/api/src/vehicle-hr.ts apps/web/src/vehicle-admin-workflows.tsx apps/web/src/styles.css` and `git diff --check`. Full test output reported 273 API passed, one skipped, and 61 web passed. No production access was changed.

## Attribution and location increment
The local-only migrations 383 and 384 add authority registry auditing and consented attendance location storage. The production migration ledger remains unchanged. Browser permission is requested only after explicit consent and a click. Simulated Chrome location checks passed on both attendance and personal employment pages. SQL confirmed matching attendance and domain event actor IDs and a saved location. The disposable seed also checked registry insert, update, delete and immutable audit entries in a rolled-back transaction.

The GPS reading is device-provided evidence. Site certification, retention and reviewer access remain pending policy decisions. A database session principal does not identify a human when administrative sessions are shared.

`bun run test` with a fresh disposable PostgreSQL 17 instance passed 275 API and 61 web tests, with one API test skipped. `bun run typecheck` passed.

## Denied permission and personal history
Chrome verified that a denied location request clears consent, enables clocking without location, and shows dated clock-in/out history in the personal employment profile. The browser test simulated denial. Typecheck and build passed.

## Mobile work and independent review
Clock-in requires device location and work context. An independently authorised reviewer can record a reasoned decision for a selected month. The PostgreSQL test covered the grant boundary, review, duplicate rejection and location context. No automatic pay decision is made. Chrome tested the homepage clock link with simulated location. Physical GPS permission and actual device readings remain unverified.

## Test profile coverage
The original fixture seeded three profiles. The identified local and Chrome fixtures now cover all 28 primary-site accounts, with separate profiles for the second site and other tenant. The Head’s live browser page showed the attendance clock after reload. A newly created seeded workspace also completed its profile coverage assertions.
