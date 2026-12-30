# Production readiness follow-up

## Scope

The release baseline is `a591d5e98cec5d7e2100dc7f161983d81bec7af2`.
This increment corrects the Supervisor preparation projection so a current
record can be ready for separate review. It preserves server-side G2,
qualification, hold, evidence, inspection and signing checks. Readiness never
signs a decision. The web accepts both old and new response states, so the
web must be activated before the API. There are no migrations or authority
assignments in this increment.

The role browser proof waits for rendered loading states instead of network
idle on polling pages. Disposable ClamAV fixtures use bundled signatures
without a network update. This setting applies only to local test services.
Verification logs strip terminal formatting and redact browser credential
headers. The release evidence manifest binds the full check results to source.

## Phase boundaries

The [previous reconciliation](production-acceptance-reconciliation-2026-12-29.md)
remains the detailed phase inventory. Current synthetic checks supplement it.

| Phase | Remaining acceptance |
| --- | --- |
| P01 | Real post-release authenticated staff journey and operational sign-off |
| P02 | Retain current backup/restore and rollback evidence for changes |
| P03 | Named staff placement and identity-owner acceptance |
| P04 | Reception and customer acceptance |
| P05 | Controlled site procedures, current qualifications, equipment and independent grants; production evidence activation remains disabled |
| P06 | Approved site Finance and tariff policy and controlled activation |
| P07 | Approved public configuration and joint platform acceptance |
| P08 | Named site staff, independent review and partner acceptance |
| P09 | Finance policy for unsupported reconciliation cases and authorized live acceptance |
| P10 | HR access and employee acceptance on physical devices |
| P11 | Approved payroll policy, activation and Finance sign-off |
| P12 | Approved signer fingerprints, recipient policy and external acceptance |
| P13 | Guided staff UAT, physical GPS/camera, live identity and management acceptance |

No synthetic test closes a phase. Existing approved grants and release
boundaries remain unchanged.

## After-sales review

The [reference comparison](after-sales-finance-workshop-comparison-2026-12-27.md)
and [adoption review](after-sales-adoption-2026-12-27.md) cover job-linked billing,
payer statements, receivables, intake and controlled workshop workflows.
Showroom ownership, tax rates, banking instructions and additional approval
authority are not imported. The separate Finance decisions remain open.

## Verification

`npm run verify` passed all 30 checks on disposable PostgreSQL, Chromium,
Workerd and local scanner services. API tests passed 294 with two opt-in
integration tests skipped in the default suite; the separate scanner and
evidence browser proofs passed. Web tests passed 77. The role browser proof
covered 30 synthetic accounts and 218 pages with no failures.
`npm run verify:release-evidence` matched the exact source fingerprint.
`npm run verify:site-navigation-browser` passed. The G2 proof included the
ready-for-review projection and independent sign-off and denial paths.

Public baseline checks returned 200 for the web, readable intake, health and
anonymous session, and 302 to shared Auth for OIDC start. A real authenticated
post-release journey and external acceptance remain separate.

## Cloudflare release record

PR 29 merged as `e68f2fbdf442c3b6de811aa88d25bdc51b09a911`.
The merged tree equals the reviewed PR head `e6bfb32b30f49b0e8a008a702884c8ed6baa39f7`.
[Main verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52809954771)
passed, as did the PR Workerd and personal-read checks.

Cloudflare version uploads used the production web config and the
edge-read-bridge API config. Binding metadata matched the prior active
versions, including the existing secret bindings and private service
connections. No database migrations or new grants were applied.

| Worker | Previous version | Activated version |
| --- | --- | --- |
| Web | `39c68dc8-af73-4d19-af9e-63701ce6bc44` | `b43abd6e-ae2a-4bb4-8966-e832b2008822` |
| API | `4dd28d25-4a1c-4619-ba90-ae40af6b7eb5` | `979c3e78-cd63-4e1e-a510-1f9b6b575591` |

The web was activated first, followed by the API. Public readable intake,
health and anonymous session returned 200 after each activation. OIDC start
returned 302 to shared Auth. Direct API ingress remained denied. The browser
reached the shared sign-in page after release. A fresh authenticated
post-release staff journey was not completed because the browser session was
signed out. Physical UAT and site-specific approvals remain open.

Rollback uses `wrangler versions deploy <previous-version>@100%` with the
corresponding production config. The prior versions are listed above.
