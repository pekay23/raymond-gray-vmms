# Head management access review

The review covers the active Head of Service Centre at the selected site. The Head can open the operations overview, site activity, people and roles, daily inspection report, staff messaging where enabled, and site finance totals. The overview now links directly to these areas and employment and attendance.

Local migration 387 adds read-only access to site employment profiles and original clock events for the active Head. It does not grant HR approvals, document access or GPS evidence access. If the Head also holds a current HR read or attendance-review grant, the existing corrected-time and review path applies. Finance and other staff can continue to review records under their specific grants.

The sidebar defers optional access checks until the additional sections are opened. The overview hides work-order and people-management links when the viewer lacks the corresponding navigation access.

## Evidence

- `node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed against disposable PostgreSQL. Checks included Head attendance and profile reads, denial of location review and restricted documents, and existing finance access tests.
- `bun run typecheck` and `node --import tsx --test apps/api/test/migration-plan.test.ts apps/web/src/workspace-navigation.test.ts` passed.
- Chrome at 464px confirmed six management shortcuts, a successful staff attendance selection, finance overview access, and zero denied navigation requests on Today.
- `git diff --check`, `codegraph sync`, and `codegraph affected apps/api/src/vehicle-hr.ts apps/web/src/pages/head-overview.tsx apps/web/src/workspace.tsx` completed.

The local workspace uses synthetic records. Production migration approval, operational UAT and any additional HR or financial authority remain separate. Original times may differ from an approved correction for a Head without an HR review grant.
