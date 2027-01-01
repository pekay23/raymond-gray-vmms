import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCatchmentAdmin,buildJourneyLegs} from './catchment-command-editors';

const id='00000000-0000-4000-8000-000000000001';
const common={evidenceId:id,reason:'Synthetic review'};
test('account verification requires an explicit Accra decision',()=>{
 const v={...common,partyId:id,vehicleId:id,registeredAddress:'Synthetic address'};
 assert.equal(buildCatchmentAdmin('accounts',v,[]),null);
 assert.equal(buildCatchmentAdmin('accounts',{...v,accraBased:'no'},[])?.accraBased,false);
});
test('membership requires distinct services, valid period and explicit limits',()=>{
 const v={...common,accountId:id,packageReference:'Synthetic package',benefitMinor:'0',allowedUses:'2',
  effectiveFrom:'2027-01-01T00:00:00Z',effectiveUntil:'2027-02-01T00:00:00Z'};
 assert.equal(buildCatchmentAdmin('memberships',v,['home','home']),null);
 assert.equal(buildCatchmentAdmin('memberships',{...v,effectiveUntil:v.effectiveFrom},['home']),null);
 assert.equal(buildCatchmentAdmin('memberships',{...v,allowedUses:''},['home']),null);
 assert.equal(buildCatchmentAdmin('memberships',v,['home'])?.allowedUses,2);
});
test('manual routes and scoped revocations reject incomplete data',()=>{
 assert.equal(buildCatchmentAdmin('manual-routes',{...common,fromLat:'0',fromLng:'0',toLat:'1',toLng:'1',metres:''},[]),null);
 assert.equal(buildCatchmentAdmin('accounts/revoke',{reason:''},[]),null);
 assert.deepEqual(buildCatchmentAdmin('accounts/revoke',{reason:'Synthetic'},[]),{reason:'Synthetic'});
});
test('journey legs require unique kinds, coordinates and evidence',()=>{
 const row={kind:'loaded',from:{lat:'0',lng:'0'},to:{lat:'1',lng:'1'},metres:'1000',source:'approved-manual',evidence:id};
 assert.equal(buildJourneyLegs([]),null);
 assert.equal(buildJourneyLegs([row,row]),null);
 assert.equal(buildJourneyLegs([{...row,from:{lat:'',lng:'0'}}]),null);
 assert.equal(buildJourneyLegs([row])?.[0]?.metres,'1000');
});
