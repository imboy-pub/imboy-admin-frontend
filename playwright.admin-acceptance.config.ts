import { defineConfig } from '@playwright/test'

import base from './playwright.config'

/**
 * S3S-V3 验收专用 runner 配置（Agent 3，worktree 本地文件；不改动冻结的
 * playwright.config.ts 合同面）。基于默认配置扩展：
 * - trace: 'on' —— 每个用例保留完整网络记录（request/response 头），作为
 *   U-AD-02「请求捕获证明 S3 请求无业务凭据」的证据面；trace.zip 存放于
 *   W602_TRACE_DIR（默认 test-results/admin-acceptance）。
 * - reporter 走 list + json（W602_REPORT_FILE 指定 json 落点），供 evidence
 *   manifest 解析用例数/失败/skip 统计。
 * - forbidOnly / workers=1 串行（验收可复核性优先）。
 */
export default defineConfig({
  ...base,
  workers: 1,
  forbidOnly: true,
  outputDir: process.env.W602_TRACE_DIR ?? 'test-results/admin-acceptance',
  use: {
    ...(base.use ?? {}),
    trace: 'on',
  },
  reporter: [
    ['list'],
    ['json', { outputFile: process.env.W602_REPORT_FILE ?? 'test-results/admin-acceptance/report.json' }],
  ],
})
