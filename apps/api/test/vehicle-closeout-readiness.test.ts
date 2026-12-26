import assert from 'node:assert/strict';
import test from 'node:test';
import { assessVehicleCloseout } from '../src/vehicle-closeout-readiness.js';

const ready={effectiveInstruction:true,taskEvidenceAccepted:true,performerQualificationCurrent:true,
 supervisorGrantCurrent:true,supervisorSignoffCurrent:true,requiredIndependentInspection:true,
 independentInspectorDistinct:true,inspectorGrantCurrent:true,inspectionPassed:true,
 inspectionEvidenceAccepted:true,releaseGrantCurrent:true,openSafetyHolds:0,failedTests:0,unresolvedRisks:0};

test('independent inspection, safety hold and grant each block release',()=>{
 assert.equal(assessVehicleCloseout(ready).ready,true);
 const blocked=assessVehicleCloseout({...ready,independentInspectorDistinct:false,openSafetyHolds:1,releaseGrantCurrent:false});
 assert.equal(blocked.ready,false);
 assert.deepEqual(blocked.blockers,['independent-inspector-required','release-grant-required','safety-hold-open']);
});

test('missing instruction and failed tests block release even after supervisor signoff',()=>{
 const blocked=assessVehicleCloseout({...ready,effectiveInstruction:false,failedTests:1});
 assert.deepEqual(blocked.blockers,['effective-instruction-required','test-failed']);
});
