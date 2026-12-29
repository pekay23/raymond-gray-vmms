# EV report sharing trust verification

The sharing command verifies the stored PDF digest, Ed25519 signature and key fingerprint before recording a share. It also requires the fingerprint to be explicitly listed in `EV_REPORT_TRUSTED_KEY_IDS`. Missing, malformed, duplicate or unrecognised entries fail closed. Revocation remains available when trust is withdrawn.

The list contains lowercase SHA-256 fingerprints of DER-encoded SPKI public keys, separated by commas. The authorised operator must independently verify each public key and configure the approved fingerprints through the protected runtime configuration. Never populate the list automatically from a report or its signing key. Signing keys and external recipient approval remain separate controls.

## Local evidence

On candidate 41216b1 plus this change, the focused PostgreSQL API test `node --import tsx --test --test-name-pattern="EV assessment issues an independently reviewed signed report" apps/api/test/foundation.test.ts` passed using a disposable local PostgreSQL instance. It checks unconfigured denial, then a synthetic explicitly trusted signer and revocation. Unit tests cover malformed configuration, an untrusted key and tampered bytes.

`npm run verify` and `npm run verify:release-evidence` passed locally with disposable services. Generated verification logs were excluded from this change to keep unrelated evidence intact.

## Remaining operational decisions

No production trust list, signing key, insurer access or external delivery was configured or tested. Obtain the authorised signer fingerprint and approved external-sharing policy before enabling sharing in an operational environment. This change does not establish insurer trust or Finance approval by itself.
