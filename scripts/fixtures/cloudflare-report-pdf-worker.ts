import {createSignedEvReport, createSignedPostRepairReport, type EvReportSnapshot} from '../../apps/api/src/ev-report-document.js';
const snapshot:EvReportSnapshot={
  caseId:'11111111-1111-4111-8111-111111111111',revision:2,issuedAt:'2026-12-24T10:00:00.000Z',
  workOrderReference:'TEST-001',vehicle:{make:'Example',model:'EV',vin:'TEST-VIN',registration:'TEST-1',mileageKm:12000},
  assessor:{id:'assessor',name:'Test Assessor'},reviewer:{id:'reviewer',name:'Test Reviewer'},
  content:{templateRevisionId:'22222222-2222-4222-8222-222222222222',vehicleCategory:'BEV',
    incidentSummary:'Synthetic incident',oemReference:'Fixture OEM revision',
    checks:[{code:'fixture',group:'initial-safety',result:'satisfactory',notes:'Synthetic check',evidenceIds:[]}],
    safetyHoldOpen:false,technicalRecommendation:'repairable',economicStatus:'not-evaluated',limitations:[],
    reportDetails:{assessmentDate:'2026-12-24',location:'Fixture site',safetyPrecautions:'Recorded by assessor',
      recoveryStorageRestrictions:'None recorded',isolationStatus:'Recorded by authorised assessor',
      preExistingDamage:'None recorded',priorRepairs:'Unknown',batteryConfiguration:'Unknown',
      instrumentReferences:[],componentDispositions:[],costScenarios:[],valuation:null}},
};

import {renderVehicleFinancialDocument} from '../../apps/api/src/vehicle-financial-documents.js';

const financial={number:'TEST-001',invoiceNumber:'TEST-001',issuedAt:'2026-12-27T10:00:00Z',
  legalName:'Synthetic Raymond Gray entity',legalAddress:'Synthetic address',registrationReference:'TEST-REG',
  billingName:'Synthetic payer',billingAddress:'Synthetic billing address',currency:'GHS',precision:2,
  totalMinor:'12500',netMinor:'12500',taxes:[],terms:'Synthetic terms',
  lines:[{description:'Synthetic service',amountMinor:'12500'}]};
export default {async fetch(request:Request) {
  const kind=new URL(request.url).pathname.slice(1);
  if(kind==='assessment'||kind==='post-repair') {
    const report=kind==='assessment'?await createSignedEvReport(snapshot):await createSignedPostRepairReport({
      caseId:snapshot.caseId,revision:1,assessmentRevision:2,issuedAt:snapshot.issuedAt,
      workOrderReference:'TEST-001',releaseId:'synthetic-release',releaseReason:'Synthetic release record',
      releasedAt:snapshot.issuedAt,releasedBy:'Test Lead',reviewedBy:'Test Reviewer',
      inspectionId:'synthetic-inspection',evidenceIds:['synthetic-evidence'],
      verificationSummary:'Synthetic verification summary',insurerDecisionId:'synthetic-insurer-decision',
    });
    return new Response(new Uint8Array(report.pdf),{headers:{'content-type':'application/pdf',
      'x-fixture-signature':report.signature.toString('base64'),'x-fixture-sha256':report.sha256}});
  }
  if(kind==='invoice'||kind==='receipt') {
    const pdf=await renderVehicleFinancialDocument({...financial,kind,...(kind==='receipt'?
      {number:'TEST-R01',lines:[],receiptIssuedAt:'2026-12-27T10:00:00Z'}:{})});
    return new Response(new Uint8Array(pdf),{headers:{'content-type':'application/pdf'}});
  }
  return new Response('Not found',{status:404});
}};
