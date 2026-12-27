# P06 and P07 verification checkpoint

## Scope and sequencing

The owner requested continuing with P06 and then P07 while P05 integration checks remain open. No phase is marked complete. No production migration, grant, rate, identity, notification or record was changed.

## P06

The existing Ghana proposal records the selected GHS 400 repair and GHS 650 roadside tariffs, first hour included, GHS 300 hourly labour, GHS 250 routine callout and GHS 600 diagnostics. The technician proposal records GHS 1,500 base, GHS 3,500 top-up ceiling and GHS 5,000 maximum total. These remain proposals, with separate Finance and management approval required. Component allocation, statutory deductions, employer contributions, tax, levies, payer terms, refund and correction rules and effective dates remain unconfirmed.

Added exact rate resolution that rejects missing, conflicting, expired or differently denominated versions. Added a serializable price snapshot containing the source rate and calculation inputs. The helper is available for a future authorised billing command and has no public route. Existing rate and payroll commands retain independent approvals and immutable revisions.

Synthetic pricing, policy, cost and readiness tests passed. Database concurrency, end-to-end approved snapshots and the complete financial policy matrix remain unverified. P06-DEC-POLICY remains in progress.

## P07

Added the signed direct Vehicle Services pricing route. It requires a distinct current `vehicle-services.pricing.read` grant, active site membership and an empty request body. It returns only currently effective approved public base tariffs. No rates returns unavailable. The platform pricing grant does not confer this grant.

Migration 380 extends the rate grant functions and public read policy without creating grants or rates. The reviewed manifest, checksum and candidate preflight now expect 175 ledger entries. The deployed production database remains at its last verified 174 entries. A compatible, separately reviewed migration and deployment is required before using the candidate.

Signed route tests with a synthetic database adapter passed. The disposable PostgreSQL integration fixture now covers missing grant, draft invisibility, independent approval and published pricing. It has not been run here. Existing direct intake, tracking, legacy archive and greenfield CSV implementations remain subject to their real database and joint-service checks. The RG Platform redirect and source outbox require separate coordinated verification.

## Evidence and limits

- The final targeted API run passed 28/28, including the additional routine tariff example.
- API and web typechecks and builds passed. All 175 migration names and checksums matched the local manifest. The web build reports a large-chunk warning.
- CodeGraph sync and affected-test selection and local Graphify code-only update completed.
- PostgreSQL, real storage/scanning and loopback/browser integration remain blocked by the sandbox restrictions recorded in the P05 report. Migration SQL, RLS, concurrency, restore and hosted integration have no new runtime proof.
- No real source export, import, deployment or activation was performed. Owner approval is required for unresolved financial policy, service credentials, mapped sites, retention, historical reconciliation and the release plan.
