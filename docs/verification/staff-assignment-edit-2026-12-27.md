# Staff assignment editing

Writable Heads and System Administrators can edit reporting for an assignable role using the existing versioned assignment command. The reason and actor are recorded in role history and audit. The server rejects stale versions, reporting cycles and cross-site managers. Management self-elevation remains blocked.

Add role preselects the person and preserves their other roles. To replace a role, save the new role, then end the previous role. Ending a manager with active reports requires moving those reporting lines first. Operator account administration remains separate.

## Verification

- `VMMS_WEB_ORIGIN=http://127.0.0.1:50323 VMMS_BROWSER_CHANNEL=chrome node scripts/workforce-browser.mjs` passed with synthetic API responses. It covers editing a missing manager, adding another role, ending a role, read-only access and responsive layout.
- `bun run typecheck`, `bun run build`, `git diff --check`, `codegraph sync` and `codegraph affected apps/web/src/pages/workforce.tsx` passed.
- The existing PostgreSQL foundation suite covers assignment revision history, concurrent cycle prevention and site restrictions. No production changes or staff acceptance sign-off were made.
