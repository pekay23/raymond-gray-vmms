# Fresh setup and CSV import

Use these templates for new VMMS records. No old portal export or historical workbook is required. The same screen accepts a single manually entered CSV row. Imports are site-scoped, reviewed one row at a time, and preserve the submitted external ID.

## Before importing

1. Set up the organisation, site, site timezone and named staff accounts through the authorised account process. Staff IDs are VMMS UUIDs. Shared Auth owns login identities.
2. Give the importing person writable site membership and `data.greenfield.import`. For HR, rates and payroll proposals they also need the corresponding preparation grant. Grant independent reviewers the relevant approval grants separately. Grants and access are never imported from CSV.
3. Use approved business references and effective dates for rates and payroll. Obtain approval for actual amounts before activation. Example numbers in tests are fictional and are not default policy.
4. Start with parties and vehicles. Then enter service enquiries. Create HR profiles and commercial policies as proposals, obtain independent approval, and set up payroll periods and rosters only after policy approval.

## Import steps

1. Sign in to the VMMS site and open **CSV and manual entry**. Select the record type and download its template, or use the matching file in this directory.
2. Open the file in a spreadsheet as text where appropriate. Keep the header names unchanged. For payroll policy rows, the optional technician_max_total_minor and manager_max_total_minor columns specify the total including base pay; blank means base plus top-up ceiling. Both columns are present in the current template. Older payroll files without both new columns remain accepted with their existing retry identity. Explicit maximum totals must be between base pay and base plus top-up ceiling; manager maximum requires manager base and ceiling. Enter one record per row and a stable, unique `external_id`. Save as UTF-8 CSV.
3. Upload the file or paste the header and one or more rows into the text field. Select **Validate without importing**. Validation creates no business records.
4. Review the row errors and references. Select **Import this row** for each valid row. Save the returned IDs in your restricted setup register. A successful proposal remains pending until a separate reviewer approves it in the corresponding workspace.
5. Reconcile the number of successful, skipped and failed rows against the source. Correct errors before importing the affected rows. Retain the source and results securely according to your retention rules.

The limit is 500 data rows and 512 KB per file. Split larger files while retaining unique IDs. Headers may be reordered but must match the template exactly. Quote values containing commas, newlines or double quotes using standard CSV quoting. Do not include formulas, macros or secrets. Formula-like values are rejected. A leading plus is accepted for a correctly formatted phone number.

## Retry and duplicate handling

An external ID is case-sensitive and unique within organisation, site and record type. Use letters, digits, periods, underscores and hyphens, up to 80 characters, starting with a letter or digit. Reimporting the same ID and identical normalized content returns the original result. A changed row with the same ID is rejected. Do not invent a new ID to retry an interrupted import. Upload the same row and retry as the original operator if it is pending. If an operator has lost access, restore appropriate access or have an authorised administrator investigate the reservation before proceeding. Existing VINs and client codes are checked for conflicts. Manually created records are not automatically merged. Review duplicates before creating new IDs.

The importer saves each row independently. A failure does not roll back other rows. A successful import of an HR, rate or payroll row creates a proposal only. It never approves an employee, activates a tariff, pays a person, creates a technical sign-off or verifies a payment.

## Field reference

All templates require `external_id`. Empty optional cells stay empty. Dates use `YYYY-MM-DD`. Timestamps use ISO 8601 with an explicit offset, for example `2026-01-01T00:00:00Z`. Currency uses three uppercase letters. Monetary values are nonnegative integer **minor units** in the selected currency. Confirm the currency exponent before converting amounts. Do not use decimal separators or currency symbols.

