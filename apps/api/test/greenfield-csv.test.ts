import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvHeader,csvKinds,csvPreviewWithDigests,parseCsv,previewCsv } from '../src/greenfield-csv.js';

test('CSV templates, quoting and validation are deterministic and reject unsafe cells',()=>{
 assert.equal(csvKinds.length,6);
 assert.deepEqual(parseCsv('\uFEFFa,b\r\n"one, two","line 1\nline ""2"""\r\n'),[['a','b'],['one, two','line 1\nline "2"']]);
 const head=csvHeader('parties'),rows=csvPreviewWithDigests('parties',head+'\nP1,person,Example,+233555000001,example@example.invalid,AB\nP1,person,Duplicate,,,\nP2,person,=1+1,,,\n');
 assert.equal(rows[0]?.valid,true);assert.equal(rows[0]?.digest?.length,64);
 assert.equal(rows[1]?.valid,false);assert.equal(rows[2]?.valid,false);
 assert.throws(()=>parseCsv('a,"unterminated'));
 assert.throws(()=>csvPreviewWithDigests('parties','wrong,header\n'));
});

test('payroll max-total CSV supports new explicit values and stable legacy/default retry fingerprints',()=>{
 const header=csvHeader('payroll-policies');
 const oldHeader=header.replace(',technician_max_total_minor,manager_max_total_minor','');
 const oldLine='DEMO-LEGACY,mobile-collective,GHS,2026-01-01,,100,200,excluded,150000,400000,,,Fictional example';
 const old=csvPreviewWithDigests('payroll-policies',oldHeader+'\n'+oldLine)[0]!;
 const blanks=csvPreviewWithDigests('payroll-policies',header+'\n'+oldLine+',,')[0]!;
 assert.equal(old.valid,true);assert.equal(blanks.valid,true);assert.equal(old.digest,blanks.digest);
 assert.deepEqual(previewCsv('payroll-policies',oldHeader+'\n'+oldLine)[0]?.values,previewCsv('payroll-policies',header+'\n'+oldLine+',,')[0]?.values);
 const row='DEMO-MAX,workshop,GHS,2026-01-01,,100,200,excluded,150000,400000,1500000,2000000,Fictional example';
 const explicit=csvPreviewWithDigests('payroll-policies',header+'\n'+row+',500000,3000000')[0]!;
 assert.equal(explicit.valid,true);
 const values=previewCsv('payroll-policies',header+'\n'+row+',500000,3000000')[0]?.values as Record<string,unknown>;
 assert.equal(values.technician_max_total_minor,'500000');
 assert.equal(values.manager_max_total_minor,'3000000');
 for(const values of [',149999,3000000',',550001,3000000',',500000,3500001'])
  assert.equal(csvPreviewWithDigests('payroll-policies',header+'\n'+row+values)[0]?.valid,false);
 assert.equal(csvPreviewWithDigests('payroll-policies',header+'\n'+oldLine+',500000,3000000')[0]?.valid,false);
 assert.throws(()=>csvPreviewWithDigests('payroll-policies',oldHeader+',technician_max_total_minor'+'\n'+oldLine+',500000'));
});

test('documented templates and fictional examples match the live CSV contract',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {csvKinds}=await import('../src/greenfield-csv.js');
 const dir=new URL('../../../docs/import/greenfield/v1/',import.meta.url);
 for(const kind of csvKinds){
  const template=await readFile(new URL(kind+'.csv',dir),'utf8');
  assert.equal(template.trim(),csvHeader(kind));
  const example=await readFile(new URL('examples/'+kind+'.csv',dir),'utf8');
  const rows=csvPreviewWithDigests(kind,example);
  assert.equal(rows.length,1);
  assert.equal(rows[0]?.valid,true,kind+' '+rows[0]?.errors.join(' '));
 }
});
