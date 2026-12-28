import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { createSignedEvReport, createSignedPostRepairReport, type EvReportSnapshot } from '../src/ev-report-document.js';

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
    assert(report.pdf.includes(Buffer.from('/Subtype /Image')), 'Assessment must embed the approved logo.');
    assert.equal(report.sha256,createHash('sha256').update(report.pdf).digest('hex'));
    assert.ok(verify(null,report.pdf,publicKey,report.signature));
    assert.equal(verify(null,Buffer.concat([report.pdf,Buffer.from('changed')]),publicKey,report.signature),false);
    const postRepair=await createSignedPostRepairReport({
      caseId:snapshot.caseId,revision:1,assessmentRevision:2,issuedAt:snapshot.issuedAt,
      workOrderReference:'TEST-001',releaseId:'synthetic-release',releaseReason:'Synthetic release record',
      releasedAt:snapshot.issuedAt,releasedBy:'Test Lead',reviewedBy:'Test Reviewer',
      inspectionId:'synthetic-inspection',evidenceIds:['synthetic-evidence'],verificationSummary:'Synthetic verification summary',
      insurerDecisionId:'synthetic-insurer-decision',
    });
    assert.equal(postRepair.pdf.subarray(0,5).toString(),'%PDF-');
    assert(postRepair.pdf.includes(Buffer.from('/Subtype /Image')), 'Post-repair report must embed the approved logo.');
    assert.ok(verify(null,postRepair.pdf,publicKey,postRepair.signature));
    if(process.env.VMMS_REPORT_VISUALS==='1') {
      const directory=new URL('../../../docs/verification/report-visual-review-2026-12-27/',import.meta.url);
      await mkdir(directory,{recursive:true});
      await writeFile(new URL('ev-assessment.pdf',directory),report.pdf);
      await writeFile(new URL('ev-post-repair.pdf',directory),postRepair.pdf);
    }
  } finally {
    if(previous===undefined) delete process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM;
    else process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM=previous;
  }
});
