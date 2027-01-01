# Requirements and hosted release review

## Scope and conclusion

The workshop product and the catchment addendum have separate acceptance
boundaries. The original master specification and implementation plan remain
active. The requirements inventory contains 261 records, including planned,
in-progress and configuration-required work. The complete product cannot be
marked operationally accepted from a build or a public page check.

This review compares `origin/main` at `e79240c369054a23d562e5861691ba72bd95826a`
with the isolated `codex/staff-ui-stage-bridge` candidate. The candidate is
not deployed to production. Its synthetic staging UI proof was retired after
the independent Auth administrator grant was not available in time.

## Traceability

| Goal | Candidate implementation | Actual hosted evidence | Release disposition |
| --- | --- | --- | --- |
| Single-site workshop, intake, assignment, G1–G5 and independent inspection | Existing main workflows and server controls. See [phase index](phase-acceptance-index.json) and [production reconciliation](production-acceptance-reconciliation-2026-12-29.md). | Prior production release 52473916282 recorded public health and sign-in handoff. Synthetic workflow tests are separate from signed-in production acceptance. | Operational procedures, qualifications, grants, evidence scanning, finance policy and physical-device acceptance remain gated. |
| Versioned catchment, hours and eligibility | `service-catchment-policy.ts`, policy proposals and independent decisions, map schematic and editors. | No approved operational boundary or hosted eligibility proof. | Management must approve reference, geometry, method, boundary treatment, hours and escalation. Keep disabled until approved. |
| Local entitlement and verified inbound recovery | Separate account, membership, location review and exception logic. Candidate tests cover excluded home service and prohibited outward/outside journeys. | Private synthetic bootstrap applied 403/404 to the isolated database. This does not establish a hosted customer journey. | Require verified account/vehicle linkage and scoped identity. No geographic or membership defaults. |
| Road pricing and immutable approvals | Versioned GHS tariffs, approved road legs/manual estimates, payer and entitlement snapshots, revised quotes and actuals reconciliation. Staff forms now use labelled fields for route legs and administration. | Local PostgreSQL, Workerd and cross-app proofs recorded in [catchment verification](service-catchment-recovery-local.md). No approved hosted tariffs or live invoice. | Finance must approve tariff, tax, rounding, premium, payer and entitlement rules. Verify hosted revision, lost response and supplementary consent before activation. |
| Dispatch, technical safety and settlement | Separate safety review, equipment/qualification checks, holds, dispatch, progress and approved actuals. Existing billing handoff retained. | Local synthetic negative safety and restricted database tests. No hosted staffed dispatch or technical sign-off. | Current technical grants, equipment and availability evidence and finance approvals required. Preserve independent gates. |
| Customer and insurer interfaces | Direct signed v2, account-scoped read/referral/consent, private invoice, replay and revocation. [Contract](../integrations/service-catchment-recovery.md). | Vehicle Services and VMMS synthetic cross-app tests, including Workerd. No complete hosted signed-in customer/insurer acceptance. | Confirm exact protected identity links, key custody, privacy, hosted replay and separate invoice grant. Direct submissions remain off. |
| Map and location interaction | Staff and Vehicle Services support address lookup, pin correction and manual review. The VMMS preview is a coordinate schematic. | No hosted provider privacy or map accuracy acceptance. | Confirm an approved map/geocoding and routing provider, or accept documented manual review. A street basemap and live road routing remain unverified. |
| Regional partners | Partner data model and disabled marketplace dispatch. | No live partner dispatch verified. | Require vetted partners, insurance, capabilities and operating approval before any future activation. |
| Staff onboarding and Head appointment | Operator activation, explicit site membership, separate Head placement, issuer/subject binding, fresh MFA, audit and revocation. [Staff map](../architecture/staff-access-matrix.md). | Earlier Auth scoped revoke proof 53000172771 passed. Hosted UI run 53133534926 failed before the browser proof at the temporary admin grant. | Full hosted invitation/claim/activation and denied-before-approval proof remains open. Never link by email alone or grant roles automatically. |
| Head/System Administrator switch | Staging-only designated user and site, independent administrator, revision and MFA checks, session invalidation and audit. No signed technical or financial grant follows a role. | Local disposable PostgreSQL and synthetic browser checks passed. Hosted UI switch/downgrade and concurrent independent session not proven in run 53133534926. | Retain production switch disabled. Verify both directions, self-denial, stale sessions and unaffected independent session in an approved isolated pilot. |
| Platform and shared Auth | Platform target is redirect-only; Auth owns identity and scoped revocation. | Existing Platform review worktree retains legacy write routes. Auth restored staging baseline after 53134329280. | Confirm caller inventory and historical retention before any separately reviewed Platform retirement. No new Platform submissions. |

