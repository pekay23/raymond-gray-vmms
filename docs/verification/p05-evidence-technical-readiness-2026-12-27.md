# P05 evidence and technical readiness

## Status

P05 remains open. The production evidence boundary is disabled and targeted unit checks passed. The environment denied loopback listeners and PostgreSQL shared memory, so the required isolated integration and restore checks could not run. No production changes were made.

## Changes and verified behavior

- Production application startup rejects injected active evidence services. The service factory returns disabled services in production and when explicitly disabled. The legacy Cloudflare adapter supplies the production environment explicitly.
- Upload checks storage availability before reading an intent. The worker entrypoint refuses to start without both storage and scanner services and closes its pool on shutdown.
- Work-order gate descriptions show the next permissible action for G1–G5. The guidance does not grant authority or change gate state. G2 distinguishes diagnostic consent from repair approval.
- Targeted API unit tests passed 21/21 for disabled evidence, policy, readiness, EV and worker behavior. Additional checklist, inspection-related closeout and EV report tests passed 13/13. Gate guidance passed 1/1.
- API and web typechecks and builds passed. The web build retains its large-chunk warning. Traceability and documentation checks passed.
- Local CodeGraph sync and affected-test selection completed. Graphify used code-only extraction and update without a model backend.

## Checks still required

- ClamAV protocol tests could not listen on loopback. The separate run recorded nine listener failures and one configuration test passed. The web suite passed 45/57 with 12 proxy tests blocked by the same listener restriction.
- PostgreSQL initdb failed at shmget with operation not permitted. No database integration or restore proof was obtained. Docker was stopped and OrbStack startup failed because its log directory was outside the writable sandbox. No real S3/ClamAV test ran.
- On an authorized local test host, provision a disposable PostgreSQL cluster and isolated S3-compatible storage and ClamAV using the existing evidence compose profile. Run the full API and web suites, evidence integration with VMMS_EVIDENCE_STORAGE_INTEGRATION=1, scanner failure and retry cases, and the isolated backup/restore drill. Verify typed linkage, revoked membership, access audit and independent inspection/hold denials. Run browser checks for gate guidance.
- Review current controlled procedure revisions, equipment calibration and pre-use status, task competence and training, and HV scope against the approved source and individual grants. Keep unapproved procedures in draft. The existing readiness projection remains blocked where effective G2, instructions, authority validation or sign-off are unavailable.
- Owner approvals remain required for production storage and scanner identities, retention and backup destination, recovery, approved procedures, competency and HV restrictions, and independent inspection authority. Do not enable production evidence or technical release on the strength of these unit results.

## Scope

BR-04, BR-05 and BR-12 remain independently unverified. P05-DEC-SAFETY is in progress. Physical camera and guided staff UAT remain scheduled for P13.

## Source reconciliation

The five files in the owner’s Pekay collection were checked for safety-related passages. The operating remuneration brief and 7 December add-on repeat competency, HV authorisation, independent inspection and calibration requirements. The 16 December addendum adds task and vehicle authorisations, supervision, expiry and tools. The EV brief requires qualified human review and retains inconclusive and not-tested outcomes without automated HV instructions or release. The operational finance prompt requires traceable authorised corrections and does not supply technical authority.

The existing interim policy and review register govern the implementation. No new procedure, HV threshold, staff grant or financial policy was inferred from these briefs.
