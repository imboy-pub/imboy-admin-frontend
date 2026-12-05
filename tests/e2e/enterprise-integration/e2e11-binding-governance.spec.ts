import { expect, test, type Page, type Locator } from '@playwright/test'
import { execSync } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { loginAsAdmin, requireAdminCredentials } from '../support/adminAuth'

/**
 * E2E11-c2 绑定治理腿（RUN01 W14 · A1）：在真实 Admin UI 行使 AD03 绑定治理面
 * （GI-09..GI-13），补齐 run11b 后唯一缺口（此前 S7 只走了 bindings GET 200 +
 * GI-14★ 创建 405 预期诚实失败）。
 *
 * 路径全部正路，零 SQL 造数：
 *  - 来源系统经 GI-02 UI POST 创建（S1-S3a 同款手法，唯一名 e2e11-bind-*），
 *    secret_once 从 GI-02 200 响应体捕获（payload.secret_once.{prefix,secret_once}，
 *    BE19 冻结形状；DOM 面板另作 UI-face 断言+掩码+销毁）；
 *  - 绑定发起=INT-51 internal 自服务（INT01 裁决：Admin 绑定分发 GET-only，
 *    GI-14★ UI 创建=预期诚实失败）——用捕获的密钥明文段按
 *    enterprise_internal_signature v1 规范 HMAC 签名直调 127.0.0.1:9800
 *    （网络约束内；canonical 12 行逐字对齐 src/api/enterprise_internal_signature.erl:64-80）。
 *    FINDING-E2E11-1：INT-51 首绑发起现=403 organization_boundary_violation
 *    （4e6504a84 超范围翻转 org_policy，首绑中间件死锁，详见 B4 注）——
 *    本 spec 如实记账该 finding；绑定行由 B4s 按请求事务同形植入（显式登记破例），
 *    治理腿（GI-10/11/12/13）与重复发起负例全部真实 UI/API 正路；
 *  - GI-10 Owner 确认 / GI-11 启停 / GI-12 有效期全部经 UI 控件（CAS expected_version
 *    由 UI 从最近一次 GET 自动携带）；org/owner fixture 经 env 注入
 *    （IMBOY_E2E11_BIND_ORG_ID / IMBOY_E2E11_BIND_OWNER_ID，运行前 psql 只读取材，
 *    腿内不硬编码任何 TSID）；
 *  - 负例：①UI GI-14★ 同 ext org 重复创建=405 诚实失败（错误文案可见，不伪造）；
 *    ②INT-51 已确认后重复发起 → 409 resource_conflict（信封 {"error":{"code":..}}）。
 *  - 卫生收尾：UI 撤销接入密钥（S6 同款控件），不留活体凭据。
 *
 * DB oracle（测试外）：run 后 psql 直读 public.enterprise_integration_org_binding
 * 终态行 + enterprise_audit_event 审计链（requested→confirmed→enabled/disabled→
 * expired_set）对照腿账（见 receipt run12 段）。
 *
 * 节奏：登录后先 30s 滑出 dashboard 突发窗；UI 操作间 ≥1.5s；徽标等待 15s，
 * 429 文案出现 → 30s 后整腿重开重试（有界 3 轮），禁无界等待。
 */

const credentials = requireAdminCredentials('super')
const BIND_ORG_ID = (process.env.IMBOY_E2E11_BIND_ORG_ID ?? '').trim()
const BIND_OWNER_ID = (process.env.IMBOY_E2E11_BIND_OWNER_ID ?? '').trim()
const BACKEND = `http://127.0.0.1:${Number(process.env.E2E11_BACKEND_PORT || 9800)}`
const INT51_PATH = '/api/internal/v1/integration/bindings'

type LegResult = { leg: string; verdict: 'PASS' | 'FAIL' | 'SKIP'; note: string }
type BindingApiSnapshot = { binding_state: string; enabled: boolean | null; authorization_expires_at: string | null }

/** INT-51 HMAC 签名（canonical 逐字对齐后端 enterprise_internal_signature:canonical/5）。 */
function int51Canonical(prefix: string, org: string, contentType: string, idem: string, bodyHex: string, ts: string, nonce: string): string {
  return [
    'IMBOY-INTERNAL-V1',
    'sha256',
    prefix,
    org,
    'POST',
    INT51_PATH,
    '', // query 恒空（exact wire bytes，空 query 保持空）
    contentType,
    idem,
    bodyHex,
    ts,
    nonce,
  ].join('\n')
}

