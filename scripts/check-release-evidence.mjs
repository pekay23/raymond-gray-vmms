import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateDigest, evidenceLogDigest, fingerprintCandidate } from './release-evidence-fingerprint.mjs';
import { verificationCommands } from './release-checks.mjs';

export function releaseEvidenceIssues(report, currentHashes, expectedChecks) {
  const issues = [];
  if (!report || typeof report !== 'object') return ['Verification report is missing or invalid.'];
  const expectedNames = expectedChecks.map(([name]) => name);
  if (report.changedDuringChecks !== false) issues.push('Source changed during checks or change status is missing.');
  const digest = candidateDigest(currentHashes);
  if (report.candidateFingerprint !== digest) issues.push('Candidate fingerprint is missing or stale.');
  if (!Array.isArray(report.sourceHashes) || candidateDigest(report.sourceHashes) !== digest)
    issues.push('Recorded source hashes do not match the current candidate.');
  const results = Array.isArray(report.results) ? report.results : [];
  const names = results.map(result => result?.name);
  for (const [name, args] of expectedChecks) {
    const matches = results.filter(result => result?.name === name);
    if (matches.length !== 1) issues.push(`Expected exactly one result for ${name}.`);
    else {
      const result = matches[0];
      if (result.exitCode !== 0) issues.push(`${name} did not pass.`);
      if (JSON.stringify(result.command) !== JSON.stringify(['npm', ...args]))
        issues.push(`${name} ran an unexpected command.`);
      if (result.evidence !== `docs/verification/checks/${name}.log`)
        issues.push(`${name} has an unexpected evidence path.`);
      if (typeof result.logSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.logSha256))
        issues.push(`${name} is missing its log digest.`);
    }
  }
  for (const name of names) if (!expectedNames.includes(name)) issues.push('Report contains an unexpected check.');
  return issues;
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const reportPath = resolve(root, 'docs/verification/checks/results.json');
  let report;
  try { report = JSON.parse(await readFile(reportPath, 'utf8')); }
  catch { console.error('Verification report is missing or invalid.'); process.exitCode = 1; return; }
  const hashes = await fingerprintCandidate(root);
  const names = verificationCommands.map(([name]) => name);
  const issues = releaseEvidenceIssues(report, hashes, verificationCommands);
  for (const name of names) {
    const path = resolve(root, 'docs/verification/checks', name + '.log');
    try {
      const content = await readFile(path);
      if (evidenceLogDigest(content) !== report.results?.find(result => result.name === name)?.logSha256)
        issues.push(`Log digest does not match for ${name}.`);
    }
    catch { issues.push(`Missing log for ${name}.`); }
  }
  if (issues.length) {
    for (const issue of issues) console.error(issue);
    process.exitCode = 1;
  } else {
    console.log('Local verification evidence matches the current candidate. Release approvals and live checks remain separate.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
