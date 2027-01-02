import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesQualificationScope, projectWorkOrderCompletionReadiness } from '../src/work-order-completion-readiness.js';

const taskId = '00000000-0000-4000-8000-000000000001';

function task(overrides: Record<string, unknown> = {}) {
  return {
    taskId, reference: 'T01', title: 'Inspect reported concern', assigneeName: 'Synthetic technician',
    workEntryCount: 2, completedActionCount: 1, openActionCount: 0, followUpCount: 0,
    checklistOutcomeCount: 0, checklistNeedsReviewCount: 0,
    ...overrides,
  };
}

function blockerCodes(tasks: unknown[]) {
  return projectWorkOrderCompletionReadiness({
    currentWorkPlan: true, currentSupervisorHandoff: true, openHoldCount: 0, tasks,
  }).blockers.map(blocker => blocker.code);
}

test('readiness remains blocked for unconfigured G2 and sign-off even when work records have no open items', () => {
  const blockers = blockerCodes([task()]);
  assert.ok(!blockers.includes('task-action-not-complete'));
  assert.ok(!blockers.includes('task-follow-up-open'));
  assert.ok(!blockers.includes('task-checklist-review-required'));
  assert.ok(blockers.includes('effective-g2-scope-unavailable'));
  assert.ok(blockers.includes('effective-task-instructions-unavailable'));
  assert.ok(blockers.includes('authority-validation-unavailable'));
});

test('readiness identifies partial actions, outstanding follow-ups and checklist outcomes awaiting review by task', () => {
  const result = projectWorkOrderCompletionReadiness({
    currentWorkPlan: true, currentSupervisorHandoff: true, openHoldCount: 0,
    tasks: [task({ openActionCount: 2, followUpCount: 1, checklistNeedsReviewCount: 3 })],
    declarationStatuses:{[taskId]:'complete'},
  });
  const blockers = result.blockers.filter(blocker => blocker.taskId === taskId);
  assert.deepEqual(blockers.map(blocker => blocker.code), [
    'task-action-not-complete', 'task-follow-up-open', 'task-checklist-review-required',
  ]);
  assert.match(blockers[0]!.message, /2 action records marked partial or blocked/);
  assert.match(blockers[1]!.message, /1 open follow-up item/);
  assert.match(blockers[2]!.message, /3 checklist outcomes awaiting a separate review/);
  assert.equal(result.state, 'blocked');
});

test('readiness reports all task-specific issues without losing assignment and work-record blockers', () => {
  const secondTaskId = '00000000-0000-4000-8000-000000000002';
  const result = projectWorkOrderCompletionReadiness({
    currentWorkPlan: false, currentSupervisorHandoff: false, openHoldCount: 1,
    tasks: [
      task({ assigneeName: null, workEntryCount: 0, taskId }),
      task({ taskId: secondTaskId, openActionCount: 1, followUpCount: 2 }),
    ],
  });
  assert.deepEqual(result.blockers.filter(blocker => blocker.taskId === taskId).map(blocker => blocker.code), [
    'task-assignment-required',
  ]);
  assert.deepEqual(result.blockers.filter(blocker => blocker.taskId === secondTaskId).map(blocker => blocker.code), [
    'task-declaration-required', 'task-action-not-complete', 'task-follow-up-open',
  ]);
  assert.ok(result.blockers.some(blocker => blocker.code === 'current-work-plan-required'));
  assert.ok(result.blockers.some(blocker => blocker.code === 'supervisor-handoff-required'));
  assert.ok(result.blockers.some(blocker => blocker.code === 'open-hold'));
});

test('policy evidence and controlled revisions are independent of assignment and consent',()=>{
  const base={currentWorkPlan:true,currentSupervisorHandoff:true,openHoldCount:0,tasks:[task()],declarationStatuses:{[taskId]:'complete'}};
  for(const policy of [{effective:false,evidence:true},{effective:true,evidence:false}]){
    const result=projectWorkOrderCompletionReadiness({...base,policy,missingQualifications:[taskId]});
    const instruction=result.blockers.find(b=>b.code==='effective-task-instructions-unavailable');
    assert.match(instruction!.message,policy.effective?/evidence/:/schedule/);
    assert.ok(result.blockers.some(b=>b.taskId===taskId && b.code==='authority-validation-unavailable'));
  }
  const result=projectWorkOrderCompletionReadiness({...base,policy:{effective:true,evidence:true},
    missingQualifications:[],effectiveG2:true,supervisorGrantCurrent:true});
  assert.equal(result.state,'ready-for-review');
  assert.deepEqual(result.blockers,[]);
});

