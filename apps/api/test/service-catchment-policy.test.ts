import assert from 'node:assert/strict';
import test from 'node:test';
import { catchmentPolicySchema,tariffSchema,classifyLocation,eligibility,calculateQuote,type CatchmentPolicy,type Tariff,type Location,type JourneyLeg } from '../src/service-catchment-policy.js';
import { createLocationProvider } from '../src/catchment-location-provider.js';

// Synthetic coordinates and amounts are test data only.
const zone:CatchmentPolicy={reference:{lat:0,lng:0},method:'radial',boundary:'review',radiusMetres:40000,
 polygon:null,boundaryToleranceMetres:50,effectiveFrom:'2020-01-01T00:00:00Z',effectiveUntil:null,operatingTerms:'Synthetic test terms'};
const loc=(lat:number):Location=>({address:'Synthetic',point:{lat,lng:0},source:'manual',capturedAt:'2026-01-01T00:00:00Z',confidence:'verified',evidence:'test'});
const tariff:Tariff={currency:'GHS',service:'recovery',vehicleClass:'test',equipmentClass:'test',payerAccountId:null,
 effectiveFrom:'2020-01-01T00:00:00Z',effectiveUntil:null,validMinutes:30,baseMinor:'10000',perKmMinor:'1000',
 legs:['base-pickup','loaded'],inboundPremium:{kind:'percent',value:'1000'},timePremiums:[],timeZone:'Africa/Accra',
 premiumBasis:'base-and-mileage',stacking:'all',extras:{test:'500'},taxBps:'1000',rounding:'half-up-minor'};
const leg=(kind:JourneyLeg['kind'],metres:string):JourneyLeg=>({kind,metres,from:{lat:0,lng:0},to:{lat:1,lng:0},source:'approved-manual',evidence:'test route'});
const price=(t=tariff,legs=[leg('base-pickup','1500'),leg('loaded','2000')])=>calculateQuote({tariff:t,legs,inbound:true,at:new Date('2026-01-01T12:00:00Z'),holiday:false,benefitMinor:'1000',benefitReference:'test benefit',extras:['test']});

test('local services and independent entitlement, inbound only exception',()=>{
 assert.equal(classifyLocation(zone,loc(0)),'inside');
 assert.equal(classifyLocation(zone,loc(1)),'outside');
 for(const kind of ['roadside','home','workplace','mobile-service','mobile-repair','recovery'] as const)
  assert.equal(eligibility({kind,pickup:'inside',destination:'inside',verifiedAccraAccount:false,destinationAgreed:false}).classification,'local');
 const input={kind:'recovery' as const,pickup:'outside' as const,destination:'inside' as const,verifiedAccraAccount:true,destinationAgreed:true};
 assert.equal(eligibility(input).classification,'inbound-exception');
 assert.equal(eligibility({...input,verifiedAccraAccount:false}).classification,'ineligible');
 assert.equal(eligibility({...input,destination:'outside'}).classification,'ineligible');
 assert.equal(eligibility({...input,pickup:'inside',destination:'outside'}).classification,'ineligible');
 assert.equal(eligibility({...input,kind:'home'}).classification,'ineligible');
});
test('ambiguous pins, boundary and road measurement require review',()=>{
 assert.equal(classifyLocation(zone,{...loc(0),point:null}),'review');
 assert.equal(classifyLocation(zone,{...loc(0),confidence:'uncertain'}),'review');
 assert.equal(classifyLocation(zone,loc(40000/6371000*180/Math.PI)),'review');
 assert.equal(classifyLocation({...zone,method:'road'},loc(0)),'review');
 assert.equal(classifyLocation({...zone,method:'road'},loc(0),40001+100),'outside');
 assert.equal(classifyLocation({...zone,method:'road',boundary:'inclusive'},loc(0),40000),'inside');
 assert.equal(classifyLocation({...zone,method:'road',boundary:'exclusive'},loc(0),40000),'outside');
 assert.equal(catchmentPolicySchema.safeParse({...zone,radiusMetres:100000}).success,false);
});
test('immutable tariff snapshot, itemised distance, premiums, benefits and tax',()=>{
 const saved=price();const changed=price({...tariff,perKmMinor:'2000'});
 assert.equal(saved.totalMinor,'15785');
 assert.notEqual(changed.totalMinor,saved.totalMinor);
 assert.deepEqual(saved.lines.map(x=>x.code),['base','leg:base-pickup','leg:loaded','premium:inbound','extra:test','benefit','tax']);
 assert.equal(saved.totalMinor,'15785');
});
test('duplicate legs, extras, premium overlap and expired tariffs fail closed',()=>{
 assert.throws(()=>price(tariff,[leg('loaded','100'),leg('loaded','100')]));
 assert.throws(()=>calculateQuote({tariff,legs:[leg('base-pickup','1'),leg('loaded','1')],inbound:true,at:new Date(),holiday:false,benefitMinor:'0',benefitReference:null,extras:['test','test']}));
 const premium={id:'weekend',days:[4],startMinute:0,endMinute:1440,holiday:false,kind:'fixed' as const,value:'100'};
 assert.throws(()=>price({...tariff,stacking:'single',timePremiums:[premium]}));
 assert.throws(()=>price({...tariff,effectiveUntil:'2021-01-01T00:00:00Z'}));
 assert.equal(tariffSchema.safeParse({...tariff,legs:['loaded','loaded']}).success,false);
});
test('location provider unavailable or ambiguous enters review; route comes from server',async()=>{
 await assert.rejects(()=>createLocationProvider({}).geocode('Synthetic'));
 const transport:typeof fetch=async(input)=>new Response(JSON.stringify(String(input).endsWith('/geocode')?{matches:[]}:{metres:1234,reference:'test'}),{status:200});
 const p=createLocationProvider({CATCHMENT_LOCATION_ORIGIN:'https://example.invalid',CATCHMENT_LOCATION_TOKEN:'synthetic'},transport);
 assert.equal((await p.geocode('Synthetic')).reviewRequired,true);
 assert.equal((await p.route({lat:0,lng:0},{lat:1,lng:0})).metres,1234);
});
