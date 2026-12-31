# Invoice preview verification

The preview is a read-only projection of immutable approved charge records and the current work-order payer and effective billing policy. It retains source IDs and a snapshot digest, requires current report-read, invoice-read and invoice-check grants, and suppresses the subtotal for missing policy, missing payer, mixed currency or already-linked charges. It creates no invoice, number, payment, receipt, delivery or release. The printable view uses an explicit client-safe field list.

The preview does not validate the original labour or fitted-part evidence anew, calculate taxes or establish a payer's approval. The separate checked/issue commands and source review remain authoritative. Full USER-044 acceptance still needs source-specific provenance, approved Finance rules, recipients and delivery, and operational sign-off.

Verification uses synthetic disposable PostgreSQL and Chromium. See the exact command results in [the verification results](checks/results.json).
