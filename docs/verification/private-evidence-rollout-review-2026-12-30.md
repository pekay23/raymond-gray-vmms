# Private evidence rollout for review

Status: design and approval preparation only. Production evidence remains disabled.
This plan grants no technical, inspection, financial or identity authority.

## Current baseline

The production API explicitly blocks evidence paths and its configuration requires
EVIDENCE_MODE=disabled. The web release in PR 23 explains why new HV decisions
requiring evidence cannot be prepared. Existing review records remain visible
under their current access rules. No production bucket, scanner, bindings or
worker identity have been created for this proposal.

The repository already contains a private R2 adapter, a service-bound scanner
client, a bounded private ClamAV handler and a scheduled evidence worker.
The candidate has no public route or configured bindings. Its existence and
local synthetic tests do not establish a deployed scanner, production IAM,
retention or recovery. See evidence-storage.md and the synthetic restore drill.

## Proposed design

1. Use a dedicated private R2 bucket with public access disabled. Bind it only
   to the reviewed API and scanner worker. Keep quarantine and accepted keys
   separate, create objects conditionally, and require exact byte/hash checks
   before recording a clean verdict. Never return object URLs or credentials.
2. Host the actual ClamAV engine on an approved private service. The Worker
   scanner binding must reach an authenticated private gateway to that engine.
   The existing handler is a protocol boundary, not a deployed antivirus.
   Do not expose clamd or a public scan endpoint. Confirm signature updates,
   monitoring, capacity, timeout and failure response with the service owner.
3. Use the dedicated restricted database worker identity and existing claim
   and completion functions. Verify privileges and no direct table access.
   Keep claim and completion transactions separate from scanning. Check the
   API's authenticated organisation/site scope, intent target, current scan,
   durable link and audited download on every relevant action.
4. Retain the 10 MiB candidate limit pending owner review. Agree permitted
   media types and validate actual content, upload limits and resource budgets
   before enabling any endpoint. Fail closed on scanner outage, malformed
   verdict, hash mismatch or unavailable storage. Never accept browser verdicts.
5. Define retention and deletion for quarantine, accepted objects, audit and
   backups. Agree residency, encryption, legal hold, backup destination, RPO,
   RTO, recovery ownership and object/SQL consistency. Test restoration to
   isolated resources with synthetic data, including byte/hash comparison and
   revoked access. Do not assume a private bucket alone provides recovery.

## Review and rollout gates

| Gate | Evidence required |
| --- | --- |
| Policy | Named privacy/records owner approves retention, residency and deletion; service owner approves private scanner hosting, network and budget. Technical and Finance owners remain responsible for their separate decisions. |
| Provisioning | Separately authorize exact resources, costs, scoped identities and bindings. Store credentials only in the approved secret store. Do not use production records for tests. |
| Isolated proof | Real private ClamAV clean and standard harmless antivirus test-signature rejection, byte-for-byte download, wrong-site and unlinked denial, scanner outage/timeout, duplicate promotion, lease recovery, audit and restore. Prove using restricted PostgreSQL and private object storage. |
| Release | Review exact API, worker and web changes, migrations if any, binding/identity metadata and successful staging proof. Authorize exact SHA and resource changes separately. Recheck active versions and schema before activation. |
| Recovery | Disable evidence ingress first, retain quarantined records and objects, stop the worker if necessary, and restore prior compatible Worker versions. Reconcile in-flight jobs and audited links. Do not delete evidence to roll back. |

## Decisions still required

- Choose a private scanner host, its operator and budget, plus network and
  update arrangements. No hosting purchase or credential creation is approved
  by this design review.
- Name the privacy/records and recovery owners and approve the retention,
  residency, deletion, backup and recovery targets.
- Supply named site technical and independent inspection authorities with
  approved procedure, qualification and equipment records. Site-specific
  authorizations must be verified separately before grants are issued.
- Obtain a separate exact release authorization after the isolated and staging
  proofs. Keep production evidence disabled until those gates pass.

## Platform references

- [R2 Workers API](https://developers.cloudflare.com/workers/runtime-apis/bindings/r2/) covers conditional writes and known-length streams.
- [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) describes private Worker-to-Worker access.
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) covers per-isolate memory and request limits. Validate the actual account plan and workload before sizing.
