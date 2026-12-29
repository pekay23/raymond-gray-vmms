# HV permit evaluation — review only

The approved review framework is recorded in
`docs/decisions/hv-qualification-review-draft-2026-12-28.md`, copied from
PR #4. It approves the review inputs and sequence. It does not approve a
vehicle procedure, individual qualification, permit or site activation.

This increment adds a fail-closed, server-side evaluation function and
synthetic unit tests. It has no API route, persistence or dispatch integration.
G2 continues to reject HV work. Do not treat these tests as an operational
permit or as evidence that the HV workflow is complete.

The evaluator expects facts loaded and locked by the server. The future
command implementation must bind the current work order, task, scope,
assignment, instruction and policy revisions to the issued permit, verify
the named grants and qualifications at action time, and serialize changes
with holds and revocations. Client-supplied booleans cannot establish any
of these facts.

Before activation, the competent authority must approve the applicable
manufacturer instructions and local risk assessment, task categories,
qualification and renewal rules, permit validity and lifecycle, issuer
and independent reviewer responsibilities, supervision and emergency
coverage. Actual named staff evidence and grants must be verified separately.
The persistence, issue/review/suspend/close commands, audit, revocation and
concurrent hold/dispatch proofs remain to be implemented and reviewed.

Local checks passed the focused evaluator tests, API typecheck and lint.
The full `npm run verify` and `npm run verify:release-evidence` also passed
with disposable local services. Generated logs were excluded from this change.
No production data, permissions or policy were changed.
