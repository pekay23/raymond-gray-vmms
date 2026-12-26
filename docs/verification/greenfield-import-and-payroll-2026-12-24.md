# Fresh setup and payroll verification

Local verification used a disposable PostgreSQL cluster and synthetic records. No production data or external messages were used.

- CSV validation covers quoted fields, duplicate source IDs and formula-like cells.
- PostgreSQL import tests cover all six templates, canonical record creation, proposal-only HR and rates, idempotent replay, changed content and unauthorised access.
- PostgreSQL payroll tests cover policy and roster approval, independently reviewed contributions, deduction limits, statement calculation, period approval and locking, separate payable posting, replay, reviewer access and linked refund adjustment approval.
- The API suite passed 221 of 222 tests. The S3 and ClamAV integration test was skipped because those services were not configured.
- The web suite passed 46 tests. API and web type checks and builds passed.
- A local Chromium browser check at 375px passed CSV preview/import and payroll approval interaction using mocked API responses. Staff UAT and live configuration remain outstanding.

The payroll tests seed synthetic upstream handovers and refunds inside the disposable database. They exercise payroll against the runtime database role. They do not certify live technical procedures, authority assignments or payment execution.
