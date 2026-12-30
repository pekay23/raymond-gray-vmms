# Site navigation and clock verification

The existing workspace uses the authorized site's display name and role in
the sidebar. Legacy site IDs redirect to a readable site address, retaining
the query and fragment. Site names that collide are disambiguated without
exposing a database UUID. The page owns its main heading.

The footer now displays the current time in the site's configured timezone
and its current UTC offset. The browser clock supplies the instant for this
informational display. Server timestamps remain authoritative for records
and approvals. Invalid timezone settings display an unavailable message.

Verification on the isolated review branch:

- `npm run verify:site-navigation-browser` passed in Chromium at 375 and
  1280 pixels, using a synthetic advisor session. It checks legacy redirects,
  readable links, a single heading, sidebar identity, site-local time while
  the browser uses another timezone, navigation and horizontal containment.
- `npm run test --workspace @vmms/web` passed 77 tests.
- `npm run typecheck --workspace @vmms/web` and `npm run lint` passed.
- Clock unit tests cover UTC, fractional offsets, daylight saving and invalid
  input. No production session or data was changed.

The browser fixture does not establish authenticated production acceptance
or physical-device testing. Release requires the normal Cloudflare web
verification and deployment gates.

## Production web release

PR #26 merged as `a9393a8b6375d13a467597c1856d70477f151c61`.
The exact merged commit passed [CI run 52656897980](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52656897980).
The [guarded web-only release](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52658351194)
activated version `39c68dc8-af73-4d19-af9e-63701ce6bc44`, retaining the
previous version as the rollback target. Binding comparison passed.

Hosted smoke requests encountered the Cloudflare challenge. Independent public
requests returned HTTP 200 for the signed-out HTML and `{"status":"ready"}`
from the routed health endpoint. The session endpoint reported unauthenticated.
The existing Chrome tab displayed the sign-in page. Authenticated production
navigation and clock display still require a signed-in staff browser check.
No API, database, access grants, or production records were changed.
