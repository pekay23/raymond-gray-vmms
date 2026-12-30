import assert from "node:assert/strict";
import { test } from "node:test";
import { hvEvidenceBlocker } from "./hv-evidence-readiness";

test("HV decisions require both the evidence service and accepted evidence", () => {
  assert.match(hvEvidenceBlocker(false, 2) ?? "", /unavailable/);
  assert.match(hvEvidenceBlocker(true, 0) ?? "", /No accepted evidence/);
  assert.equal(hvEvidenceBlocker(true, 1), null);
});
