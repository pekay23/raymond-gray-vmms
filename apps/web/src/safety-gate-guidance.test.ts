import assert from "node:assert/strict";
import test from "node:test";
import { safetyGateGuidance } from "./safety-gate-guidance";

test("each safety gate explains its next permissible action", () => {
  for (const code of ["G1", "G2", "G3", "G4", "G5"]) assert.ok(safetyGateGuidance(code));
  assert.match(safetyGateGuidance("G2")!, /diagnostic consent separately/);
  assert.match(safetyGateGuidance("G4")!, /distinct eligible inspector/);
  assert.equal(safetyGateGuidance("unknown"), undefined);
  assert.equal(safetyGateGuidance("toString"), undefined);
});
