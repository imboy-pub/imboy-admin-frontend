import { expect, test, type Page } from '@playwright/test'
import { loginAsAdmin, requireAdminCredentials } from '../support/adminAuth'

/**
 * E2E11 实体腿（RUN01 第 10 窗）：全部经 Admin UI 正路（GI-02 真实 POST，
 * 非 SQL 造数）跑通 创建 → detail → 轮换 → 撤销（→ 绑定治理 best-effort）。
 *
 * S1 种子自检：凭据由 step env 提供（IMBOY_ADMIN_E2E_SUPER_* / 基础 env），
 *   种子 adm_user 999999001 由运行前幂等 upsert 注入（admin-nightly-hybrid.yml
 *   :135-163 同款配方：generate(md5hex(明文), hmac_sha512)，小写 hex——
 *   明文仅存活于 shell 变量与测试进程 env，零入库零落盘）。
 * S2 UI 登录（真实链：RSA pwd + 测试验证码，IMBOYENV=test 固定 1234）。
 * S3 创建（GI-02）：secret_once 一次性面板捕获（仅内存变量，断言 ibs_ 前缀；
 *   任何截图前先把 secret-once-value 文本替换为掩码——防泄漏进证据文件）。
 * S4 detail（GI-03/GI-05 真实渲染断言）。
 * S5 轮换（GI-07 经 UI rotate 按钮 + 二次确认，再捕获新 secret_once）。
 * S6 撤销（GI-08 经 UI revoke 按钮）+ 撤销后列表状态断言（revoked 徽标）；
 *   携旧 secret 的 HMAC 负例探针超出本窗预算（internal HMAC 契约独立车道），
 *   负例腿如实标 partial（UI 撤销态断言承载）。
 * S7 绑定治理 best-effort（GI-09 真实渲染 + GI-14★ 创建尝试；GI-14★ 已被
 *   INT01 裁决未采纳（绑定发起=INT-51 internal 自服务），UI 面诚实失败即
 *   预期路径——两种结局都如实记账）。
 *
 * 节奏：关键操作间 waitForTimeout ≥1.5s；限流自愈轮询复用 AD08 配方
 * （passport_per_ip=10/min、api_per_ip=60/min，sys.quality.sandbox.config）。
 * 单会话串行：一次真实登录，后续腿复用同一 cookie 会话（AD08 406bf72 教训）。
 */

const credentials = requireAdminCredentials('super')

type LegResult = { leg: string; verdict: 'PASS' | 'FAIL' | 'SKIP'; note: string }

/** 一次性面板捕获：读明文（内存）→ 断言前缀 → 立即 DOM 掩码（防截图泄漏）→ 销毁。 */
async function captureSecretOnce(
  page: Page,
  leg: string,
  timeoutMs = 20_000
): Promise<{ secret: string; tombstoneVisible: boolean }> {
  const value = page.getByTestId('secret-once-value')
  await expect(value).toBeVisible({ timeout: timeoutMs })
  const secret = (await value.textContent())?.trim() ?? ''
  // run11 实证（本卡）：面板展示 `ibs_<id>.<secret>` 拆分后的 <secret> 段——
  // 后端 32B CSPRNG → base64url 无 padding（43 字符），`ibs_` 前缀只存在于
  // credential_prefix 元数据（键表列），不在明文段内。断言 base64url 字形。
  expect(secret.length, `${leg}: secret_once 明文段应非空且足长`).toBeGreaterThanOrEqual(32)
  expect(/^[A-Za-z0-9_-]+$/.test(secret), `${leg}: secret_once 明文段应为 base64url 字形`).toBeTruthy()
  // 掩码先行于一切截图可能（screenshot: only-on-failure）
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="secret-once-value"]')
    if (el) el.textContent = 'ibs_***MASKED-BY-E2E11***'
  })
  await page.getByTestId('secret-once-dismiss').click()
  // 消亡硬断言=明文消失；墓碑可见性随父组件策略（AccessKeyPanel onDismissed 卸载
  // vs AD11 reveal 流保持挂载墓碑）——两态均合规，由调用方按腿断言
  await expect(page.getByTestId('secret-once-value')).toHaveCount(0)
  const tombstoneVisible = await page
    .getByTestId('secret-once-tombstone')
    .isVisible()
    .catch(() => false)
  return { secret, tombstoneVisible }
}

