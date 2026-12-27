import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { releaseEvidenceIssues } from './check-release-evidence.mjs';
import { candidateDigest, fingerprintCandidate } from './release-evidence-fingerprint.mjs';

test('candidate fingerprint includes lockfiles and source but excludes environment and dependencies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vmms-evidence-'));
  try {
    await mkdir(join(root, 'apps', 'node_modules'), { recursive: true });
    await mkdir(join(root, 'scripts'));
    await writeFile(join(root, 'package.json'), '{}');
    await writeFile(join(root, 'bun.lock'), 'lock');
    await writeFile(join(root, 'apps', 'index.ts'), 'export const x = 1;');
    const before = await fingerprintCandidate(root);
    await writeFile(join(root, 'apps', '.env.json'), 'private');
    await writeFile(join(root, 'apps', 'node_modules', 'hidden.ts'), 'dependency');
    assert.deepEqual(await fingerprintCandidate(root), before);
    await writeFile(join(root, 'bun.lock'), 'changed');
    assert.notEqual(candidateDigest(await fingerprintCandidate(root)), candidateDigest(before));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('release evidence rejects stale, failed, missing and duplicate checks', () => {
  const hashes = [['apps/a.ts', 'hash']];
  const checks = [['typecheck', ['run', 'typecheck']]];
  const report = {
    changedDuringChecks: false, sourceHashes: hashes, candidateFingerprint: candidateDigest(hashes),
    results: [{ name: 'typecheck', command: ['npm', 'run', 'typecheck'], exitCode: 0, evidence: 'docs/verification/checks/typecheck.log' }],
  };
  assert.deepEqual(releaseEvidenceIssues(report, hashes, checks), []);
  assert.ok(releaseEvidenceIssues(report, [['apps/a.ts', 'changed']], checks).length > 0);
  assert.ok(releaseEvidenceIssues({ ...report, changedDuringChecks: true }, hashes, checks).length > 0);
  assert.ok(releaseEvidenceIssues({ ...report, results: [] }, hashes, checks).length > 0);
  assert.ok(releaseEvidenceIssues({ ...report, results: [{ ...report.results[0], exitCode: 1 }] }, hashes, checks).length > 0);
  assert.ok(releaseEvidenceIssues({ ...report, results: [{ ...report.results[0], command: ['npm', 'test'] }] }, hashes, checks).length > 0);
  assert.ok(releaseEvidenceIssues({ ...report, results: [...report.results, ...report.results] }, hashes, checks).length > 0);
});
