import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { renderVehicleFinancialDocument } from '../src/vehicle-financial-documents.js';

test('synthetic invoice and receipt templates produce branded PDFs', async () => {
  const common = {
    number:'TEST-001', invoiceNumber:'TEST-001', issuedAt:'2026-12-27T10:00:00Z',
    legalName:'Synthetic Raymond Gray entity', legalAddress:'Synthetic address',
    registrationReference:'TEST-REG', billingName:'Synthetic payer', billingAddress:'Synthetic billing address',
    currency:'GHS', precision:2, totalMinor:'12500', netMinor:'12500',
    taxes:[], terms:'Synthetic terms', lines:[{description:'Synthetic service',amountMinor:'12500'}],
  };
  for (const kind of ['invoice','receipt'] as const) {
    const pdf=await renderVehicleFinancialDocument({...common,kind, ...(kind==='receipt'?{number:'TEST-R01',lines:[],
      receiptIssuedAt:'2026-12-27T10:00:00Z'}: {})});
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    assert(pdf.includes(Buffer.from('/Subtype /Image')), 'PDF must embed the approved logo');
    assert(pdf.includes(Buffer.from('https://raymond-gray.org')), 'PDF must link to the company website');
    assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length, 1, 'Short documents must remain on one page');
    if(process.env.VMMS_REPORT_VISUALS==='1') {
      const directory=new URL('../../../docs/verification/report-visual-review-2026-12-27/',import.meta.url);
      await mkdir(directory,{recursive:true});
      await writeFile(new URL('vehicle-'+kind+'.pdf',directory),pdf);
    }
  }
});
