# VMMS sign-in reauthentication

Production Worker diagnostics after the reported failure showed
`VMMS OIDC callback rejected exchange mfa`. The signed ID token did not
meet the existing MFA assurance check. The callback remained fail-closed.

VMMS now requests OIDC `prompt=login` alongside the existing MFA class and
maximum age. The provider supports this prompt and directs the browser to
reauthenticate. The relying party continues to require the signed MFA class
and method. This does not establish that every Auth sign-in method will
produce those claims. In particular, a provider session without a verified
second factor must still be stepped up by Auth.

The signed-token protocol tests, release guard tests, lint, typecheck and
full local verification passed. Production acceptance requires a fresh
authenticated browser journey and confirmation of a VMMS session. No
credentials, tokens, database records or security settings were changed
during diagnosis.
