# Report branding and AutoSales review

The report headers previously used text because the print templates and PDFKit generators did not embed the workspace logo. The approved VMMS wordmark now appears on workshop service, work-order, task-progress, maintenance checklist, service-centre overview, EV assessment, EV post-repair, invoice and receipt PDFs. Header text retains the site and document title without repeating the brand name. Existing issued artifacts are unchanged.

The former EV Afriq name was present in a historical learning worksheet and synthetic report fixtures. The live learning screen now uses neutral adapted guidance, and the report fixtures use a synthetic service centre. The original worksheet transcription remains in docs/sources for provenance. Reports use the recorded site name. No production site or partner records were changed. A site still carrying the former name would need a reviewed update to its configured name.

## AutoSales options

Reviewed the local raymond-gray-autosales source and README. AutoSales has its own OIDC realm, subject-scoped invoice records, invoice and receipt number sequences, server actions, payment recording and a jsPDF renderer with CSV/Excel exports. Its PDF actions read records owned by the signed-in subject. The repository does not expose a supported cross-application invoice API.

| Option | Assessment |
| --- | --- |
| Standalone | Suitable for its existing sales workflow and separate sign-in. It does not settle VMMS work orders or satisfy G5. |
| Linked | A navigation link can open AutoSales separately. A link alone transfers no invoice, payment, permission or approval. |
| Imported | Reuse the visual layout or adapt the renderer as presentation code. VMMS must continue issuing from its own approved snapshots, number sequences, verified allocations and grants. Avoid importing live AutoSales records or treating a sales receipt as verified payment without an approved integration contract. |

A future integration would need owner and Finance review of the source of truth, exact document and payer identifiers, scoped service authentication, idempotency, reconciliation, corrections and audit ownership. No external connection or production change was made.

## Verification

The disposable PostgreSQL work-plan browser journey passed 86 checks. The vehicle-learning browser journey and checklist and overview browser checks passed. Typecheck and the EV signature and financial PDF tests passed. Generated samples are synthetic.

[Branded workshop report](branded-report-journey/pdf-visuals/workshop-service-report.pdf) · [Invoice](report-visual-review-2026-12-27/vehicle-invoice.pdf) · [Receipt](report-visual-review-2026-12-27/vehicle-receipt.pdf)

The next role in the workshop reporting chain is Supervisor, following Team Lead.

## Payment receipt layout review

After reviewing [business receipt examples](https://mainstreetdocs.com/business-payment-receipt-template/) and [receipt layout fields](https://receiptboard.com/payment-receipt), the receipt now places the logo at top left, the receipt number and date at top right, the amount in a prominent panel, and payer and issuer details in two columns. The invoice reference and clickable company website remain visible.

The receipt date comes from the issued receipt record. Payment method, external reference and outstanding balance are omitted because the existing document grant does not establish access to those financial facts. No balance or payment method is inferred. Previously issued documents are unchanged.

The synthetic [receipt PDF](report-visual-review-2026-12-27/vehicle-receipt.pdf) was rendered and visually inspected. The PDF test, API and web typechecks, and diff checks passed. No production changes were made.