test('scoped readiness binds the service class and omits private qualification fields',async()=>{
  const {readWorkOrderCompletionReadiness}=await import('../src/work-order-completion-readiness.js');
  const scope={organisationId:'org',siteId:'site',actorId:'actor'};
  for(const [kind,expected] of [['repair-maintenance','repair'],['psai','inspection'],['service-centre-pdi','inspection'],
    ['routine-maintenance','routine-service'],['ev-assessment','ev-assessment'],['unknown',null]] as const){
    const client={query:async(sql:string,args:unknown[])=>{
      if(sql.includes('FROM public.service_requests'))return {rows:[{id:'request'}],rowCount:1};
      if(sql.includes('FROM public.work_order_g2_decisions d'))return {rows:[],rowCount:0};
      if(sql.includes('work_order_supervisor_handoffs')){
        assert.deepEqual(args,['org','site','order','plan','EV','supervisor']);
        return {rows:[{authorised:true}]};
      }
      if(sql.includes('vehicle_technical_policy_packages')){
        assert.deepEqual(args,['org','site',expected]);
        return {rows:expected?[{code:'QUAL',effective:true,evidence:true}]:[]};
      }
      assert.deepEqual(args,['org','site','order','plan',expected?'QUAL':null]);
      return {rows:[{...task(),qualified:false,declarationStatus:'complete'}]};
    }};
    const result=await readWorkOrderCompletionReadiness(client as unknown as import('pg').PoolClient,
      scope,'order',kind,'plan',true,1,{powertrain:'EV',model:'Example'},'supervisor');
    assert.ok(result.blockers.some(b=>b.code==='open-hold'));
    assert.equal(result.blockers.some(b=>b.taskId===taskId),!!expected);
    assert.equal(result.blockers.some(b=>b.code==='effective-task-instructions-unavailable'),!expected);
    assert.deepEqual(result.tasks,[task()]);
  }
});

test('qualification coverage requires exact vehicle and task scope without unresolved restrictions',()=>{
  const vehicle={powertrain:'EV',model:'Example'};
  const scope={powertrains:['EV'],models:['Example'],classes:['repair'],restrictions:[]};
  assert.equal(matchesQualificationScope(scope,vehicle,'repair'),true);
  for(const change of [{powertrains:[]},{powertrains:['ICE']},{models:[]},{models:['Other']},
    {classes:[]},{classes:['diagnostic']},{restrictions:['supervision']},{restrictions:null}])
    assert.equal(matchesQualificationScope({...scope,...change},vehicle,'repair'),false);
  assert.equal(matchesQualificationScope(null,vehicle,'repair'),false);
  assert.equal(matchesQualificationScope(scope,{...vehicle,model:null},'repair'),false);
  assert.equal(matchesQualificationScope(scope,{...vehicle,powertrain:null},'repair'),false);
  assert.equal(matchesQualificationScope(scope,vehicle,null),false);
});

test('a current handoff alone cannot establish supervisor authority or clear G2',()=>{
  for(const grant of [true,false]){
    const view=projectWorkOrderCompletionReadiness({currentWorkPlan:true,currentSupervisorHandoff:true,
      supervisorGrantCurrent:grant,tasks:[],openHoldCount:0});
    assert.equal(view.blockers.some(b=>b.message.includes('assigned Supervisor')), !grant);
    assert.ok(view.blockers.some(b=>b.code==='effective-g2-scope-unavailable'));
    assert.equal(view.state,'blocked');
  }
});

test('review readiness never substitutes for G2, policy, qualification or supervisor authority',()=>{
  const base={currentWorkPlan:true,currentSupervisorHandoff:true,openHoldCount:0,tasks:[task()],
    declarationStatuses:{[taskId]:'complete'},policy:{effective:true,evidence:true},
    missingQualifications:[],effectiveG2:true,supervisorGrantCurrent:true};
  assert.equal(projectWorkOrderCompletionReadiness(base).state,'ready-for-review');
  const cases: [Partial<Parameters<typeof projectWorkOrderCompletionReadiness>[0]>,string][] = [
    [{effectiveG2:false},'effective-g2-scope-unavailable'],
    [{policy:null},'effective-task-instructions-unavailable'],
    [{missingQualifications:[taskId]},'authority-validation-unavailable'],
    [{supervisorGrantCurrent:false},'authority-validation-unavailable'],
    [{openHoldCount:1},'open-hold'],
    [{tasks:[]},'task-assignment-required'],
  ];
  for(const [change,code] of cases){
    const result=projectWorkOrderCompletionReadiness({...base,...change});
    assert.equal(result.state,'blocked');
    assert.ok(result.blockers.some(b=>b.code===code));
  }
});

test('only a current complete technician declaration clears the task declaration blocker',()=>{
  const base={currentWorkPlan:true,currentSupervisorHandoff:true,openHoldCount:0,tasks:[task()]};
  for(const [status,message] of [['missing',/needs.*declaration/],['stale',/older work records/],['incomplete',/incomplete or blocked/]] as const){
    const result=projectWorkOrderCompletionReadiness({...base,declarationStatuses:{[taskId]:status}});
    assert.match(result.blockers.find(b=>b.code==='task-declaration-required')!.message,message);
    assert.equal(result.state,'blocked');
  }
  const result=projectWorkOrderCompletionReadiness({...base,declarationStatuses:{[taskId]:'complete'}});
  assert.ok(!result.blockers.some(b=>b.code==='task-declaration-required'));
  assert.equal(result.state,'blocked'); // Other prerequisites remain unverified.
});
