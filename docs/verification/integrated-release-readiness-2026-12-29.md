# Integrated release readiness

The candidate combines readable workspace navigation, explicit EV signer trust, and the EV revocation schema bridge. The G2 dispatch, technical scope review, review queue, HV responsibility, post-release inspection and closeout modules match the corresponding modules in PR #4. Their browser and database proofs remain part of the full verification suite.

## Release sequence

1. The separately reviewed EV 398 release must be authorised and completed first. Its migration and recovery gates remain unchanged.
2. Review the integrated candidate and its exact successful CI run. Obtain authorisation for that exact SHA and the post-398 Worker rollout.
3. The production environment must supply the exact currently active API and web version IDs as `VMMS_EXPECTED_API_VERSION` and `VMMS_EXPECTED_WEB_VERSION`. Obtain them from the verified first release. An absent or changed version stops the rollout. After explicit authorisation, the operator must also set `VMMS_INTEGRATED_RELEASE_APPROVED_SHA` to the exact reviewed commit.
4. The separately authorised `vmms-release-integrated-<full-sha>` tag invokes the guarded workflow. It checks the already-applied migration ledger and privileges, uploads inactive versions, then activates API and web in order with public smoke checks. It performs no database migrations.

The script checks active versions before rollback and will not overwrite an unrelated deployment. Operational recovery may still be necessary if an external change or a failed smoke check prevents safe rollback.

The production GitHub environment currently reports no reviewer protection rules. The SHA variable and tag are explicit operator gates, and repository/environment access must be restricted by the owner. No environment settings were changed during this review.

## Boundaries

The release does not configure signing keys or trusted signer fingerprints, approve external sharing, grant technical or Finance authority, or complete physical staff acceptance. Those require the applicable owner decisions and evidence. No production operation was performed in preparing this candidate.
