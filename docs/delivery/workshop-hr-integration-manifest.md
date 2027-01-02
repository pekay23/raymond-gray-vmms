# Workshop and HR integration review

This local candidate starts at remote main `60ab842`. It combines the reviewed
catchment and staff contracts with the G1 evidence correction, current G3–G5
guidance, independent employment-end suspension and G5 settlement read audit.
It is a review candidate, with no deployment or production migration approval.

## Ordered migration manifest

| Migration | Source and disposition |
| --- | --- |
| 401_service_catchment_recovery.sql | Exact main file and checksum retained. The isolated candidate's 403 catchment file duplicates this content and is omitted. |
| 402_staff_invitation_actions.sql | Previously isolated 401 staff invitation SQL, renamed to avoid the main 401 collision. |
| 403_scoped_staff_realm_revocation.sql | Previously isolated 402 scoped revocation SQL, renumbered after invitation actions. |
| 404_staff_role_access_reauthentication.sql | Isolated role-access invalidation SQL. |
| 405_staff_employment_offboarding.sql | Independent HR offboarding review. |
| 406_g5_settlement_read_audit.sql | Scoped G5 sensitive-read audit. |
| 407_intake_evidence_reference_fix.sql | Additive intake evidence reference correction. |

Only the previously unshipped isolated filenames were changed. The full
manifest and SHA-256 values are in the local migration ledger and checksum
registry. The production release ledger remains frozen at the reviewed main
401 boundary. The existing production release scripts do not authorize this
combined upgrade. No historical SQL was rewritten.

## Evidence and remaining gates

Run `VMMS_PG_BIN=<postgres-bin> node scripts/workshop-hr-integration-postgres-proof.mjs`
on a machine with PostgreSQL binaries. The harness creates and removes its own
loopback cluster. It verifies the full ordered checksum ledger and restricted
runtime ACLs, then exercises synthetic G1, HR offboarding, G5 and catchment
workflows. General account and site activity redact the HR reason while the
protected audit retains its original event and profile reference. The proof
checks both views using the restricted runtime role.

Run `node scripts/staff-offboarding-browser.mjs` for desktop and mobile
activity rendering with synthetic API responses. This browser check does not
replace the PostgreSQL privacy proof. Focused contract and guidance tests are
in the API test suite.

The combined candidate still needs independent source and migration review,
exact-head CI, separate protected hosted staging acceptance and an approved
production release plan. The staff role-switch route remains restricted to
explicitly configured staging. Catchment v2 remains disabled without its
contract and configuration gates. No operational authority, rates or live
policy is seeded. G1–G5 guidance does not itself approve a gate. Hosted proof,
production policy activation and operational acceptance remain open.
