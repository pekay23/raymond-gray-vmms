import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { createSignedEvReport, type EvReportSnapshot } from '../src/ev-report-document.js';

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

test('issued report is a PDF signed by the configured Ed25519 key',async()=>{
  const previous=process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM;
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM=privateKey.export({format:'pem',type:'pkcs8'}).toString();
  try {
    const report=await createSignedEvReport(snapshot);
    assert.equal(report.pdf.subarray(0,5).toString(),'%PDF-');
    assert.equal(report.sha256,createHash('sha256').update(report.pdf).digest('hex'));
    assert.ok(verify(null,report.pdf,publicKey,report.signature));
    assert.equal(verify(null,Buffer.concat([report.pdf,Buffer.from('changed')]),publicKey,report.signature),false);
  } finally {
    if(previous===undefined) delete process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM;
    else process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM=previous;
  }
});