| Template | Required fields and notes | Optional fields |
| --- | --- | --- |
| [parties](parties.csv) | `kind` person or organisation, `name` | `phone`, `email`, `client_code` (2–20 uppercase letters or digits) |
| [vehicles](vehicles.csv) | `vin` 17 uppercase VIN characters excluding I, O and Q, `make`, `model` | `registration`, `variant`, `powertrain` ICE, EV or HYB |
| [service requests](service-requests.csv) | `request_kind` repair-maintenance, routine-maintenance, psai, service-centre-pdi or ev-assessment, `concern` | `contact_name`, `contact_phone`, `vehicle`, `client` are reported text, not verified links |
| [vehicle HR profiles](vehicle-hr-profiles.csv) | `staff_id` existing staff UUID, `employment_class` permanent, casual, partner-affiliated or independent, `employment_start`, `reason` | `employment_end`, `payroll_start`, `job_title` |
| [service rates](service-rates.csv) | `service` routine-service, repair-callout or roadside-callout, `currency`, `effective_from`, `attendance_minor`, `included_minutes` 0–1440, `hourly_minor`, `diagnostic_minor`, `approval_reference` | `effective_until` |
| [payroll policies](payroll-policies.csv) | `scheme` mobile-collective or workshop, `currency`, `effective_from`, `servicing_minor`, `repair_minor`, `mixed_rule` excluded, servicing or repair, `technician_base_minor`, `technician_cap_minor`, `basis_reference` | `effective_until`, `manager_base_minor` and `manager_cap_minor` together |

HR CSV proposes a new profile with expected revision zero. Use the HR correction workflow for an existing profile. Rate and policy effective end dates must follow the start. For dates defining payroll periods and roster eligibility, the end is exclusive. Use the vehicle payroll workspace for independently reviewed rosters, job contributions, deductions, adjustments and period approval. Do not put bank details, identity documents or confidential HR notes in CSV files.

## Example

For a fictional party, the following two lines can be pasted into the entry field.

```csv
external_id,kind,name,phone,email,client_code
DEMO-P001,organisation,Example Motors,,,EX01
```

## Troubleshooting

- **Access denied** — check active site membership and current named grants. A role label alone does not confer approval authority.
- **Header or quoting error** — download a fresh template, preserve every column and save as UTF-8 CSV.
- **Invalid value** — check enum spelling, UUIDs, dates, integer amounts and required fields.
- **ID conflict** — compare the original row and result. Use the normal correction workflow for changes.
- **Duplicate VIN or client code** — locate the existing record and resolve the conflict before retrying.
- **Pending import** — retry the identical row with the original operator. Do not change its ID.
- **Proposal not active** — a different authorised reviewer must approve the proposal. Check effective dates and policy scope.

## Example files

The [examples directory](examples/) contains one fictional row per template. Replace every example value before use. The HR staff UUID is a placeholder and must be replaced with an existing site staff UUID. Example amounts have no approval and must never be treated as operating rates.

## Payroll review

Open **Vehicle payroll** with current `payroll.period.read` access. The action menu reflects the caller's current grants. Review records before copying their IDs into an approval form.

1. Propose a policy and have a different authorised reviewer approve it. Use the returned policy ID to prepare a period. Period end is exclusive.
2. Propose and independently approve each roster member. The current implementation requires full-period eligibility.
3. Propose and independently approve each handover's classification and ownership, using the work-order ID and supporting basis. Partner work and excluded categories contribute zero.
4. After the period ends, prepare a calculation. Supply a JSON array with one reviewed deduction per employee, including zero, for example `[{"employeeId":"11111111-1111-4111-8111-111111111111","minor":"0","basis":"No deductions approved"}]`. Replace the example ID with the actual employee ID.
5. A separate authorised person approves the period and statements. Lock the period and have a separate authorised person post liabilities. Posting does not initiate bank transfers.
6. For a verified refund after a posted period, propose a linked adjustment in a later open period and have a different reviewer approve it. The later calculation deducts approved adjustments from its contribution pool. Insufficient pool balances block calculation.

The named grants include `payroll.policy.prepare`, `payroll.policy.approve`, `payroll.period.prepare`, `payroll.roster.prepare`, `payroll.roster.approve`, `payroll.contribution.prepare`, `payroll.contribution.approve`, `payroll.calculation.prepare`, `payroll.period.approve`, `payroll.period.lock` and `payroll.payable.post`. Grant only the actions required for each person through the authorised governance process. Role labels and CSV imports cannot issue grants.
