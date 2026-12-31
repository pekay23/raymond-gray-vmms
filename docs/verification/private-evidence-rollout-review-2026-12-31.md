# Private evidence rollout review · 31 December 2026

## Current boundary

Production still disables evidence uploads, acceptance and downloads at the
API ingress and production configuration. The active release does not provision
storage or a scanner. The separate candidate worker has no public route,
bindings, schedule or activation flag in its checked-in configuration.
The owner approved preparation for review, with activation subject to a
separate review. No production resources or credentials are included here.

The existing [storage design](../architecture/evidence-storage.md) defines the
quarantine, scan, promotion, access and restore contracts. The local proof uses
synthetic data, disposable PostgreSQL, Workerd R2 emulation and a private
synthetic scanner binding. A separate local ClamAV proof covers clean and
infected bytes. These checks do not establish hosted scanner identity, R2
permissions, retention or production restore.

## Candidate release sequence

1. The site and security owners approve the permitted file types, size and
   quotas, retention and legal holds, scanner signature update and outage
   response, backup destination, recovery objectives, and named operators.
   Record the approved references and the exact account/resource scope.
2. Review a separate private Cloudflare configuration. Use a private R2 bucket
   with no public access or listing, separate API and scan-worker capabilities,
   a restricted Hyperdrive login that assumes only the existing evidence
   capability, and a private authenticated scanner service. The API and worker
   must use separate identities. No credentials belong in source or logs.
3. Prepare the API ingress change separately. Retain verified frontend ingress,
   current site and record authorization, CSRF, byte/type limits, immutable
   quarantine keys, and authenticated download. Do not remove the production
   block until the exact candidate and policy have passed review.
4. In an isolated hosted test environment, verify clean, infected, oversized,
   malformed, timeout and unavailable scans, wrong-site and revoked access,
   hash mismatch, duplicate/replayed upload and attachment, and scanner retry.
   Verify exact bytes on download and attribution in the audit record.
5. Back up both database metadata and object bytes to the approved destination.
   Restore into an isolated target and reconcile identifiers, versions, sizes
   and hashes. Verify scanner and worker monitoring and escalation with the
   named operators.
6. Review the exact version, bindings, migration compatibility and rollback
   plan before activation. Keep the previous compatible API version available.
   If checks fail, disable the evidence entry point and stop the worker while
   preserving quarantined objects and audit history. Reconcile in-flight
   claims before resuming. Do not restore over subsequent production writes.

## Outstanding decisions and evidence

| Owner | Required evidence |
| --- | --- |
| Storage and security owners | Approved bucket and private access scope, scanner hosting and authenticated binding, separate restricted identities |
| Records owner | Approved retention, deletion and legal-hold rules, allowed file types and limits |
| Operations owner | Named scanner/queue monitoring and incident response, backup destination and recovery targets |
| Recovery owner | Measured hosted restore with database/object reconciliation |
| Site acceptance owner | Physical camera and authenticated upload/download acceptance using authorised staff and records |
| Release owner | Review of exact API ingress and worker candidate, then explicit activation authority |

## Unrouted API review candidate

The separate API entry point reuses the verified ingress and restricted database
preflight. It requires explicit candidate configuration, a policy reference,
bounded file size and allowed media types, plus private storage and scanner
bindings. The deployed entry point supplies no candidate resolver and continues
to block evidence.

The storage gateway exposes only quarantine write/delete and accepted read.
The API has no bucket binding and cannot read quarantine or promote objects.
The gateway and API configuration files contain no routes, bindings, schedules
or activation values. A policy reference is a configuration input, and its
authority must be independently established during release review.

Local checks cover the restricted binding with Workerd and R2 emulation,
candidate dry-run builds, policy denial and authenticated API lifecycle tests.
The proof also starts the exact Wrangler API and storage bundles in local
Workerd. It checks disabled and incomplete configuration, verified-ingress
denial, and quarantine write, duplicate denial and deletion through the bundled
storage entry point. The full local Workerd proof additionally runs the bundled
API, storage gateway and scheduled scan worker against a fresh disposable
PostgreSQL container and shared R2 emulation. It verifies an authenticated
synthetic session, upload, pending and cross-site denial, clean byte-matched
download, infected rejection and CSRF denial. Run
`npm run verify:cloudflare-evidence-full-api` from the repository root.
The scanner binding in this combined test is synthetic. The separate
`verify:cloudflare-evidence-scanner` gate exercises real local ClamAV.
The combined test now includes the bundled private scanner gateway and checks
that its ingress receives the configured caller credential. The sidecar
server is separately tested against real ClamAV with valid and invalid
credentials, byte limits and clean/infected hashes.

## Scanner hosting boundary

The unbound gateway review configuration has no route or ingress binding.
It accepts only the private scan path, injects its own caller credential,
limits request and response bytes, and fails closed on upstream errors.
The sidecar entry point binds only to loopback and requires explicit
configuration. It limits concurrent scans and authenticates callers before
reading their bodies. Neither entry point is enabled in the production release.

The host must provide a separately reviewed private TLS ingress from the
gateway's `PRIVATE_SCANNER_INGRESS` binding to the loopback sidecar. The
binding mechanism and host have not been selected or provisioned. The gateway
and sidecar must receive the same independently managed secret through the
approved secret store. Do not put it in source or logs. The sidecar requires
`VMMS_PRIVATE_SCANNER_ENABLED`, `VMMS_PRIVATE_SCANNER_PORT`,
`VMMS_CLAMAV_PORT`, `VMMS_PRIVATE_SCANNER_TOKEN`,
`VMMS_PRIVATE_SCANNER_MAX_BYTES` and
`VMMS_PRIVATE_SCANNER_CONCURRENCY`. Gateway configuration requires
`PRIVATE_SCANNER_ENABLED`, `PRIVATE_SCANNER_TOKEN`,
`PRIVATE_SCANNER_MAX_BYTES` and the private ingress binding. Limits must
match the approved upload policy. Hosted TLS, secret rotation, scanner
signature updates, monitoring, availability and recovery still require
owner review and hosted verification.
The local proof does not establish hosted binding isolation or operational
approval. No production scanner, storage, identity, schedule or access policy
was changed. Hosted acceptance and explicit activation remain open.

## Object recovery review

The recovery adapter copies only catalogued evidence objects into a separate
backup bucket and restores to a separate isolated bucket. It checks source and
destination versions, size and SHA-256, refuses overwrites, and rejects altered
manifests. The snapshot UUID is a recovery-run identifier that the operator
must link to the actual PostgreSQL snapshot.
`npm run verify:cloudflare-evidence-backup` exercises these operations with
separate local R2 bindings, including corruption and duplicate denial.

The adapter has no public entry point or deployed binding. It does not create
the database snapshot or derive its catalog. The recovery owner must review
a consistent database/object catalog, the separate bucket identities, backup
retention and restore isolation. A measured hosted restore and reconciliation
remain required before activation.