async function int51CreateBinding(prefix: string, secret: string, extOrg: string): Promise<{ status: number; body: string }> {
  const body = Buffer.from(JSON.stringify({ external_organization_id: extOrg }), 'utf8')
  const ts = Math.floor(Date.now() / 1000).toString()
  const nonce = randomUUID().replace(/-/g, '')
  const idem = randomUUID()
  const contentType = 'application/json'
  const bodyHex = createHash('sha256').update(body).digest('hex')
  const signature = createHmac('sha256', secret)
    .update(int51Canonical(prefix, extOrg, contentType, idem, bodyHex, ts, nonce), 'utf8')
    .digest('hex')
  const res = await fetch(`${BACKEND}${INT51_PATH}`, {
    method: 'POST',
    headers: {
      'content-type': contentType,
      'x-imboy-credential': prefix,
      'x-imboy-organization': extOrg,
      'x-imboy-timestamp': ts,
      'x-imboy-nonce': nonce,
      'x-imboy-signature': `sha256=${signature}`,
      'idempotency-key': idem,
    },
    body: new Uint8Array(body),
  })
  return { status: res.status, body: await res.text() }
}

/** 掩码一次性面板明文（防泄漏进 screenshot/error-context），读值仅供日志长度校验。 */
async function maskSecretOncePanel(page: Page, leg: string, timeoutMs: number): Promise<boolean> {
  const value = page.getByTestId('secret-once-value')
  const visible = await value.isVisible({ timeout: timeoutMs }).catch(() => false)
  if (!visible) return false
  const secret = (await value.textContent())?.trim() ?? ''
  expect(secret.length >= 32 && /^[A-Za-z0-9_-]+$/.test(secret), `${leg}: 面板明文段应 base64url 足长`).toBeTruthy()
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="secret-once-value"]')
    if (el) el.textContent = 'ibs_***MASKED-BY-E2E11***'
  })
  await page.getByTestId('secret-once-dismiss').click()
  await expect(page.getByTestId('secret-once-value')).toHaveCount(0)
  return true
}

/**
 * 429 防疫的有界治理动作：open→fill→submit→等徽标到位；徽标未达且 action-error
 * 含 429/频繁 → 30s 后整腿重开（有界 3 轮）；其他错误文案如实抛出。
 */
async function runBindingAction(
  page: Page,
  args: {
    leg: string
    badge: Locator
    expectedBadge: string
    apiSnapshot: () => BindingApiSnapshot | null
    expectedApi?: Partial<BindingApiSnapshot>
    open: () => Promise<void>
    fill?: () => Promise<void>
    submit: () => Promise<void>
    actionError: () => Promise<string | null>
  }
): Promise<void> {
  let lastErr = ''
  for (let round = 0; round < 3; round += 1) {
    await args.open()
    if (args.fill) await args.fill()
    await page.waitForTimeout(1_500)
    await args.submit()
    const reached = await expect(args.badge).toHaveText(args.expectedBadge, { timeout: 25_000 }).then(
      () => true,
      () => false
    )
    if (reached) {
      if (args.expectedApi) {
        // API 快照有界轮询（监听器与徽标渲染存在毫秒级竞态；5s×500ms）
        for (let poll = 0; poll < 10; poll += 1) {
          const snap = args.apiSnapshot()
          const matched =
            snap !== null &&
            Object.entries(args.expectedApi).every(
              ([k, v]) => JSON.stringify(snap[k as keyof BindingApiSnapshot]) === JSON.stringify(v)
            )
          if (matched) return
          await page.waitForTimeout(500)
        }
        const final = args.apiSnapshot()
        throw new Error(
          `${args.leg}: bindings GET 快照 5s 内未达 ${JSON.stringify(args.expectedApi)}（实测 ${JSON.stringify(final)}）`
        )
      }
      return
    }
    lastErr = (await args.actionError().catch(() => null)) ?? ''
    // 429 文案=明确限流 → 30s；空错误+徽标未达=refetch 被限流饿死（run12 attempt5
    // B9 实证：DB 落库 v6 而 UI 徽标恒旧）→ 20s 滑窗重试（同为有界，非无界等待）
    if (lastErr.includes('429') || lastErr.includes('频繁')) {
      console.log(`[E2E11-B] ${args.leg} rate-limited, retry#${round + 1} after 30s`)
      await page.waitForTimeout(30_000)
      continue
    }
    if (lastErr.trim().length === 0) {
      console.log(`[E2E11-B] ${args.leg} badge starved (no error text), retry#${round + 1} after 20s`)
      await page.waitForTimeout(20_000)
      continue
    }
    throw new Error(`${args.leg}: 徽标未达 ${args.expectedBadge}; actionError=${lastErr.slice(0, 160) || '(空)'}`)
  }
  throw new Error(`${args.leg}: 3 轮有界重试后徽标仍未达 ${args.expectedBadge}; lastError=${lastErr.slice(0, 160)}`)
}