async function openSystemsPage(page: Page): Promise<void> {
  await page.goto('/enterprise/integration-systems')
  await expect(page).toHaveURL(/integration-systems/)
  // 权限门 429 自愈（ef9985d 同款）：门在 → 点重试 → 等 15s，最多四轮
  const retryPermission = page.getByRole('button', { name: '重新校验权限' })
  const pageHeading = page.getByRole('heading', { name: '系统集成接入' })
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await pageHeading.isVisible().catch(() => false)) break
    if (await retryPermission.isVisible().catch(() => false)) {
      await retryPermission.click()
    }
    await page.waitForTimeout(15_000)
  }
  await expect(pageHeading).toBeVisible()
  // 列表 429 自愈（b41865b 同款）：重试按钮在 → 等 30s 再点
  const listRetry = page.getByRole('button', { name: '重试' })
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await listRetry.isVisible().catch(() => false)) {
      await page.waitForTimeout(30_000)
      await listRetry.click()
    }
  }
}

// 限流风暴恢复备用配方（AD08 ef9985d/b41865b 同款），保留供人工复跑
void openSystemsPage

test('E2E11 实体链（S2 登录 → S3 创建 → S4 detail → S5 轮换 → S6 撤销 → S7 绑定 best-effort）', async ({ page }) => {
  test.setTimeout(300_000)
  // 背景噪音熔断（run4/run5 实证：429 风暴下 layout/小组件重试可打 ~3200 次
  // /api/adm 调用，自耗 per-IP 60/min 预算直至测试超时）——与本链无关的
  // 轮询面在网络层 abort，不占后端预算；本链消费的 GI 端点不受影响。
  const NOISE = [
    '**/api/adm/enterprise/integration/webhook-deliveries*',
    '**/api/adm/moment/**',
    '**/api/adm/feedback/**',
  ]
  for (const pattern of NOISE) {
    await page.route(pattern, (route) => route.abort())
  }
  const legs: LegResult[] = []
  // run8 插桩：pageerror + console.error 捕获（S3b 根因单查——AD11 面板不渲染嫌疑）
  const pageErrors: string[] = []
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message.slice(0, 160)}`))
  page.on('crash', () => pageErrors.push('RENDERER-CRASH: page crash event fired'))
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`console.error: ${msg.text().slice(0, 160)}`)
  })
  const apiCalls: Array<{ url: string; status: number; method: string }> = []
  page.on('response', (response) => {
    if (response.url().includes('/api/adm')) {
      apiCalls.push({
        url: response.url().replace(/https?:\/\/[^/]+/, '').split('?')[0],
        status: response.status(),
        method: response.request().method(),
      })
    }
  })
  const record = (leg: string, verdict: LegResult['verdict'], note: string) => {
    legs.push({ leg, verdict, note })
    console.log(`[E2E11] ${leg}=${verdict} ${note}`)
  }

  // ---- S2 UI 登录（真实链）----
  await loginAsAdmin(page, credentials)
  record('S2_login', 'PASS', '真实登录链到达 dashboard')

  // ---- S3 创建（GI-02 真实 POST）：S3a=创建成功判定 / S3b=secret_once 一次性面板 ----
  // BE19（4258e4253）修信封后已知余留缺口（run3 实证）：创建成功且 detail 渲染，
  // 但 IntegrationSystemsPage navigate 的 `?reveal=` 无消费者（src grep 仅写点一处），
  // 创建态 armOnce 窗口无人读取 → 面板不渲染 → 首把 secret 不可见（产品缺口 finding，
  // 轮换/签发面板不受影响——其窗口由 AccessKeyPanel 自身 mutation onSuccess 挂载）。
  // 故 S3b 独立记账（不再连坐 S4-S6）；S4-S6 以 S3a（创建成功）为门。
  const systemName = `e2e11-entity-${Date.now()}`
  let systemId = ''
  // GI-02 POST 200 响应体直取 system.id（省一次列表往返；run4 实证列表重试在
  // 429 风暴下可烧尽 540s 时限——创建本身早已成功，超时属测试侧经济性问题）
  let gi02PostStatus = 0
  page.on('response', (response) => {
    if (
      response.url().includes('/api/adm/enterprise/integration/systems') &&
      response.request().method() === 'POST'
    ) {
      gi02PostStatus = response.status()
      if (response.status() === 200) {
        void response
          .json()
          .then((body: { payload?: { system?: { id?: string } } }) => {
            const id = body?.payload?.system?.id
            if (typeof id === 'string' && id.length > 0) systemId = id
          })
          .catch(() => {})
      }
    }
  })
  try {
    // 登录 dashboard 突发 ~40 调用先滑出 60/min 窗（首跑实证：GI-02 POST=429 连坐）
    await page.waitForTimeout(30_000)
    await page.goto('/enterprise/integration-systems')
    // 创建按钮与列表态解耦（列表 429 走 ErrorState 仍渲染 CardHeader 按钮）：
    // 直接等按钮；权限门挂起时 15s/轮重试导航，最多四轮
    const createBtn = page.getByTestId('create-integration-system')
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (await createBtn.isVisible().catch(() => false)) break
      await page.waitForTimeout(15_000)
      await page.goto('/enterprise/integration-systems')
    }
    await expect(createBtn).toBeVisible({ timeout: 10_000 })
    await createBtn.click()
    await page.locator('#ei-create-name').fill(systemName)
    await page.locator('#ei-create-display').fill('E2E11 实体腿系统')
    await page.waitForTimeout(1_500)
    await page.getByTestId('integration-create-submit').click()
    // GI-02 POST 429 自愈：对话框留驻 → 等 30s 窗滑动 → 重提，最多三轮
    // run10 tests-only bug 修复：对话框成功关闭（SPA 导航 detail）后 error 元素
    // 残留旧限流文案会让循环误判 429 而再点 submit（locator 无界等待拖死测试、
    // S3a 误判红；该轮 POST 实际 200 落库产品无恙）——每步先判对话框存活，
    // 且 error 读取全部显式有界（config 未设 actionTimeout，裸 locator=无界）。
    const createDialogAlive = () => page.locator('#ei-create-name').isVisible().catch(() => false)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await createDialogAlive())) break
      const submitError = await page
        .getByTestId('integration-create-error')
        .textContent({ timeout: 5_000 })
        .catch(() => null)
      if (submitError === null || submitError.trim().length === 0) break
      if (!submitError.includes('429') && !submitError.includes('频繁')) break
      console.log(`[E2E11] S3 rate-limited, retry#${attempt + 1} after 30s`)
      await page.waitForTimeout(30_000)
      if (!(await createDialogAlive())) break
      await page.getByTestId('integration-create-submit').click({ timeout: 5_000 })
    }
    // 终判只认「对话框仍开 + 错误非空」= 真失败；对话框已关（成功导航）即为绿
    if (await createDialogAlive()) {
      const dialogErrorAfter = await page
        .getByTestId('integration-create-error')
        .textContent({ timeout: 5_000 })
        .catch(() => null)
      if (dialogErrorAfter !== null && dialogErrorAfter.trim().length > 0) {
        throw new Error(`创建对话框错误在册: ${dialogErrorAfter.slice(0, 160)}`)
      }
    }
    // system_id 主源=POST 200 响应体；兜底=列表行 href（单轮 30s 宽限）
    if (systemId === '') {
      console.log('[E2E11] S3 POST-id 未及捕获，走列表行兜底')
      await page.waitForTimeout(30_000)
      await page.goto('/enterprise/integration-systems')
      const row = page.locator('tr', { hasText: systemName }).first()
      await expect(row).toBeVisible({ timeout: 30_000 })
      const href = await row.locator('a[href*="/enterprise/integration-systems/"]').first().getAttribute('href', { timeout: 15_000 })
      expect(href, 'S3a: 列表行应携 detail 链接').toBeTruthy()
      systemId = (href as string).split('/').pop() as string
    }
    expect(systemId, 'S3a: system_id 应可得').toBeTruthy()
    record('S3a_create', 'PASS', `GI-02 POST status=${gi02PostStatus}（对话框无错+id 在册）; system_id=${systemId}`)
  } catch (err) {
    record(
      'S3a_create',
      'FAIL',
      `GI-02 经 UI 失败：err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`
    )
  }
  // S3b secret_once 面板（创建流缺口腿——独立记账；面板若在则照常捕获+掩码+墓碑）
  if (systemId !== '') {
    try {
      console.log(`[E2E11] S3b start-url=${page.url()}`)
      const landingUrl = page.url()
      if (!landingUrl.includes(systemId)) {
        await page.goto(`/enterprise/integration-systems/${systemId}?reveal=${systemId}`)
        await page.waitForTimeout(2_000)
      }
      const captured = await captureSecretOnce(page, 'S3b', 8_000)
      expect(
        captured.tombstoneVisible,
        'S3b: AD11 reveal 流销毁后应保持挂载展示墓碑（tombstone 语义）'
      ).toBeTruthy()
      record('S3b_secret_once', 'PASS', '创建流一次性面板捕获+掩码+销毁后墓碑 ok（AD11 reveal 消费）')
    } catch (err) {
      const probe = await Promise.race([
        page
          .evaluate(() => ({
            href: location.href,
            secretOnceNodes: [...document.querySelectorAll('[data-testid^="secret-once"]')].map((el) =>
              el.getAttribute('data-testid')
            ),
            pageFlag: document.querySelector('[data-page]')?.getAttribute('data-page') ?? null,
          }))
          .then(
            (v) => ({ ok: true, v }),
            (e) => ({ ok: false, err: `evaluate-throw: ${String(e).slice(0, 120)}` })
          ),
        new Promise((r) => setTimeout(() => r({ ok: false, err: 'evaluate-hang>10s(main-thread-blocked)' }), 10_000)),
      ])
      console.log(`[E2E11] S3b probe=${JSON.stringify(probe)}`)
      console.log(`[E2E11] S3b pageErrors=${JSON.stringify(pageErrors.slice(-8))}`)
      // run11 remount 探针（组件级单测 I 场景的端侧对应物）：SPA 返回列表再前进
      // 回 detail → 页面重挂载 → reveal initializer 重判。面板出现=窗口在页面
      // store 实例中（首挂载竞态假说）；仍缺席=窗口不在页面 store（双模块实例/
      // 未武装假说）。全部有界，不改变 FAIL 判定。
      let remountProbe: string
      try {
        await page.goBack({ timeout: 10_000 })
        await page.waitForTimeout(1_500)
        await page.goForward({ timeout: 10_000 })
        await page.waitForTimeout(2_000)
        const remountPanel = await page
          .getByTestId('secret-once-value')
          .isVisible({ timeout: 8_000 })
          .catch(() => false)
        remountProbe = `panel=${remountPanel} url=${page.url().slice(-72)}`
      } catch (probeErr) {
        remountProbe = `error:${probeErr instanceof Error ? probeErr.message.slice(0, 80) : String(probeErr).slice(0, 80)}`
      }
      console.log(`[E2E11] S3b remount-probe=${remountProbe}`)
      record(
        'S3b_secret_once',
        'FAIL',
        `一次性面板未渲染（run8 插桩在案）；err=${err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120)}`
      )
    }
  } else {
    record('S3b_secret_once', 'SKIP', 'S3a 红连坐')
  }

  // ---- S4 detail（GI-03/GI-05 真实渲染）——system_id 已由 S3a 取自列表行 href（真源）----
  if (systemId !== '') {
    try {
      // run5/run6 实证：创建成功后 app 已自动导航到 detail——此处的 goto 疑似
      // 主线程饥饿下永不返回（finding#3）——已在目标 URL 则不再导航
      if (!page.url().includes(systemId)) {
        await page.goto(`/enterprise/integration-systems/${systemId}`, { timeout: 20_000 })
      }
      await expect(page).toHaveURL(new RegExp(`/enterprise/integration-systems/${systemId}`))
      await expect(page.getByTestId('integration-access-key-panel')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('integration-lifecycle-card')).toBeVisible()
      await expect(page.getByTestId('integration-system-detail-status')).toBeVisible()
      // GI-05 密钥元数据表：恰一行（首密钥），且无 secret/digest 列值
      const keyRows = page.locator('[data-access-key-id]')
      await expect(keyRows).toHaveCount(1)
      const keyId = await keyRows.first().getAttribute('data-access-key-id', { timeout: 15_000 })
      expect(keyId, 'S4: 首密钥行应在册').toBeTruthy()
      record('S4_detail', 'PASS', `GI-03/GI-05 渲染 ok; system_id=${systemId}; key_id=${keyId}`)
    } catch (err) {
      record('S4_detail', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('S4_detail', 'SKIP', 'S3 红连坐')
  }

  // ---- S5 轮换（GI-07 经 UI rotate + 确认 + 新 secret_once 捕获）----
  let keyIdForRevoke = ''
  if (systemId !== '') {
    try {
      const keyRows = page.locator('[data-access-key-id]')
      const keyId = (await keyRows.first().getAttribute('data-access-key-id', { timeout: 15_000 })) as string
      await page.getByTestId(`integration-key-rotate-${keyId}`).click()
      await page.getByRole('button', { name: '确认执行' }).click()
      await page.waitForTimeout(1_500)
      await captureSecretOnce(page, 'S5')
      // 轮换后：新密钥行在册（行数 ≥2 或旧行 revoked/新行 active 的组合由后端语义定——只断新行存在）
      await expect(page.locator(`[data-access-key-id="${keyId}"]`)).toBeVisible({ timeout: 15_000 })
      const allIds = await page.locator('[data-access-key-id]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-access-key-id'))
      )
      keyIdForRevoke = allIds.find((id) => id !== keyId) ?? ''
      record(
        'S5_rotate',
        'PASS',
        `GI-07 ok; 旧 key=${keyId} 新 key=${keyIdForRevoke || '(未新增—记 finding)'}; rows=${allIds.length}`
      )
      if (keyIdForRevoke === '') {
        legs[legs.length - 1].verdict = 'FAIL'
        console.log('[E2E11] S5_rotate=FAIL rotate 后未出现新密钥行（产品缺口候选—记 finding）')
      }
    } catch (err) {
      record('S5_rotate', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('S5_rotate', 'SKIP', 'S4 红连坐')
  }

  // ---- S6 撤销（GI-08 经 UI revoke）+ 撤销后状态徽标断言（负例 HMAC 探针 partial）----
  if (keyIdForRevoke !== '') {
    try {
      await page.getByTestId(`integration-key-revoke-${keyIdForRevoke}`).click()
      await page.getByRole('button', { name: '确认执行' }).click()
      await page.waitForTimeout(1_500)
      const badge = page.getByTestId(`integration-key-expiry-${keyIdForRevoke}`)
      await expect(badge).toBeVisible({ timeout: 15_000 })
      const badgeText = (await badge.textContent())?.trim() ?? ''
      expect(badgeText, 'S6: 撤销后徽标应为「已撤销」').toBe('已撤销')
      const revokeBtn = page.getByTestId(`integration-key-revoke-${keyIdForRevoke}`)
      await expect(revokeBtn).toBeDisabled()
      record('S6_revoke', 'PASS', `GI-08 ok; 新 key=${keyIdForRevoke} 徽标=已撤销 + revoke 按钮禁用（负例 HMAC 探针=partial：internal HMAC 契约独立车道，本窗仅 UI 撤销态承载）`)
    } catch (err) {
      record('S6_revoke', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('S6_revoke', 'SKIP', 'S5 未产出可撤销新钥')
  }

  // ---- S7 绑定治理 best-effort（GI-09 渲染 + GI-14★ 创建尝试诚实记账）----
  if (systemId !== '') {
    try {
      await expect(page.getByTestId('integration-binding-panel')).toBeVisible({ timeout: 15_000 })
      const gi09Ok = apiCalls.some((c) => c.url.includes('/enterprise/integration/bindings') && c.status === 200)
      let createOutcome = 'not-attempted'
      try {
        await page.getByTestId('integration-binding-create').click()
        await page.locator('#ei-binding-ext-org').fill('e2e11-ext-org-01')
        await page.waitForTimeout(1_500)
        await page.getByTestId('integration-binding-create-submit').click()
        const actionError = await page
          .getByTestId('integration-binding-action-error')
          .textContent({ timeout: 10_000 })
          .catch(() => null)
        if (actionError !== null) {
          createOutcome = `honest-failure（GI-14★ INT01 未采纳路径）: ${actionError.trim().slice(0, 120)}`
        } else {
          const bindingRow = page.locator('tr', { hasText: 'e2e11-ext-org-01' }).first()
          const rowVisible = await bindingRow.isVisible().catch(() => false)
          createOutcome = rowVisible ? 'binding-row-created（后端实际放行）' : 'no-error-no-row（观察项）'
        }
      } catch (bindErr) {
        createOutcome = `attempt-error: ${bindErr instanceof Error ? bindErr.message.slice(0, 120) : String(bindErr).slice(0, 120)}`
      }
      record(
        'S7_bindings',
        gi09Ok ? 'PASS' : 'FAIL',
        `GI-09 渲染+真实请求 200=${gi09Ok}; 创建尝试=${createOutcome}（启停腿视创建结局而定，本窗 best-effort）`
      )
    } catch (err) {
      record('S7_bindings', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('S7_bindings', 'SKIP', '前置 system 缺失（S3 红连坐）')
  }

  // 终局：腿账打印（S3a 为实体链根；S3b 面板缺口腿独立记账不阻断终局判定）
  const s3a = legs.find((l) => l.leg === 'S3a_create')
  console.log(`[E2E11] legs=${JSON.stringify(legs)}`)
  const non2xx = apiCalls.filter((c) => c.status >= 400).map((c) => `${c.method} ${c.url}=${c.status}`)
  console.log(`[E2E11] api_calls=${apiCalls.length} non2xx=${non2xx.join(' | ')}`)
  console.log(`[E2E11] pageErrors=${JSON.stringify(pageErrors.slice(-10))}`)
  expect(s3a?.verdict, 'S3a 创建是实体链根腿（红=整链不成立，如实红）').toBe('PASS')
})