## Evidence and cleanup

- Full candidate verification [53131688569](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53131688569) passed at `435ca4255947366640f94cc7369a581d17bbee13`.
- Disabled bootstrap [53132711511](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53132711511) and bounded enable [53133542652](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53133542652) succeeded.
- [Hosted Auth proof](https://github.com/pekay23/raymond-gray-auth/actions/runs/53133534926) failed while waiting for the independent administrator grant. A seeded fixture is insufficient evidence for sign-in, claim, switch or downgrade.
- [Disable](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53134038043), Auth [retirement](https://github.com/pekay23/raymond-gray-auth/actions/runs/53134329280) and VMMS [retirement](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53134525441) succeeded. Read-only checks confirmed the temporary UI Worker, Hyperdrive, database role, queue guard and protected owner secret absent. Synthetic users are disabled, identity links and sessions removed, and placements ended. The isolated database retains the 404 ledger and audit.
- The public browser review at [53135945830](https://github.com/pekay23/raymond-gray-vmms/actions/runs/53135945830) received HTTP 403 for all domains from the CI runner. A separate local headless Chrome run checked the actual public VMMS sign-in, Vehicle Services catchment and tracking, Platform redirect and Auth discovery at 390px and 1280px. Nine checks passed on the first run. The mobile Platform redirect check timed out waiting for text, then passed on a targeted retry with the correct final host and page title. A further local browser check passed the actual VMMS staff sign-in redirect to shared Auth at both widths and confirmed the Vehicle Services submission pause notice at both widths. These checks use no authenticated account.
- Structured staff input controls and the public browser review are code-only changes. Record their exact-head CI results separately before release.

## Corrected proof sequence

1. Recheck exact heads, account capacity, baseline and isolated targets. Confirm both agents are ready and no overlapping deploy exists. Obtain renewed approval for the finite pilot before provisioning. Enter the pinned staging URI only in the protected GitHub secret editor, following [protected input](staff-ui-proof-protected-input.md).
2. Prepare the disabled VMMS Worker and restricted Hyperdrive. Verify metadata and Auth's protected custody. Reuse the approved isolated identities and realm only after checking they are retired.
3. Auth seeds the exact synthetic identities. A separately authorized owner grants the temporary synthetic administrator before the timed browser run starts, with fresh MFA and matching audit evidence. Do not let the runtime grant itself authority. Confirm the grant is visible before opening the browser window.
4. Enable only the bounded gates. In separate desktop and mobile browser contexts, sign in with fresh MFA, verify no access before membership and appointment, request and claim the synthetic invitation, independently activate the account and appoint Head. Test both role directions, stale-site-session denial, fresh sign-in, independent administrator session preservation, cross-site and unauthorized grant denial. Test only synthetic recovery and booking where separately scoped fixtures and policy exist.
5. Revoke scoped memberships while the receiver is available, verify delivery and audit, disable both gates, retire credentials/fixtures and remove the protected URI. Confirm baseline versions, schedules, bindings, resources and grants. Stop and clean up on any failure.
6. Review exact migrations 401–404, backups, rollback, public and signed-in hosted evidence and counterpart release gates before a separately approved batch release. Production test-data acceptance needs its own exact scope. No real-user sign-in is required to establish engineering completion after approved synthetic production acceptance.

Public browser review cannot establish private authorization or staff workflows.
Physical-device and operational sign-off remain separate from engineering
acceptance. No production deployment or real invitation is authorized here.
