#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TEST_RE = /(?:^|\/)(?:tests?|__tests__)\/.*\.(?:test|spec)\.[cm]?[jt]sx?$/;
const BASELINE_RE = /(?:baseline|ratchet|allowlist)\.(?:json|ya?ml|txt|tsv)$/i;
const COVERAGE_RE = /(?:coverage|nyc|codecov|jest|vitest).*(?:config|\.ya?ml|\.json)$|(?:\.nycrc|codecov\.yml)$/i;

function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trimEnd();
}
export function isTestFile(file) { return TEST_RE.test(file.replaceAll('\\\\', '/')); }
export function isBaselineFile(file) { return BASELINE_RE.test(path.basename(file)) || /(?:baseline|ratchet)\//i.test(file); }
export function isCoverageFile(file) { return COVERAGE_RE.test(file.replaceAll('\\\\', '/')); }

export function changedFiles(root, base, head) {
  const raw = git(root, 'diff', '--name-status', '-z', '--find-renames', `${base}...${head}`);
  const fields = raw.split('\\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i++];
    if (/^[RC]/.test(status)) {
      out.push({ status: 'D', file: fields[i++] }, { status: 'A', file: fields[i++] });
    } else out.push({ status, file: fields[i++] });
  }
  return out;
}
export function auditWorkflow(root) {
  const file = path.join(root, '.github/workflows/quality.yml');
  if (!fs.existsSync(file)) return ['BLOCKED: quality workflow missing'];
  const text = fs.readFileSync(file, 'utf8');
  const required = [
    'react-lint:', 'file-size-ratchet:', 'secrets-scan:',
    'Module boundary gate (#177)', 'Module boundary gate negative tests (#177)',
  ];
  const errors = required.filter(x => !text.includes(x)).map(x => `required gate missing: ${x}`);
  if (/^\s+continue-on-error:\s*true\s*$/m.test(text)) errors.push('continue-on-error true in quality workflow');
  return errors;
}
export function audit(root, base, head, eventPath) {
  const errors = auditWorkflow(root);
  if (!base || !head) return [...errors, 'BLOCKED: BASE_SHA and HEAD_SHA are required'];
  try { git(root, 'rev-parse', '--verify', `${base}^{commit}`); git(root, 'rev-parse', '--verify', `${head}^{commit}`); }
  catch { return [...errors, 'BLOCKED: base/head commit unavailable']; }
  if (!eventPath || !fs.existsSync(eventPath)) return [...errors, 'BLOCKED: pull_request event payload missing'];
  let event;
  try { event = JSON.parse(fs.readFileSync(eventPath, 'utf8')); } catch { return [...errors, 'BLOCKED: invalid event payload']; }
  if (!event.pull_request) return [...errors, 'BLOCKED: payload has no pull_request'];
  const labels = new Set((event.pull_request.labels || []).map(x => x.name));
  const body = String(event.pull_request.body || '');
  let changes;
  try { changes = changedFiles(root, base, head); } catch { return [...errors, 'BLOCKED: changed-file scan incomplete']; }
  const tests = changes.filter(x => isTestFile(x.file));
  const coverage = changes.filter(x => isCoverageFile(x.file));
  const deleted = tests.filter(x => x.status === 'D');
  const modified = tests.filter(x => x.status === 'M');
  let removedAssertion = false;
  if (modified.length) {
    const diff = git(root, 'diff', '--unified=0', `${base}...${head}`, '--', ...modified.map(x => x.file));
    removedAssertion = diff.split('\\n').some(line =>
      /^-(?!-).*\b(?:expect|assert|toBe|toEqual|toHaveBeenCalled|it|test|describe|test\.skip|it\.skip)\s*[.(]/.test(line));
  }
  if (deleted.length || coverage.length || removedAssertion) {
    if (!labels.has('test-assurance-approved')) errors.push('test assurance requires test-assurance-approved label');
    if (!/Test assurance rationale:\s*\S/.test(body)) errors.push('test assurance rationale missing');
  }
  const baselines = changes.filter(x => isBaselineFile(x.file));
  if (baselines.length) {
    if (!labels.has('ratchet-baseline-approved')) errors.push('baseline change requires ratchet-baseline-approved label');
    for (const field of ['Baseline change record:', 'Baseline before/after evidence:', 'Baseline generator:']) {
      if (!body.includes(field)) errors.push(`baseline change requires ${field}`);
    }
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
    if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]]); return a;
  }, []));
  const root = process.cwd();
  const errors = audit(root, args.base, args.head, args.event);
  if (errors.length) { for (const e of errors) console.error(`FAIL: ${e}`); process.exit(1); }
  console.log('Admin GOV-V2 NEW-06/07/08 adapter PASS');
}
