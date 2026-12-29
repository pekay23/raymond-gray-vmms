import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateHvPermit } from '../src/hv-permit-evaluation.js';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const rev = (n: number) => ({ id: id(n), revision: 1 });
const person = (n: number) => ({
  staffId: id(n), grant: rev(n + 20), qualification: rev(n + 40),
  active: true, grantCurrent: true, qualificationCurrent: true, scopeCovered: true,
});
function fixture() {
  const basis = {
    organisationId: id(1), siteId: id(2), workOrderId: id(3), taskId: id(4),
    scope: rev(5), assignment: rev(6), instruction: rev(7), policy: rev(8),
  };
  return {
    now: 150, currentBasis: structuredClone(basis), policyApproved: true,
    instructionEffective: true, classificationConfirmed: true, equipmentCurrent: true,
    emergencyCoverCurrent: true, supervisionCurrent: true, stopHoldOpen: false, maxValidityMs: 100,
    permit: { id: id(9), basis, state: 'issued', validFrom: 100, validUntil: 200,
      issuer: person(10), reviewer: person(11), supervisor: person(12),
      workers: [person(13)], evidenceIds: [id(14)] },
  };
}
test('HV permit evaluation fails closed on absent or invalid server facts', () => {
  assert.deepEqual(evaluateHvPermit({}, id(13)), { allowed: false, reason: 'PERMIT_FACTS_INVALID' });
  assert.deepEqual(evaluateHvPermit(fixture(), id(13)), { allowed: true });
  assert.deepEqual(evaluateHvPermit(fixture(), id(15)), { allowed: false, reason: 'PERMIT_WORKER_REQUIRED' });
});
test('HV permit must retain its approved basis, validity, independence and current authority', () => {
  const cases: Array<[(f: ReturnType<typeof fixture>) => void, string]> = [
    [f => { f.policyApproved = false; }, 'PERMIT_POLICY_REQUIRED'],
    [f => { f.instructionEffective = false; }, 'PERMIT_POLICY_REQUIRED'],
    [f => { f.classificationConfirmed = false; }, 'PERMIT_POLICY_REQUIRED'],
    [f => { f.currentBasis.assignment.revision++; }, 'PERMIT_SCOPE_CHANGED'],
    [f => { f.currentBasis.siteId = id(99); }, 'PERMIT_SCOPE_CHANGED'],
    [f => { f.permit.state = 'suspended'; }, 'PERMIT_NOT_CURRENT'],
    [f => { f.now = 200; }, 'PERMIT_NOT_CURRENT'],
    [f => { f.now = 99; }, 'PERMIT_NOT_CURRENT'],
    [f => { f.maxValidityMs = 99; }, 'PERMIT_NOT_CURRENT'],
    [f => { f.stopHoldOpen = true; }, 'PERMIT_CONDITIONS_CHANGED'],
    [f => { f.equipmentCurrent = false; }, 'PERMIT_CONDITIONS_CHANGED'],
    [f => { f.emergencyCoverCurrent = false; }, 'PERMIT_CONDITIONS_CHANGED'],
    [f => { f.supervisionCurrent = false; }, 'PERMIT_CONDITIONS_CHANGED'],
    [f => { f.permit.reviewer = f.permit.issuer; }, 'PERMIT_INDEPENDENCE_REQUIRED'],
    [f => { f.permit.reviewer = f.permit.workers[0]!; }, 'PERMIT_INDEPENDENCE_REQUIRED'],
    [f => { f.permit.workers[0]!.qualificationCurrent = false; }, 'PERMIT_AUTHORITY_CHANGED'],
    [f => { f.permit.issuer.grantCurrent = false; }, 'PERMIT_AUTHORITY_CHANGED'],
    [f => { f.permit.supervisor.active = false; }, 'PERMIT_AUTHORITY_CHANGED'],
  ];
  for (const [change, reason] of cases) {
    const f = fixture(); change(f);
    assert.deepEqual(evaluateHvPermit(f, id(13)), { allowed: false, reason });
  }
});