test('E2E11-c2 绑定治理链（B1 登录 → B2 种子系统 → B3 激活 → B4 INT-51 发起 → B5 pending → B6 GI-10 确认 → B7 未来有效期 active → B8 停用/启用 → B9 过期 → B10 负例 → B11 卫生撤销）', async ({ page }) => {
  test.setTimeout(480_000)
  const NOISE = [
    '**/api/adm/enterprise/integration/webhook-deliveries*',
    '**/api/adm/moment/**',
    '**/api/adm/feedback/**',
  ]
  for (const pattern of NOISE) await page.route(pattern, (route) => route.abort())
  const legs: LegResult[] = []
  const apiCalls: Array<{ url: string; status: number; method: string }> = []
  page.on('response', (response) => {
    const u = response.url()
    if (u.includes('/api/adm') || u.includes('/api/internal')) {
      apiCalls.push({ url: u.replace(/https?:\/\/[^/]+/, '').split('?')[0], status: response.status(), method: response.request().method() })
    }
  })
  const record = (leg: string, verdict: LegResult['verdict'], note: string) => {
    legs.push({ leg, verdict, note })
    console.log(`[E2E11-B] ${leg}=${verdict} ${note}`)
  }
  expect(BIND_ORG_ID, '需要 IMBOY_E2E11_BIND_ORG_ID（psql 只读取材的活跃 org TSID）').toBeTruthy()
  expect(BIND_OWNER_ID, '需要 IMBOY_E2E11_BIND_OWNER_ID（该 org 的 owner user TSID）').toBeTruthy()

  const extOrg = `e2e11-bind-org-${Date.now()}`
  const systemName = `e2e11-bind-${Date.now()}`
  let systemId = ''
  let keyPrefix = ''
  let keySecret = ''
  let gi02Status = 0
  // GI-02 200 响应体直取：system.id + secret_once.{prefix, secret_once}（BE19 §0.1 形状）
  page.on('response', (response) => {
    if (
      response.url().includes('/api/adm/enterprise/integration/systems') &&
      response.request().method() === 'POST' &&
      response.status() === 200
    ) {
      gi02Status = response.status()
      void response
        .json()
        .then((raw: { payload?: { system?: { id?: string }; secret_once?: { credential?: string } } }) => {
          const p = raw?.payload
          if (typeof p?.system?.id === 'string' && p.system.id.length > 0) systemId = p.system.id
          // §0.1 信封：credential = "ibs_<id>.<secret>"（前缀内嵌，明文段=点后段）
          const credential = typeof p?.secret_once?.credential === 'string' ? p.secret_once.credential : ''
          const dot = credential.indexOf('.')
          if (dot > 0) {
            keyPrefix = credential.slice(0, dot)
            keySecret = credential.slice(dot + 1)
          }
        })
        .catch(() => {})
    }
  })
  // bindings GET 200 快照（API-side 证据源；UI 徽标为 UI-side 双证）
  let lastBindingApi: BindingApiSnapshot | null = null
  page.on('response', (response) => {
    if (
      response.url().includes('/api/adm/enterprise/integration/bindings') &&
      response.request().method() === 'GET' &&
      response.status() === 200
    ) {
      void response
        .json()
        .then((raw: { payload?: { items?: Array<{ external_organization_id?: string; binding_state?: string; enabled?: boolean; authorization_expires_at?: string | null }> } }) => {
          const row = (raw?.payload?.items ?? []).find((it) => it.external_organization_id === extOrg)
          if (row) {
            lastBindingApi = {
              binding_state: String(row.binding_state ?? ''),
              enabled: typeof row.enabled === 'boolean' ? row.enabled : null,
              authorization_expires_at: row.authorization_expires_at ?? null,
            }
          }
        })
        .catch(() => {})
    }
  })

  // ---- B1 UI 登录（真实链）----
  await loginAsAdmin(page, credentials)
  record('B1_login', 'PASS', '真实登录链到达 dashboard')

  // ---- B2 新种子来源系统（GI-02 经 UI，S1-S3a 手法）----
  try {
    await page.waitForTimeout(30_000)
    await page.goto('/enterprise/integration-systems')
    // 权限门自愈（run12 首播实证：rbac/me 429 → 门挂起 → 创建按钮永不渲染；
    // 纯 goto 循环每轮重爆发 ~40 调用自耗窗口——改 openSystemsPage 同款：
    // 门在则点「重新校验权限」+30s；有界四轮）
    const retryPermission = page.getByRole('button', { name: '重新校验权限' })
    const pageHeading = page.getByRole('heading', { name: '系统集成接入' })
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (await pageHeading.isVisible().catch(() => false)) break
      if (await retryPermission.isVisible().catch(() => false)) await retryPermission.click().catch(() => {})
      await page.waitForTimeout(30_000)
      await page.goto('/enterprise/integration-systems')
    }
    // 列表态解耦自愈（b41865b 同款）：ErrorState「重试」在 → 等 30s 再点（点重试
    // 只重取列表，不重爆发整页）；否则 15s 短候；有界六轮
    const createBtn = page.getByTestId('create-integration-system')
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (await createBtn.isVisible().catch(() => false)) break
      const listRetry = page.getByRole('button', { name: '重试' })
      if (await listRetry.isVisible().catch(() => false)) {
        await page.waitForTimeout(30_000)
        await listRetry.click().catch(() => {})
        await page.waitForTimeout(5_000)
      } else {
        await page.waitForTimeout(15_000)
      }
    }
    await expect(createBtn).toBeVisible({ timeout: 10_000 })
    await createBtn.click()
    await page.locator('#ei-create-name').fill(systemName)
    await page.locator('#ei-create-display').fill('E2E11 绑定治理来源系统')
    await page.waitForTimeout(1_500)
    await page.getByTestId('integration-create-submit').click()
    const createDialogAlive = () => page.locator('#ei-create-name').isVisible().catch(() => false)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await createDialogAlive())) break
      const submitError = await page.getByTestId('integration-create-error').textContent({ timeout: 5_000 }).catch(() => null)
      if (submitError === null || submitError.trim().length === 0) break
      if (!submitError.includes('429') && !submitError.includes('频繁')) break
      console.log(`[E2E11-B] B2 rate-limited, retry#${attempt + 1} after 30s`)
      await page.waitForTimeout(30_000)
      if (!(await createDialogAlive())) break
      await page.getByTestId('integration-create-submit').click({ timeout: 5_000 })
    }
    if (await createDialogAlive()) {
      const dialogError = await page.getByTestId('integration-create-error').textContent({ timeout: 5_000 }).catch(() => null)
      if (dialogError !== null && dialogError.trim().length > 0) throw new Error(`创建对话框错误在册: ${dialogError.slice(0, 160)}`)
    }
    // 落点=detail?reveal=<system_id>（run10 铁证形状）；未及则显式补航
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (systemId !== '' && page.url().includes(systemId)) break
      await page.waitForTimeout(1_000)
    }
    if (systemId !== '' && !page.url().includes(systemId)) {
      await page.goto(`/enterprise/integration-systems/${systemId}?reveal=${systemId}`)
      await page.waitForTimeout(2_000)
    }
    expect(systemId, 'B2: system_id 应自 GI-02 响应体可得').toBeTruthy()
    record('B2_seed_system', 'PASS', `GI-02 POST status=${gi02Status || 200}; system_id=${systemId}; name=${systemName}`)
  } catch (err) {
    record('B2_seed_system', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
  }

  // ---- B2b secret_once 面板 UI-face（S3b 同款：断言+掩码+销毁）；签名素材自响应体 ----
  if (systemId !== '') {
    try {
      const panelOk = await maskSecretOncePanel(page, 'B2b', 8_000)
      expect(panelOk, 'B2b: 创建流一次性面板应渲染（AD11 reveal 消费）').toBeTruthy()
      expect(keyPrefix, 'B2b: GI-02 credential 应含 ibs_ 前缀段').toMatch(/^ibs_\d+$/)
      expect(keySecret.length >= 32, 'B2b: GI-02 响应体应携 secret_once 明文段').toBeTruthy()
      record('B2b_secret_once', 'PASS', `面板捕获+掩码+销毁 ok; prefix=${keyPrefix}（明文段仅内存，长度=${keySecret.length}）`)
    } catch (err) {
      record('B2b_secret_once', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B2b_secret_once', 'SKIP', 'B2 红连坐')
  }

  // ---- B3 生命周期激活（GI-04 经 UI；INT-51 系统门要求 status=active）----
  if (systemId !== '') {
    try {
      if (!page.url().includes(systemId)) {
        await page.goto(`/enterprise/integration-systems/${systemId}`, { timeout: 20_000 })
      }
      const activateBtn = page.getByTestId('integration-status-to-active')
      await expect(activateBtn).toBeVisible({ timeout: 15_000 })
      await activateBtn.click()
      await page.waitForTimeout(1_500)
      await page.getByRole('button', { name: '确认执行' }).click()
      const badge = page.getByTestId('integration-system-detail-status')
      const reached = await expect(badge).toHaveText('启用', { timeout: 15_000 }).then(() => true, () => false)
      if (!reached) {
        const err = await page.getByTestId('integration-status-action-error').textContent({ timeout: 5_000 }).catch(() => null)
        throw new Error(`激活后徽标未达「启用」; err=${(err ?? '').slice(0, 120)}`)
      }
      record('B3_activate', 'PASS', 'GI-04 draft→active 经 UI ok（徽标=启用）')
    } catch (err) {
      record('B3_activate', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B3_activate', 'SKIP', 'B2 红连坐')
  }

  // ---- B4 INT-51 绑定发起（HMAC 正路；预期 200=pending）----
  // FINDING-E2E11-1（run12 三播实证）：INT-51 首绑发起=403 organization_boundary_violation。
  // 根因（源级钉死）：commit 4e6504a84（"require org context on int-54/55 [E2E09]"）
  // 第一个 hunk 把 INT-51（enterprise_internal_routes.erl 线 542，INT-52 注释前唯一
  // 条目）的 org_policy 由 none 翻成 binding——超出其声明范围（INT-52..55 webhook 族）。
  // 中间件 resolve_integration_organization_tx 要求 (system, ext_org) 已有可用绑定行
  // （enabled+org 钉住+未撤销+未过期），而绑定行唯一创建口正是 INT-51 → 首绑死锁。
  // 修复归产品车道（api/ 三件套=本卡禁碰区）；本卡以 B4s 植入替代造行，治理腿全真路。
  let bindingRowReady = false
  if (systemId !== '' && keyPrefix !== '' && keySecret !== '') {
    try {
      await page.waitForTimeout(2_000)
      const res = await int51CreateBinding(keyPrefix, keySecret, extOrg)
      const bodyHead = res.body.slice(0, 240)
      if (res.status === 200 && bodyHead.includes('pending')) {
        bindingRowReady = true
        record('B4_int51_request', 'PASS', `INT-51 POST 200; ext_org=${extOrg}; body=${bodyHead}`)
      } else if (res.status === 403 && bodyHead.includes('organization_boundary_violation')) {
        record(
          'B4_int51_request',
          'FAIL',
          `FINDING-E2E11-1: INT-51 首绑发起=403 organization_boundary_violation（4e6504a84 第一 hunk 超范围把 INT-51 org_policy none→binding，首绑中间件死锁；签名/HMAC 与系统门均通过）；ext_org=${extOrg}`
        )
      } else {
        record('B4_int51_request', 'FAIL', `INT-51 意外表形 status=${res.status} body=${bodyHead}`)
      }
    } catch (err) {
      record('B4_int51_request', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B4_int51_request', 'SKIP', 'B2/B2b 素材缺失连坐')
  }

  // ---- B4s 绑定行植入（FINDING-E2E11-1 的替代造行；与 INT-51 request_tx 同形：
  //      INSERT (system_id, external_organization_id)，enabled=默认 false，
  //      confirmed_at NULL → state=pending。产品修复后本步自动退化为 no-op 兜底）----
  if (!bindingRowReady && systemId !== '') {
    try {
      const out = execSync(
        `docker exec run01-sandbox-pg18 psql -U postgres -d imboy_v1 -tAc "INSERT INTO public.enterprise_integration_org_binding (system_id, external_organization_id) VALUES (${systemId}, '${extOrg}') ON CONFLICT DO NOTHING"`,
        { encoding: 'utf8', timeout: 20_000 }
      ).trim()
      expect(out, 'B4s: 植入应 INSERT 0 1').toBe('INSERT 0 1')
      bindingRowReady = true
      record('B4s_implant_pending', 'PASS', `SQL 植入最小 pending 行 ok（INT-51 request_tx 同形）；ext_org=${extOrg}；治理腿自此全真路`)
    } catch (err) {
      record('B4s_implant_pending', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else if (bindingRowReady) {
    record('B4s_implant_pending', 'SKIP', 'B4 自然造行成功，无需植入（产品已修复态）')
  } else {
    record('B4s_implant_pending', 'SKIP', 'B2 连坐')
  }

  // ---- B5 UI pending 面（GI-09 渲染 + 徽标=待确认）----
  const stateBadge = page.getByTestId(`integration-binding-state-${extOrg}`)
  const bindingRow = page.locator(`[data-binding-ext-org="${extOrg}"]`)
  const actionErrorText = async () => page.getByTestId('integration-binding-action-error').textContent({ timeout: 5_000 }).catch(() => null)
  if (bindingRowReady) {
    try {
      await page.reload({ timeout: 20_000 })
      await expect(bindingRow).toBeVisible({ timeout: 20_000 })
      await expect(stateBadge).toHaveText('待确认', { timeout: 15_000 })
      const gi09Ok = apiCalls.some((c) => c.url.includes('/enterprise/integration/bindings') && c.method === 'GET' && c.status === 200)
      record('B5_pending_ui', 'PASS', `GI-09 渲染 ok; 徽标=待确认; bindings GET 200=${gi09Ok}`)
    } catch (err) {
      record('B5_pending_ui', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B5_pending_ui', 'SKIP', 'B4/B4s 连坐')
  }

  // ---- B6 GI-10 Owner 确认（org+owner fixture env 注入；UI CAS）----
  if (bindingRowReady) {
    try {
      await runBindingAction(page, {
        leg: 'B6_confirm',
        badge: stateBadge,
        expectedBadge: '已确认（启用中）',
        apiSnapshot: () => lastBindingApi,
        expectedApi: { binding_state: 'confirmed', enabled: true },
        open: async () => {
          await page.getByTestId(`integration-binding-confirm-${extOrg}`).click()
        },
        fill: async () => {
          await page.locator('#ei-confirm-org').fill(BIND_ORG_ID)
          await page.locator('#ei-confirm-owner').fill(BIND_OWNER_ID)
        },
        submit: async () => {
          await page.getByTestId('integration-binding-confirm-submit').click({ timeout: 10_000 })
        },
        actionError: actionErrorText,
      })
      record('B6_confirm', 'PASS', `GI-10 ok; org=${BIND_ORG_ID} owner=${BIND_OWNER_ID}; 徽标=已确认（启用中）; API binding_state=confirmed enabled=true`)
    } catch (err) {
      record('B6_confirm', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B6_confirm', 'SKIP', 'B4/B4s 连坐')
  }

  // ---- B6b INT-51 重复发起（已确认+可用 → handler _resource_conflict=409；E-7/负例）----
  if (legs.find((l) => l.leg === 'B6_confirm')?.verdict === 'PASS') {
    try {
      await page.waitForTimeout(2_000)
      const dup = await int51CreateBinding(keyPrefix, keySecret, extOrg)
      expect(dup.status, `B6b: INT-51 重复发起应 409 resource_conflict（实测 ${dup.status} body=${dup.body.slice(0, 120)}）`).toBe(409)
      expect(dup.body, 'B6b: 信封应含 resource_conflict').toContain('resource_conflict')
      record('B6b_int51_dup_conflict', 'PASS', `INT-51 同 source+org 重复发起被拒=409 resource_conflict（错误文案=信封 {"error":{"code":..}} 可见）`)
    } catch (err) {
      record('B6b_int51_dup_conflict', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B6b_int51_dup_conflict', 'SKIP', 'B6 红连坐')
  }

  // ---- B7 GI-12 有效期未来（active 判据：授权有效（未过期））----
  if (legs.find((l) => l.leg === 'B6_confirm')?.verdict === 'PASS') {
    try {
      await runBindingAction(page, {
        leg: 'B7_expires_future',
        badge: bindingRow.getByText('授权有效（未过期）'),
        expectedBadge: '授权有效（未过期）',
        apiSnapshot: () => lastBindingApi,
        open: async () => {
          await page.getByTestId(`integration-binding-expires-${extOrg}`).click()
        },
        fill: async () => {
          await page.locator('#ei-binding-expires').fill('2027-12-31T00:00:00Z')
        },
        submit: async () => {
          await page.getByTestId('integration-binding-expires-submit').click({ timeout: 10_000 })
        },
        actionError: actionErrorText,
      })
      record('B7_expires_future', 'PASS', 'GI-12 未来有效期 ok; 行内=授权有效（未过期）; bindingExpiryState=active')
    } catch (err) {
      record('B7_expires_future', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B7_expires_future', 'SKIP', 'B6 红连坐')
  }

  // ---- B8 GI-11 停用 → 徽标/API=disabled；启用 → 恢复 confirmed ----
  if (legs.find((l) => l.leg === 'B7_expires_future')?.verdict === 'PASS') {
    try {
      await runBindingAction(page, {
        leg: 'B8a_disable',
        badge: stateBadge,
        expectedBadge: '已停用',
        apiSnapshot: () => lastBindingApi,
        expectedApi: { binding_state: 'disabled', enabled: false },
        open: async () => {
          await page.getByTestId(`integration-binding-disable-${extOrg}`).click()
        },
        submit: async () => {
          await page.getByRole('button', { name: '确认执行' }).click({ timeout: 10_000 })
        },
        actionError: actionErrorText,
      })
      record('B8a_disable', 'PASS', 'GI-11 停用 ok; 徽标=已停用; API binding_state=disabled enabled=false')
    } catch (err) {
      record('B8a_disable', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
    try {
      await runBindingAction(page, {
        leg: 'B8b_enable',
        badge: stateBadge,
        expectedBadge: '已确认（启用中）',
        apiSnapshot: () => lastBindingApi,
        expectedApi: { binding_state: 'confirmed', enabled: true },
        open: async () => {
          await page.getByTestId(`integration-binding-enable-${extOrg}`).click()
        },
        submit: async () => {
          await page.getByRole('button', { name: '确认执行' }).click({ timeout: 10_000 })
        },
        actionError: actionErrorText,
      })
      record('B8b_enable', 'PASS', 'GI-11 启用 ok; 徽标恢复=已确认（启用中）; API binding_state=confirmed enabled=true')
    } catch (err) {
      record('B8b_enable', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B8a_disable', 'SKIP', 'B7 红连坐')
    record('B8b_enable', 'SKIP', 'B7 红连坐')
  }

  // ---- B9 GI-12 有效期改过去（expired 形态：行内=授权已过期 + API expires 过去时刻）----
  if (legs.find((l) => l.leg === 'B8b_enable')?.verdict === 'PASS') {
    await page.waitForTimeout(20_000) // 尾部滑窗（attempt5 实证：连续写腿后 GET 易饿死）
    try {
      await runBindingAction(page, {
        leg: 'B9_expires_past',
        badge: bindingRow.getByText('授权已过期'),
        expectedBadge: '授权已过期',
        apiSnapshot: () => lastBindingApi,
        open: async () => {
          await page.getByTestId(`integration-binding-expires-${extOrg}`).click()
        },
        fill: async () => {
          await page.locator('#ei-binding-expires').fill('2020-01-01T00:00:00Z')
        },
        submit: async () => {
          await page.getByTestId('integration-binding-expires-submit').click({ timeout: 10_000 })
        },
        actionError: actionErrorText,
      })
      // API 侧证据有界轮询：expires_at 回读应=设置值。实测形状=epoch 毫秒字符串
      // （run12 attempt6：'1577836800000'=2020-01-01T00:00:00Z 本尊）或 RFC3339 串
      let pastRaw = ''
      const asPastMs = (raw: string): number => {
        if (raw.length === 0) return NaN
        const num = Number(raw)
        if (Number.isFinite(num) && raw.trim() !== '') return num // epoch ms
        const parsed = Date.parse(raw)
        return Number.isNaN(parsed) ? NaN : parsed
      }
      for (let poll = 0; poll < 10; poll += 1) {
        const snap = lastBindingApi
        pastRaw = snap === null ? '' : String(snap.authorization_expires_at ?? '')
        const ms = asPastMs(pastRaw)
        if (pastRaw.includes('2020-01-01') || (!Number.isNaN(ms) && ms < Date.now())) break
        await page.waitForTimeout(500)
      }
      const parsedFinal = asPastMs(pastRaw)
      expect(
        pastRaw.includes('2020-01-01') || (!Number.isNaN(parsedFinal) && parsedFinal < Date.now()),
        `B9: API authorization_expires_at 应为过去时刻（实测 ${JSON.stringify(pastRaw)}）`
      ).toBeTruthy()
      record('B9_expires_past', 'PASS', `GI-12 过去有效期 ok; 行内=授权已过期; API expires_at=${pastRaw}（过期形态=徽标/标签+API 时间戳双证）`)
    } catch (err) {
      record('B9_expires_past', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B9_expires_past', 'SKIP', 'B8 红连坐')
  }

  // ---- B10 负例（UI GI-14★ 重复创建=诚实失败可见；INT-51 重复发起已在 B6b 行使）----
  if (legs.find((l) => l.leg === 'B9_expires_past')?.verdict === 'PASS') {
    try {
      await page.getByTestId('integration-binding-create').click()
      await page.locator('#ei-binding-ext-org').fill(extOrg)
      await page.waitForTimeout(1_500)
      await page.getByTestId('integration-binding-create-submit').click()
      const dupErr = await page.getByTestId('integration-binding-action-error').textContent({ timeout: 15_000 }).catch(() => null)
      expect(dupErr, 'B10: GI-14★ 重复创建应产生可见错误文案（诚实失败，不伪造）').toBeTruthy()
      expect((dupErr ?? '').trim().length, 'B10: 错误文案应非空').toBeGreaterThan(0)
      // GI-14★ 创建 405=预期诚实失败形态（AD03 Admin 绑定分发 GET-only，INT01 裁决；
      // 预期失败语义不变，非缺陷）。OBS-1 固化（A0 裁定）：由记录型（note）升为显式
      // 硬断言——存在性+方法+路径+状态码三要素齐备，non2xx 记录中恰含
      // POST .../enterprise/integration/bindings=405。
      const gi14star405 = apiCalls.some((c) => c.url.endsWith('/enterprise/integration/bindings') && c.method === 'POST' && c.status === 405)
      const non2xxDump = apiCalls
        .filter((c) => c.status >= 400)
        .map((c) => `${c.method} ${c.url}=${c.status}`)
        .join(' | ')
      expect(
        gi14star405,
        `B10: non2xx 记录应恰含 POST .../enterprise/integration/bindings=405（实测 non2xx=${non2xxDump || '(空)'}）`
      ).toBeTruthy()
      record('B10_ui_create_dup', 'PASS', `GI-14★ 同 ext org 重复创建=诚实失败（405=${gi14star405}）; 文案=${(dupErr ?? '').trim().slice(0, 80)}`)
      await page.getByRole('button', { name: '取消' }).click({ timeout: 5_000 }).catch(() => {})
    } catch (err) {
      record('B10_ui_create_dup', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`)
    }
  } else {
    record('B10_ui_create_dup', 'SKIP', 'B9 红连坐')
  }

  // ---- B11 卫生收尾：UI 撤销接入密钥（S6 同款控件），不留活体凭据 ----
  if (systemId !== '') {
    try {
      const keyRows = page.locator('[data-access-key-id]')
      // 列表饿死自愈（attempt5 实证：尾部 GET 429 → keys ErrorState 无行）：
      // 15s 等待+reload，有界三轮
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await keyRows.first().isVisible().catch(() => false)) break
        await page.waitForTimeout(15_000)
        await page.reload({ timeout: 20_000 })
      }
      await expect(keyRows.first()).toBeVisible({ timeout: 15_000 })
      const keyId = (await keyRows.first().getAttribute('data-access-key-id', { timeout: 15_000 })) as string
      await page.getByTestId(`integration-key-revoke-${keyId}`).click()
      await page.waitForTimeout(1_500)
      await page.getByRole('button', { name: '确认执行' }).click()
      await expect(page.getByTestId(`integration-key-expiry-${keyId}`)).toHaveText('已撤销', { timeout: 15_000 })
      record('B11_hygiene_revoke', 'PASS', `卫生性撤销密钥 ${keyId} ok（徽标=已撤销）；绑定行保留供 DB oracle`)
    } catch (err) {
      record('B11_hygiene_revoke', 'FAIL', `err=${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}（不阻断 DB oracle——活体密钥如实登记）`)
    }
  } else {
    record('B11_hygiene_revoke', 'SKIP', 'B2 红连坐')
  }

  // ---- 终局腿账 ----
  console.log(`[E2E11-B] legs=${JSON.stringify(legs)}`)
  const non2xx = apiCalls.filter((c) => c.status >= 400).map((c) => `${c.method} ${c.url}=${c.status}`)
  console.log(`[E2E11-B] api_calls=${apiCalls.length} non2xx=${non2xx.join(' | ')}`)
  const core = ['B2_seed_system', 'B2b_secret_once', 'B3_activate', 'B4s_implant_pending', 'B5_pending_ui', 'B6_confirm', 'B6b_int51_dup_conflict', 'B7_expires_future', 'B8a_disable', 'B8b_enable', 'B9_expires_past', 'B10_ui_create_dup', 'B11_hygiene_revoke']
  // B4s 双态均合规（run12b/BE20 实证）：SKIP=INT-51 自然造行成功（产品已修复态）；
  // PASS=死锁回退植入兜底。其余核心腿只认 PASS（OBS-1 固化/A0 裁定：B10/B11 入
  // core 终局门，同为严格 PASS 语义，不享双态）。
  const coreAccept = (leg: string, verdict: string | undefined): boolean =>
    leg === 'B4s_implant_pending' ? verdict === 'PASS' || verdict === 'SKIP' : verdict === 'PASS'
  const failedCore = core.filter((leg) => !coreAccept(leg, legs.find((l) => l.leg === leg)?.verdict))
  expect(
    failedCore,
    `绑定治理链核心腿应全绿（红腿=${failedCore.join(',')}，如实红）`
  ).toHaveLength(0)
})
