# G5 settlement read audit review

The closeout workspace discloses per-invoice settlement amounts only to a current G5 handover authority with a separate invoice-read grant. The prepared projection records a bounded count, actor, organisation, site, projection revision and request ID in the sensitive-read audit. An audit failure aborts the response and transaction. No amounts or payer identifiers are written to that audit.

Migration 406 adds the action to the existing constraint. It is excluded from the approved production ledger pending independent migration and staging review. Coordinate its allocation with the separate HR migration 405 before integration.

Disposable PostgreSQL verification covers allowed and denied reads, audit metadata, and a forced audit failure. Existing settlement calculations, multi-invoice blocks, posting and handover decisions are unchanged. Browser checks use synthetic API responses. Hosted proof remains pending.

The local 406 correction grants the Cloudflare runtime the settlement read columns and existing policy functions, plus scoped audit-column INSERT. Forced RLS remains in effect. A fresh disposable PostgreSQL role with no inherited privileges passed the scoped balance and audit read path, denied another site and an ungranted actor, and denied invoice updates and cross-actor audit insertion. The audit table remains unreadable to that role. The optional test is enabled with `VMMS_TEST_G5_CF_RESTRICTED=yes` against a disposable loopback PostgreSQL owner. API typecheck passed. Hosted role provisioning and staging proof remain pending.

The approved catchment ledger boundary remains fixed at 401. Integration must preserve any already-applied migration names and checksums, and separately review the full ordered ledger before activation.
