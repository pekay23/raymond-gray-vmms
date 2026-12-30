import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

const excluded = new Set(['node_modules', 'dist', 'coverage', 'test-results', 'playwright-report']);
const sourceExtension = /\.(ts|tsx|mjs|js|cjs|py|sql|json|jsonc|yaml|yml|toml|sh|css|html|svg|png|jpg|jpeg|webp|avif|gif|ico|woff|woff2|md|tsv|docx)$/i;
const rootFiles = ['package.json', 'bun.lock', 'tsconfig.base.json', 'compose.yaml', 'vercel.json'];
const hash = value => createHash('sha256').update(value).digest('hex');

/** Hash source and build configuration without reading environment files. */
export async function fingerprintCandidate(root) {
  const files = [];
  async function add(path) {
    files.push([relative(root, path).replaceAll('\\', '/'), hash(await readFile(path))]);
  }
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || excluded.has(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && sourceExtension.test(entry.name)) await add(path);
    }
  }
  for (const name of rootFiles) {
    try { await add(join(root, name)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const directory of ['apps', 'scripts']) await walk(join(root, directory));
  for (const directory of ['api', 'patches', '.github/workflows']) {
    try { await walk(join(root, directory)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // Bind the release to its approved scope and traceability inputs. Verification
  // outputs are deliberately outside these directories to avoid self-reference.
  try { await add(join(root, 'docs/README.md')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const directory of ['docs/architecture', 'docs/decisions', 'docs/delivery',
    'docs/requirements', 'docs/sources', 'docs/discovery']) {
    try { await walk(join(root, directory)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

export function candidateDigest(sourceHashes) {
  return hash(JSON.stringify(sourceHashes));
}

export function evidenceLogDigest(content) {
  return hash(content);
}

/** Keep local paths and connection credentials out of shared release evidence. */
export function sanitizeEvidenceLog(content, root, home) {
  let cleaned = stripVTControlCharacters(content).replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '');
  for (const [path, label] of [[root.replace(/[\\/]+$/, ''), '[workspace]'], [home, '[home]']]) {
    if (path) cleaned = cleaned.replaceAll(path, label);
  }
  return cleaned.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database URL]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [redacted]')
    .replace(/(^[^\S\r\n]*-\s*(?:cookie|set-cookie|x-csrftoken|authorization):)[^\r\n]*/gim, '$1 [redacted]');
}
