import { reportBrandPng } from './report-brand-image.js';

export function drawReportBrand(doc: PDFKit.PDFDocument) {
  doc.image(reportBrandPng, 48, 42, { width: 132 });
  doc.x = 48;
  doc.y = 91;
}

export function drawReportWebsite(doc: PDFKit.PDFDocument) {
  const label = 'raymond-gray.org';
  doc.text(label, doc.page.width - 48 - doc.widthOfString(label), doc.page.height - 35, {
    lineBreak: false, link: 'https://raymond-gray.org',
  });
}
