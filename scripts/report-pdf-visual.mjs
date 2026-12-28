import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Opt in only for synthetic browser fixtures.
export async function saveReportVisuals(pdf, directory, name) {
  if (process.env.VMMS_REPORT_VISUALS !== '1') return;
  assert(/^[a-z0-9-]+$/.test(name));
  await mkdir(directory, { recursive: true });
  const path = resolve(directory, name + '.pdf');
  await writeFile(path, pdf);
  const info = spawnSync('pdfinfo', [path], { encoding: 'utf8' });
  assert.equal(info.status, 0, info.stderr || info.error?.message);
  const pages = Number(info.stdout.match(/^Pages:\s+(\d+)$/m)?.[1]);
  assert(pages > 0, 'PDF must contain at least one page');
  for (const [label, page] of [['first', 1], ['last', pages]]) {
    const render = spawnSync('pdftoppm', ['-f', String(page), '-l', String(page), '-singlefile', '-png', '-scale-to', '1400', path, resolve(directory, name + '-' + label)], { encoding: 'utf8' });
    assert.equal(render.status, 0, render.stderr || render.error?.message);
  }
}
