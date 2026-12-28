# Local role account coverage

The interactive disposable workspace reads active role profiles from PostgreSQL and creates a synthetic account for each. The sign-in selector separates role accounts from test scenarios. Role labels identify site placements and do not confer technical, financial or partner approval authority.

## Test scenarios

| Account | Actual role | Purpose |
| --- | --- | --- |
| Creator | Head of Service Centre | Creates synthetic records and exercises the primary site. |
| Peer | EV Team Lead | A different person at the same site, useful for ownership and assignment checks. |
| Other tenant | Head of Service Centre | Belongs to a separate organisation and site for isolation checks. |

These names describe test identities. They are not VMMS role codes. The Other Tenant account now has a role in its own organisation so it can open its own workspace.

## Verification

`node scripts/all-role-fixture-verify.mjs` passed on a fresh disposable instance. All 29 accounts signed in with their expected role, covering 27 distinct active role profiles. The selector matched the account list. Creator, Peer and Other Tenant also opened their browser workspaces. Cross-tenant work-order access was denied in both directions and Peer was confirmed to be a distinct user.

[Results](role-account-coverage/results.json). Typecheck, 61 web tests, CodeGraph sync and diff checks passed.

The sign-in rate limit remains enabled. A repeated verification run reached the network attempt limit, so the successful run used a fresh disposable instance. Technical grants, finance grants and partner agreements were not created for the extra roles. Their corresponding approval or partner workflows still need separate acceptance checks.
