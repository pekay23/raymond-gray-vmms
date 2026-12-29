import assert from "node:assert/strict";
import test from "node:test";
import { dispatchBlockers } from "./g2-dispatch-readiness";

test("dispatch requires a known policy and accepted evidence", () => {
  assert.deepEqual(dispatchBlockers({ requirements: { highVoltage: false }, acceptedEvidenceCount: 1, evidenceAvailable: true }), []);
  const missing = dispatchBlockers({ requirements: null, acceptedEvidenceCount: 0, evidenceAvailable: false });
  assert.equal(missing.length, 2);
  assert.match(missing[0]!, /technical requirements are unavailable/);
  assert.match(missing[1]!, /upload is unavailable/);
});

test("high-voltage work remains blocked even with accepted evidence", () => {
  const blockers = dispatchBlockers({ requirements: { highVoltage: true }, acceptedEvidenceCount: 1, evidenceAvailable: true });
  assert.equal(blockers.length, 1);
  assert.match(blockers[0]!, /independently issued permit/);
});

test("available uploads direct staff to attach accepted evidence", () => {
  assert.match(dispatchBlockers({ requirements: { highVoltage: false }, acceptedEvidenceCount: 0, evidenceAvailable: true })[0]!, /Attach accepted/);
});

test("an issued permit removes only the HV blocker", () => {
  assert.deepEqual(dispatchBlockers({requirements:{highVoltage:true},acceptedEvidenceCount:1,evidenceAvailable:true,hvPermitReady:true}),[]);
  assert.equal(dispatchBlockers({requirements:{highVoltage:true},acceptedEvidenceCount:0,evidenceAvailable:true,hvPermitReady:true}).length,1);
});
