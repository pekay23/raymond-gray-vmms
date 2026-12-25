import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateJobContribution } from '../src/vehicle-billing-costs.js';
const source='00000000-0000-4000-8000-000000000001';
const line={id:'00000000-0000-4000-8000-000000000002',sourceId:source,category:'partner-facility' as const,amountMinor:'65000'};
test('partner cost reduces recognised RG job contribution once',()=>{
 const input={currency:'GHS',recognisedRevenueMinor:'100000',directCosts:[line]};
 assert.equal(calculateJobContribution(input).contributionMinor,'35000');
 assert.throws(()=>calculateJobContribution({...input,directCosts:[line,{...line,id:'00000000-0000-4000-8000-000000000003'}]}));
});
test('a loss is shown without turning it into a negative customer charge',()=>{
 const result=calculateJobContribution({currency:'GHS',recognisedRevenueMinor:'0',directCosts:[line]});
 assert.equal(result.loss,true);
 assert.equal(result.contributionMinor,'-65000');
});
