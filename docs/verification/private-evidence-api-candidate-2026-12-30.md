# Private evidence API candidate

This is a review-only integration of the private R2 and scanner adapters with
the current HV API entry point. No production configuration points at the new
entry. The deployed entry still calls the factory without evidence services,
so its evidence paths remain disabled. No resource, identity, secret, grant,
route or production data was created or changed.

The separate local Wrangler configuration has no bindings, public route,
development hostname or preview URL. The candidate requires explicit enablement,
a media-type policy, a private R2 binding and a scanner service binding. It
permits only the existing evidence route methods and UUID-shaped paths through
the ingress filter. Existing session, site, CSRF, evidence intent, scan and
download authorization checks remain in the API. The candidate retains the
399 HV preflight and restricted database checks.

## Verification

- API typecheck and candidate policy/ingress unit tests passed.
- `npm run verify:cloudflare-evidence-api-review` builds without deployment and
  checks the actual local Workerd ingress, method denial and identity preflight.
  The test does not connect to a database, Auth or a live scanner.
- Existing local Workerd R2 and private scanner binding tests passed. The real
  local ClamAV probe checked clean and standard antivirus test-signature
  rejection, byte hashes, limits, malformed responses and timeout.
- The candidate does not yet prove a complete authenticated upload, scan,
  attachment and download across the integrated API, worker and browser.
  Require that proof against disposable PostgreSQL and private synthetic
  storage before requesting an activation release.

- `npm run cloudflare:evidence-review:build --workspace @vmms/web` builds the
  separate review UI. It does not activate the production web Worker.

## Remaining gates

The production browser build still disables evidence. A separate review-only
Vite build enables its controls and writes under dist/evidence-review. Review
scanner hosting and private connectivity, scoped worker
identity, media policy, retention and residency, recovery and monitoring.
Prove actual private scanner failure, isolated restore and scoped downloads.
Obtain exact resource and release authorization before provisioning or enabling
anything. The site technical and independent inspection grants remain subject
to verified named qualifications. No live evidence or real approvals were
used for this candidate.
