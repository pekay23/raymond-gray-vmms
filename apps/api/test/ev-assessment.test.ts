import assert from 'node:assert/strict';
import test from 'node:test';
import { assessEvReportReadiness } from '../src/ev-assessment.js';

const content={
 templateRevisionId:'00000000-0000-4000-8000-000000000001',
 vehicleCategory:'BEV',incidentSummary:'Rear impact',oemReference:'OEM revision 3',
 checks:[{code:'battery-enclosure',group:'battery-hv',result:'inconclusive',notes:'Inspection incomplete',evidenceIds:[]}],
 safetyHoldOpen:true,technicalRecommendation:null,economicStatus:'not-evaluated',limitations:['Vehicle cannot be energised'],
};
test('unknown HV result and open hold block issue without implying safety',()=>{
 const readiness=assessEvReportReadiness(content);
 assert.equal(readiness.ready,false);
 assert.ok(readiness.blockers.some(item=>item.includes('safety hold')));
 assert.ok(readiness.blockers.some(item=>item.includes('Inconclusive')||item.includes('inconclusive')));
});
test('duplicate checks and missing OEM source cannot pass',()=>{
 assert.throws(()=>assessEvReportReadiness({...content,checks:[content.checks[0],content.checks[0]]}));
 assert.equal(assessEvReportReadiness({...content,safetyHoldOpen:false,technicalRecommendation:'repairable',oemReference:null,
   checks:[{...content.checks[0],result:'defect'}]}).ready,false);
});
