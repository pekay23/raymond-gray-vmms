import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import { ApiError } from './errors.js';
import type { EvAssessmentContent } from './ev-assessment.js';

const require=createRequire(import.meta.url);
let font:Buffer|undefined;
function reportFont() {
  return font??=readFileSync(require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf'));
}

export type EvReportSnapshot={
  caseId:string; revision:number; issuedAt:string; workOrderReference:string;
  vehicle:{make:string;model:string;vin:string;registration:string;mileageKm:number};
  assessor:{id:string;name:string}; reviewer:{id:string;name:string};
  content:EvAssessmentContent;
};

function reportSigningKey() {
  const pem=process.env.EV_REPORT_SIGNING_PRIVATE_KEY_PEM;
  if(!pem) throw new ApiError(503,'REPORT_SIGNING_UNAVAILABLE','Report signing is not configured.');
  let key:ReturnType<typeof createPrivateKey>;
  try { key=createPrivateKey(pem.replace(/\\n/g,'\n')); }
  catch { throw new ApiError(503,'REPORT_SIGNING_UNAVAILABLE','Report signing is not configured.'); }
  if(key.asymmetricKeyType!=='ed25519') throw new ApiError(503,'REPORT_SIGNING_UNAVAILABLE','An Ed25519 signing key is required.');
  const publicKey=createPublicKey(key);
  const publicKeyPem=publicKey.export({type:'spki',format:'pem'}).toString();
  const keyId=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
  return {key,keyId,publicKeyPem};
}

/** Check the stored artifact and its recorded signing key before preparing a download. */
export function verifyStoredEvReport(report:{
  pdf:Buffer;sha256:string;signature:Buffer;key_id:string;public_key_pem:string;
}) {
  try {
    const key=createPublicKey(report.public_key_pem);
    const fingerprint=createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
    if(key.asymmetricKeyType!=='ed25519' || fingerprint!==report.key_id ||
      createHash('sha256').update(report.pdf).digest('hex')!==report.sha256 ||
      !verify(null,report.pdf,key,report.signature)) throw new Error('Invalid artifact');
  } catch {
    throw new ApiError(503,'REPORT_INTEGRITY_ERROR','The report is unavailable.');
  }
}
export async function createSignedEvReport(snapshot:EvReportSnapshot) {
  const {key,keyId,publicKeyPem}=reportSigningKey();
  const details=snapshot.content.reportDetails;
  if(!details) throw new ApiError(409,'REPORT_DETAILS_REQUIRED','Assessment report details are required.');
  const doc=new PDFDocument({size:'A4',margin:48,bufferPages:true,autoFirstPage:false,
    info:{Title:'Raymond Gray EV and Hybrid Insurance Technical Assessment Report',Author:'Raymond Gray',
      CreationDate:new Date(snapshot.issuedAt)}});
  const output:Buffer[]=[];
  const completed=new Promise<Buffer>((resolve,reject)=>{
    doc.on('data',(chunk:Buffer)=>output.push(chunk));
    doc.on('end',()=>resolve(Buffer.concat(output)));
    doc.on('error',reject);
  });
  doc.addPage();
  doc.font(reportFont()).fontSize(10).fillColor('#202b34');
  const heading=(text:string)=>{doc.moveDown(.7).fillColor('#b94d48').fontSize(13).text(text).fillColor('#202b34').fontSize(10).moveDown(.25);};
  const line=(label:string,value:unknown)=>doc.text(label+': '+(value===null||value===undefined||value===''?'Not recorded':String(value))).moveDown(.2);
  doc.rect(48,42,24,5).fill('#c95b55');
  doc.moveDown(1).fillColor('#17242d').fontSize(19).text('RAYMOND GRAY').fontSize(14)
    .text('EV & Hybrid Insurance Technical Assessment Report').fontSize(10).moveDown(.6);
  line('Case',snapshot.caseId); line('Report revision',snapshot.revision); line('Issued at',snapshot.issuedAt);
  line('Work order',snapshot.workOrderReference);
  heading('Vehicle and incident');
  line('Vehicle',[snapshot.vehicle.make,snapshot.vehicle.model].join(' ')); line('VIN',snapshot.vehicle.vin);
  line('Registration',snapshot.vehicle.registration);line('Mileage (km)',snapshot.vehicle.mileageKm);
  line('Year',details.vehicleYear);line('Insurer',details.insurer);line('Claim reference',details.claimReference);
  line('Policy reference',details.policyReference);line('Payer',details.payer);line('Incident type',details.incidentType);
  line('Powertrain',snapshot.content.vehicleCategory);line('Assessment date',details.assessmentDate);
  line('Location',details.location);line('Incident',snapshot.content.incidentSummary);
  line('Pre-existing damage',details.preExistingDamage);line('Prior repairs',details.priorRepairs);
  line('Battery and drivetrain',details.batteryConfiguration);line('Manufacturer reference',snapshot.content.oemReference);
  heading('Safety and restrictions');
  line('Precautions',details.safetyPrecautions);line('Recovery and storage',details.recoveryStorageRestrictions);
  line('Isolation status',details.isolationStatus);line('Safety hold open',snapshot.content.safetyHoldOpen?'Yes':'No');
  heading('Findings by system');
  for(const check of snapshot.content.checks){
    line(check.group+' / '+check.code,check.result);line('Notes',check.notes);
    line('Evidence references',check.evidenceIds.join(', ')||'None recorded');
  }
  heading('Instruments and evidence sources');
  for(const instrument of details.instrumentReferences){
    line('Instrument',instrument.identity);line('Calibration',instrument.calibrationStatus);line('Source',instrument.source);
  }
  heading('Component disposition');
  for(const item of details.componentDispositions){
    line(item.component,item.disposition);line('Damage',item.damage);line('Justification',item.justification);
    line('OEM source',item.oemSource);line('Evidence references',item.evidenceIds.join(', '));
    line('Labour minutes',item.labourMinutes);line('Parts',item.partsReference);
    line('Lead time',item.leadTime);line('Constraints',item.constraints);
  }
  heading('Cost options');
  if(!details.costScenarios.length) line('Scenarios','Not evaluated');
  for(const scenario of details.costScenarios){
    line('Scenario',scenario.name+' ('+scenario.currency+', minor units)');
    for(const item of scenario.lines) line(item.category+' / '+item.description,item.amountMinor);
    const total=scenario.lines.reduce((sum,item)=>sum+item.amountMinor,0);
    line('Total minor units',total);
    if(details.valuation?.currency===scenario.currency && details.valuation.preLossMinor!==null)
      line('Repair cost versus pre-loss value',total+' / '+details.valuation.preLossMinor+' minor units');
    else line('Repair cost versus pre-loss value','Insufficient matching valuation inputs');
  }
  if(details.valuation){
    const value=details.valuation;
    line('Valuation currency',value.currency);line('Pre-loss minor units',value.preLossMinor);
    line('Salvage minor units',value.salvageMinor);line('Threshold',value.threshold);
    line('Valuation source',value.source);line('Valuation date',value.date);
    line('Estimated net total-loss minor units',value.preLossMinor!==null&&value.salvageMinor!==null&&value.preLossMinor>=value.salvageMinor
      ? value.preLossMinor-value.salvageMinor:null);
  }else line('Valuation','Not supplied');
  heading('Recommendation and limitations');
  line('Technical recommendation',snapshot.content.technicalRecommendation);
  line('Economic status',snapshot.content.economicStatus);
  for(const limitation of snapshot.content.limitations) line('Limitation',limitation);
  heading('Recorded sign-off');
  line('Assessment submitted by',snapshot.assessor.name+' ('+snapshot.assessor.id+')');
  line('Independent reviewer approval',snapshot.reviewer.name+' ('+snapshot.reviewer.id+')');
  line('Document signing key fingerprint',keyId);
  doc.moveDown(.4).text('The insurer retains claims settlement and total-loss authority. This report does not authorise repair or vehicle release.');
  const pages=doc.bufferedPageRange();
  for(let i=pages.start;i<pages.start+pages.count;i++){
    doc.switchToPage(i);
    doc.font(reportFont()).fontSize(8).fillColor('#65717a').text('Raymond Gray  |  Assessment '+snapshot.revision+'  |  '+(i+1)+' / '+pages.count,
      48,doc.page.height-35,{lineBreak:false});
  }
  doc.end();
  const pdf=await completed;
  if(pdf.length>8*1024*1024) throw new ApiError(409,'REPORT_TOO_LARGE','The report exceeds the supported size.');
  return {pdf,sha256:createHash('sha256').update(pdf).digest('hex'),signature:sign(null,pdf,key),keyId,publicKeyPem};
}

export async function createSignedPostRepairReport(input:{
  caseId:string;revision:number;assessmentRevision:number;issuedAt:string;workOrderReference:string;
  releaseId:string;releaseReason:string;releasedAt:string;releasedBy:string;reviewedBy:string;
  inspectionId:string|null;evidenceIds:string[];verificationSummary:string;insurerDecisionId:string;
}) {
  const {key,keyId,publicKeyPem}=reportSigningKey();
  const doc=new PDFDocument({size:'A4',margin:48,info:{Title:'Raymond Gray EV Post-repair Verification Report',
    Author:'Raymond Gray',CreationDate:new Date(input.issuedAt)}});
  const chunks:Buffer[]=[];
  const completed=new Promise<Buffer>((resolve,reject)=>{
    doc.on('data',(chunk:Buffer)=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
  });
  doc.font(reportFont()).fillColor('#17242d').fontSize(19).text('RAYMOND GRAY')
    .fontSize(14).text('EV & Hybrid Post-repair Verification Report').moveDown();
  doc.fontSize(10).fillColor('#202b34');
  const fields:Record<string,unknown>={Case:input.caseId,'Report revision':input.revision,
    'Assessment revision':input.assessmentRevision,'Issued at':input.issuedAt,'Repair work order':input.workOrderReference,
    'Technical release':input.releaseId,'Released at':input.releasedAt,'Released by':input.releasedBy,
    'Release reason':input.releaseReason,'Independent inspection':input.inspectionId??'Not recorded',
    'Insurer approval record':input.insurerDecisionId,'Verification summary':input.verificationSummary,
    'Accepted evidence references':input.evidenceIds.join(', ')||'None recorded',
    'Report issued by':input.reviewedBy,'Signing key fingerprint':keyId};
  for(const [label,value] of Object.entries(fields)) doc.moveDown(.25).text(label+': '+String(value));
  doc.moveDown().text('This report records the authorised technical release for the linked repair. Claims settlement remains with the insurer.');
  doc.end();
  const pdf=await completed;
  return {pdf,sha256:createHash('sha256').update(pdf).digest('hex'),signature:sign(null,pdf,key),keyId,publicKeyPem};
}
