import { defineConfig, devices } from '@playwright/test'

// AD08 真实栈联验专属 config（脚手架 ad08-playwright-scaffold.md §A.1 逐条落地）。
// 只收集本专属目录（主 config 靠 testIgnore 反向排除，见 A.3/AD08-pre）。
// 真实栈 = W-c1 起的 9800（本 config 不起后端，只起/复用 vite dev）。

const e2ePort = Number(process.env.E2E11_DEV_PORT || 8082)
const backendPort = Number(process.env.E2E11_BACKEND_PORT || 9800)
const baseURL = `http://127.0.0.1:${e2ePort}`

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/enterprise-integration/**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report/integration', open: 'never' }]],
  outputDir: 'test-results/playwright-integration',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    headless: process.env.PLAYWRIGHT_HEADLESS !== '0',
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
    video: process.env.PLAYWRIGHT_VIDEO === '1' ? 'retain-on-failure' : 'off',
  },
  webServer: {
    // vite proxy 四条 target 均 VITE_PROXY_TARGET 可覆盖（vite.config.ts:163-190）
    command: `bun run dev -- --host 127.0.0.1 --port ${e2ePort}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VITE_PROXY_TARGET: `http://127.0.0.1:${backendPort}` },
  },
  projects: [{ name: 'chromium' }],
})
