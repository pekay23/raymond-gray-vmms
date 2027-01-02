import assert from 'node:assert/strict';
import test from 'node:test';
import { projectWorkshopGateGuidance } from '../src/workshop.js';

const base={
  intakeFacts:[],
  openHoldCount:0,
  currentWorkPlan:false,
  currentSupervisorHandoff:false,
  latestScopeResponses:[],
};

test('observations are guidance only and superseded facts do not count',()=>{
  const gates=projectWorkshopGateGuidance({...base,intakeFacts:[
    {id:'old',supersedesFactId:null,fact:{kind:'custody-observation'}},
    {id:'new',supersedesFactId:'old',fact:{kind:'custody-observation'}},
    {id:'condition',supersedesFactId:null,fact:{kind:'condition-observation'}},
    {id:'correction',supersedesFactId:'condition',fact:{kind:'damage-observation'}},
  ]});
  assert.deepEqual(gates.map(g=>g.code),['G1','G2','G3','G4','G5']);
  assert.ok(gates.every(g=>g.state==='pending'));
  assert.match(gates[0]!.missing[0]!,/Verify custody/);
  assert.match(gates[0]!.missing[1]!,/Record condition/);
});

test('diagnostic consent never implies repair approval or technical authority',()=>{
  const gates=projectWorkshopGateGuidance({...base,latestScopeResponses:[{kind:'diagnosis',decision:'approved'}]});
  assert.match(gates[1]!.missing[0]!,/separate effective technical authorisation/);
  assert.match(gates[1]!.missing[1]!,/Record repair approval/);
  assert.equal(gates[1]!.state,'pending');
});

test('declined repair and open holds direct staff to permissible next steps',()=>{
  const gates=projectWorkshopGateGuidance({...base,openHoldCount:2,currentWorkPlan:true,
    currentSupervisorHandoff:true,latestScopeResponses:[{kind:'repair',decision:'declined'}]});
  assert.match(gates[1]!.missing[1]!,/declined/);
  assert.ok(!gates[2]!.missing.some(x=>x.includes('Prepare a current work plan')));
  assert.match(gates[3]!.missing[0]!,/2 open safety holds/);
  assert.ok(gates.every(g=>g.state==='pending'));
});

test('closeout gates require current decisions and never clear through an open hold',()=>{
  const signed={...base,currentTechnicalCompletion:true,currentTechnicalRelease:true,currentCommercialHandover:true};
  const complete=projectWorkshopGateGuidance(signed);
  assert.deepEqual(complete.slice(2).map(g=>[g.state,g.missing]),[['complete',[]],['complete',[]],['complete',[]]]);
  const held=projectWorkshopGateGuidance({...signed,openHoldCount:1});
  assert.ok(held.slice(2).every(g=>g.state==='pending'));
  const noRelease=projectWorkshopGateGuidance({...base,currentCommercialHandover:true});
  assert.equal(noRelease[4]!.state,'pending','A handover alone cannot establish current release.');
  const stale=projectWorkshopGateGuidance(base);
  assert.ok(stale.slice(2).every(g=>g.state==='pending'));
});

test('historical decisions explain why reopened work remains pending',()=>{
  const gates=projectWorkshopGateGuidance({...base,priorTechnicalCompletion:true,priorTechnicalRelease:true,
    priorCommercialHandover:true,openHoldCount:1});
  assert.match(gates[2]!.missing.join(' '),/earlier technical completion/);
  assert.match(gates[3]!.missing.join(' '),/earlier technical release/);
  assert.match(gates[4]!.missing.join(' '),/earlier handover/);
  assert.ok(gates.slice(2).every(g=>g.state==='pending'));
});
