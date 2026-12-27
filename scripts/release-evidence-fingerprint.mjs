import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

const excluded = new Set(['node_modules', 'dist', 'coverage', 'test-results', 'playwright-report']);
const sourceExtension = /\.(ts|tsx|mjs|js|cjs|py|sql|json|jsonc|yaml|yml|toml|sh|css|html|svg|png|jpg|jpeg|webp|avif|gif|ico|woff|woff2)$/i;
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
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

export function candidateDigest(sourceHashes) {
  return hash(JSON.stringify(sourceHashes));
}
