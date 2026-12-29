import { gunzipSync } from 'node:zlib';
import { reportFontGzip } from './report-font-data.js';

let font: Buffer | undefined;

/** Embedded so PDF rendering also works in Workers without a filesystem. */
export function reportFont(): Buffer {
  return font ??= gunzipSync(Buffer.from(reportFontGzip, 'base64'));
}
