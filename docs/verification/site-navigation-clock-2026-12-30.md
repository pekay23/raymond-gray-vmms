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
