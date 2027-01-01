#!/usr/bin/env bash
set -euo pipefail

test "${VMMS_UI_PROOF_CONFIRM_SHA:?}" = "${GITHUB_SHA:?}"
case "${VMMS_UI_PROOF_OPERATION:?}" in
  disable|retire) exit 0 ;;
  bootstrap|enable|recover-partial) ;;
  *) echo 'Unexpected staging operation' >&2; exit 1 ;;
esac

runs=$(gh run list --workflow vmms-current-verification.yml \
  --branch codex/staff-ui-bootstrap-recovery-review --limit 100 \
  --json databaseId,headSha,status,conclusion,event)
ids=$(echo "$runs" | jq -r --arg sha "$GITHUB_SHA" \
  '.[] | select(.headSha==$sha and .status=="completed" and .conclusion=="success" and .event=="workflow_dispatch") | .databaseId')
for id in $ids; do
  if gh run view "$id" --json jobs | jq -e \
    '.jobs | any(.name=="verify" and .conclusion=="success")' >/dev/null; then
    exit 0
  fi
done
echo 'Successful exact-SHA credential-free verification required' >&2
exit 1
