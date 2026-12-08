import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditWorkflow, isBaselineFile, isCoverageFile, isTestFile } from '../../scripts/governance/check-governance-adapter.mjs';

describe('Admin GOV-V2 NEW-06/07/08 adapter', () => {
  it('classifies Vitest and Playwright source tests', () => {
    assert.equal(isTestFile('src/modules/users/user.test.tsx'), true);
    assert.equal(isTestFile('tests/e2e/login.spec.ts'), true);
    assert.equal(isTestFile('src/modules/users/user.ts'), false);
  });
  it('classifies coverage and ratchet baselines', () => {
    assert.equal(isCoverageFile('coverage/coverage.yaml'), true);
    assert.equal(isBaselineFile('scripts/module-boundary/baseline.json'), true);
    assert.equal(isBaselineFile('src/components/Button.tsx'), false);
  });
  it('fails closed when the required quality workflow is missing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-gov-'));
    try { assert.match(auditWorkflow(root).join('\n'), /workflow missing/); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('rejects bypasses and masked failures in mandatory jobs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-gov-'));
    try {
      const file = path.join(root, '.github/workflows/quality.yml');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, [
        'jobs:',
        '  react-lint:',
        '    steps:',
        '      - name: Module boundary gate (#177)',
        '        run: bun run check:module-boundary',
        '      - name: Module boundary gate negative tests (#177)',
        '        run: bun run test:module-boundary',
        '      - run: bun run lint || true',
        '  file-size-ratchet:',
        '    continue-on-error: true',
        '    steps:',
        '      - run: echo ok',
        '  secrets-scan:',
        '    steps:',
        '      - run: echo ok',
        '  governance-adapter:',
        '    steps:',
        '      - run: node --test scripts/test/governance-adapter.test.mjs',
        '      - run: node scripts/governance/check-governance-adapter.mjs',
      ].join(String.fromCharCode(10)));
      const errors = auditWorkflow(root).join(String.fromCharCode(10));
      assert.match(errors, /shell success fallback/);
      assert.match(errors, /continue-on-error bypass/);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('requires all existing mandatory gates to remain declared', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-gov-'));
    try {
      const file = path.join(root, '.github/workflows/quality.yml');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'name: partial\njobs: {}\n');
      assert.ok(auditWorkflow(root).length >= 5);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
