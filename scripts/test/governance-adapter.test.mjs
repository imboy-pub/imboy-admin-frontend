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
