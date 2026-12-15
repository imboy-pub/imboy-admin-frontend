// ADM-08 门禁自身负向测试：证明清单校验器在坏输入时真的会红。
// 运行：node --test tests/e2e/scripts/test/check_scenario_manifest.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  repoRootFromScript,
  validateBusinessFlowInventory,
  validateFixtureManifest,
} from '../check_scenario_manifest.mjs';

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'adm-scenario-manifest-'));
}

function writeSpec(root, relPath) {
  const abs = path.join(root, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, "import { test, expect } from '@playwright/test'\n\ntest('stub', async () => {})\n");
  return abs;
}

function validEntry(overrides = {}) {
  return {
    id: 'adm_example_flow',
    title: '示例业务流',
    owner: 'imboy-admin-frontend maintainers',
    risk: 'P0',
    setup: '准备种子数据',
    oracle: '页面呈现结果且后端状态一致',
    entrypoint: { spec: 'tests/e2e/login-and-dashboard.spec.ts' },
    status: 'ci-nightly',
    ...overrides,
  };
}

describe('check_scenario_manifest fixture mode', () => {
  it('passes a complete TSID fixture manifest', () => {
    const manifest = {
      scenarios: {
        adm_e2e_02_report_center_resolve: {
          group: { reportId: '1001' },
          channel: { reportId: '1002' },
          user: { reportId: '1003' },
        },
        adm_e2e_03_report_center_batch: {
          group: { reportIds: ['2001', '2002'] },
          channel: { reportIds: ['2003'] },
          user: { reportIds: ['2004'] },
        },
        adm_e2e_05_channel_message_govern: { channelId: '3001' },
      },
    };
    assert.deepEqual(validateFixtureManifest(manifest), []);
  });

  it('fails on missing scenario and placeholder TSID (strict contract)', () => {
    const problems = validateFixtureManifest({
      scenarios: {
        adm_e2e_02_report_center_resolve: {
          group: { reportId: '<REPLACE_ME>' },
        },
      },
    });
    const joined = problems.join('\n');
    assert.match(joined, /缺少场景 adm_e2e_03_report_center_batch/);
    assert.match(joined, /仍是占位符/);
    assert.match(joined, /缺少 channel\.reportId/);
  });
});

describe('check_scenario_manifest business-flow inventory mode', () => {
  it('accepts a valid inventory entry (spec exists in real repo root)', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry()] },
      repoRootFromScript(),
    );
    assert.deepEqual(problems, []);
  });

  it('fails on missing required field', () => {
    const entry = validEntry();
    delete entry.owner;
    const problems = validateBusinessFlowInventory(
      { scenarios: [entry] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_example_flow: 缺少 owner/);
  });

  it('fails when entrypoint.spec points to a nonexistent file', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({
        id: 'adm_bad_spec',
        entrypoint: { spec: 'tests/e2e/does-not-exist.spec.ts' },
      })] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_bad_spec: entrypoint\.spec 指向不存在的文件 tests\/e2e\/does-not-exist\.spec\.ts/);
  });

  it('fails on unknown entrypoint outside tests/e2e or wrong file type', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [
        validEntry({ id: 'adm_bad_a', entrypoint: { spec: 'src/pages/Foo.tsx' } }),
        validEntry({ id: 'adm_bad_b', entrypoint: { spec: 'tests/e2e/not-a-spec.ts' } }),
      ] },
      repoRootFromScript(),
    );
    const joined = problems.join('\n');
    assert.match(joined, /adm_bad_a: entrypoint\.spec 必须是 tests\/e2e\/ 下的 \*\.spec\.ts/);
    assert.match(joined, /adm_bad_b: entrypoint\.spec 必须是 tests\/e2e\/ 下的 \*\.spec\.ts/);
  });

  it('fails on unknown status value', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({ id: 'adm_bad_status', status: 'someday' })] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_bad_status: 未知 status "someday"/);
  });

  it('fails on blocked without blocked_reason (no silent skip)', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({ id: 'adm_silent_block', status: 'blocked' })] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_silent_block: status=blocked 必须提供 blocked_reason/);
  });

  it('accepts blocked with an explicit blocked_reason', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({
        id: 'adm_honest_block',
        status: 'blocked',
        blocked_reason: '专属栈环境未提供',
      })] },
      repoRootFromScript(),
    );
    assert.deepEqual(problems, []);
  });

  it('fails on duplicate ids and empty scenarios', () => {
    const dup = validEntry();
    const problems = validateBusinessFlowInventory(
      { scenarios: [dup, { ...dup }] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_example_flow: id 重复/);

    const empty = validateBusinessFlowInventory({ scenarios: [] }, repoRootFromScript());
    assert.match(empty.join('\n'), /缺少非空 scenarios 数组/);
  });

  it('fails when entrypoint.config points to a nonexistent config', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({
        id: 'adm_bad_config',
        entrypoint: { spec: 'tests/e2e/setup-flow.spec.ts', config: 'playwright.no-such.config.ts' },
      })] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_bad_config: entrypoint\.config 指向不存在的文件/);
  });

  it('rejects placeholder values (fail-closed, no <TODO> in tree)', () => {
    const problems = validateBusinessFlowInventory(
      { scenarios: [validEntry({ id: 'adm_todo', title: '<待补充>' })] },
      repoRootFromScript(),
    );
    assert.match(problems.join('\n'), /adm_todo: title 仍是占位符/);
  });

  it('validates the checked-in tree manifest cleanly (spec files all exist)', () => {
    const root = repoRootFromScript();
    const manifestPath = path.join(root, 'tests/e2e/scenarios/business-flows.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.deepEqual(validateBusinessFlowInventory(manifest, root), []);
    // 覆盖面：PRD 六大优先域 + 两种执行车道 + 显式 blocked 均须在册
    const areas = JSON.stringify(manifest);
    for (const keyword of ['login', 'rbac', 'organization', 'user', 'channel', 'integration', 'destructive', 'blocked']) {
      assert.ok(areas.includes(keyword), `清单应覆盖 ${keyword}`);
    }
  });

  it('rejects non-object manifests and missing scenarios', () => {
    assert.match(validateBusinessFlowInventory(null, '/').join('\n'), /不是 JSON 对象/);
    assert.match(validateBusinessFlowInventory({}, '/').join('\n'), /缺少非空 scenarios 数组/);
  });

  it('writes and validates a spec inside a temp root (path resolution sanity)', () => {
    const root = makeTempRoot();
    try {
      writeSpec(root, 'tests/e2e/generated.spec.ts');
      const problems = validateBusinessFlowInventory(
        { scenarios: [validEntry({ entrypoint: { spec: 'tests/e2e/generated.spec.ts' } })] },
        root,
      );
      assert.deepEqual(problems, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
