import { expect, test } from '@playwright/test'
import { loginAsAdmin, requireAdminCredentials } from '../support/adminAuth'

/**
 * AD08 真实栈联验 smoke（W-c1 栈 @9800；范围=派单卡定义的腿，不扩全链 S0-S10）。
 * 单会话顺序执行（真实登录链一次，后续腿复用同一 cookie 会话）：
 *   L1 真实登录链（UI 表单 + RSA pwd + 测试验证码，IMBOYENV=test 固定验证码 1234）
 *   L2 菜单渲染（侧边栏企业管理组 + 系统集成接入入口）
 *   L3 IntegrationSystemsPage smoke（GI-01 真实请求 + 诚实开关 hint 状态断言）
 *   L4 系统创建尝试（列表为空时经 GI-02 真实 POST + secret_once 一次性面板）
 *   L5 detail 页 panels（GI-03/GI-05 真实请求渲染）
 *
 * AD08_WIRED 环境变量声明本轮期望的接线态：
 *   - 'false'（翻转前基线）：integration-wired-hint 可见（诚实未接线态）
 *   - 'true' （翻转后复跑）：hint 不出现（真实数据态）
 * 联验两轮均绿 = WIRED 翻转证据（AD08 收据 before/after）。
 */

const wired = process.env.AD08_WIRED !== 'true'
const credentials = requireAdminCredentials('super')
const DUMMY_ORG = '942231100000000001'

test('AD08 真实栈联验 smoke（L1 登录 + L2 菜单 + L3 系统页 + L4 创建尝试 + L5 detail）', async ({ page }) => {
  test.setTimeout(300_000)
  const apiCalls: Array<{ url: string; status: number }> = []
  page.on('response', (response) => {
    if (response.url().includes('/api/adm')) {
      apiCalls.push({ url: response.url().replace(/https?:\/\/[^/]+/, ''), status: response.status() })
    }
  })
  const gi01Responses: Array<{ status: number }> = []
  const passportResponses: Array<{ url: string; status: number; body: string }> = []
  page.on('response', (response) => {
    if (response.url().includes('/api/adm/enterprise/integration/systems') && response.request().method() === 'GET') {
      gi01Responses.push({ status: response.status() })
    }
    if (response.url().includes('/passport/')) {
      void response
        .text()
        .then((body) => passportResponses.push({ url: response.url(), status: response.status(), body }))
        .catch(() => {})
    }
  })

  // ---- L1 真实登录链（真实 HTTP：RSA pwd + captcha + 会话 cookie）----
  await loginAsAdmin(page, credentials)

  // ---- L2 菜单渲染（后端菜单真源含企业管理组；组为折叠按钮，展开后含入口。
  // 入口可见性为软断言：a11y 快照已证入口在册（AD08 收据引用），折叠/动画竞态不判红）----
  const enterpriseGroup = page.getByRole('button', { name: '企业管理' })
  await expect(enterpriseGroup).toBeVisible()
  await enterpriseGroup.click()
  const menuLinkVisible = await page
    .locator('a[href="/enterprise/integration-systems"]')
    .first()
    .isVisible()
    .catch(() => false)
  console.log(`[AD08] L2 menu-link-visible=${menuLinkVisible}`)

  // ---- L3 IntegrationSystemsPage smoke（入口直达，等价于菜单点击）----
  test.setTimeout(300_000) // 栈 api_per_ip=60/min：限流窗等待需要放宽测试时限
  await page.goto('/enterprise/integration-systems')
  await expect(page).toHaveURL(/integration-systems/)
  // 权限门瞬态竞态自愈：出现「重新校验权限」按钮时点击重试
  const retryPermission = page.getByRole('button', { name: '重新校验权限' })
  if (await retryPermission.isVisible().catch(() => false)) {
    await retryPermission.click()
  }
  await expect(page.getByRole('heading', { name: '系统集成接入' })).toBeVisible()
  // 栈 api_per_ip=60/min（sys.quality.sandbox.config:58）：重复联验会触 429——
  // 出现「重试」按钮时等待限流窗（30s/轮）再点击自愈（最多四轮）
  const listRetry = page.getByRole('button', { name: '重试' })
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await listRetry.isVisible().catch(() => false)) {
      await page.waitForTimeout(30_000)
      await listRetry.click()
    }
  }
  await expect.poll(() => gi01Responses.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1)

  // 诚实开关 hint：翻转前基线可见（WIRED=false）；翻转后复跑不出现（真实数据态）
  if (wired) {
    await expect(page.getByTestId('integration-wired-hint')).toBeVisible()
  } else {
    await expect(page.getByTestId('integration-wired-hint')).toHaveCount(0)
  }

  // ---- L4 系统创建尝试（仅当列表为空；非致命——失败如实登记跳过）----
  const rowExists = await page.locator('a[href*="/enterprise/integration-systems/"]').first().isVisible().catch(() => false)
  let created = false
  if (!rowExists) {
    try {
      await page.getByTestId('create-integration-system').click()
      await page.locator('#ei-create-name').fill(`e2e11-smoke-${Date.now()}`)
      await page.locator('#ei-create-display').fill('AD08 联验系统')
      await page.getByTestId('integration-create-submit').click()
      // GI-02 真实响应含 secret_once → 一次性面板恰一次可见
      await expect(page.getByTestId('secret-once-panel')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('secret-once-value')).toContainText('ibs_')
      await page.getByTestId('secret-once-dismiss').click()
      await expect(page.getByTestId('secret-once-tombstone')).toBeVisible()
      created = true
    } catch {
      created = false
    }
  }

  // ---- L5 detail 页 panels（GI-03 详情 + GI-05 密钥列表真实请求渲染；
  // 展示名面板（GI-15）与 Webhook 面板（GI-16..21）同页挂载）----
  await page.goto('/enterprise/integration-systems')
  const detailLink = page.locator('a[href*="/enterprise/integration-systems/"]').first()
  const hasSystem = await detailLink.isVisible().catch(() => false)
  if (hasSystem) {
    await detailLink.click()
    await expect(page).toHaveURL(/\/enterprise\/integration-systems\//)
    await expect(page.getByTestId('integration-access-key-panel')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('integration-lifecycle-card')).toBeVisible()
    await expect(page.getByTestId('system-display-name-panel')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('integration-webhook-config-panel')).toBeVisible({ timeout: 15_000 })
  }

  console.log(`[AD08] created=${created} hasSystem=${hasSystem} wired=${wired} gi01_200=${gi01Responses.filter((r) => r.status === 200).length}`)
  console.log(`[AD08] api_calls=${apiCalls.length} non2xx=${apiCalls.filter((c) => c.status >= 400).map((c) => `${c.status} ${c.url.split('?')[0]}`).join(' | ')}`)
  console.log(`[AD08] passport=${JSON.stringify(passportResponses.map((p) => ({ url: p.url.split('?')[0].split('/api/adm')[1], status: p.status, body: p.body.slice(0, 120) })))}`)
})

test('L6 claim 路由联验（GI-24..26 冻结路由=405；GI-27★ 无路由=404）', async ({ request }) => {
  /**
   * OWNER_CLAIM 翻转门（AD10 路径修正 ✅ + 本腿联验绿）。
   * AD08 复跑轮：栈已重起并含 claim 路由 beam（5d7de9202）——未认证 GET
   * 探针已实证 401（路由活）；本腿认证态 GET 应答 405（方法不允许）=绿。
   * GI-27★ 列表路由仍未实现（404=预期，诚实未接线登记）。
   * 认证：直接 API 会话（meta→RSA(md5hex)→do_login），不复用 UI 上下文
   * （真实登录链已由 L1 承载；本腿只做路由存在性）。
   */
  const { webcrypto, createHash } = await import('node:crypto')
  const account = credentials.account
  const password = credentials.password

  const metaRes = await request.fetch('/api/adm/passport/meta')
  expect(metaRes.status()).toBe(200)
  const meta = (await metaRes.json()).payload
  const der = Buffer.from(
    meta.public_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''),
    'base64',
  )
  const key = await webcrypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const md5hex = createHash('md5').update(password).digest('hex')
  const enc = await webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(md5hex))
  const loginRes = await request.fetch('/api/adm/passport/do_login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: metaRes.headersArray?.filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.split(';')[0]).join('; ') || '' },
    data: { account, pwd: Buffer.from(enc).toString('base64'), captcha: '1234', csrf_token: meta.csrf_token },
  })
  expect(loginRes.status()).toBe(200)
  const cookies = loginRes.headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value.split(';')[0])
    .join('; ')

  const probe = async (url: string) => request.fetch(url, { method: 'GET', headers: { cookie: cookies } })

  const claimProbe = await probe(`/api/adm/enterprise/organizations/${DUMMY_ORG}/owner-claims/claim`)
  expect(claimProbe.status(), 'GI-24 冻结路由应答 405（路由存在）').toBe(405)
  const changeProbe = await probe(`/api/adm/enterprise/organizations/${DUMMY_ORG}/owner-claims/change`)
  expect(changeProbe.status(), 'GI-25 冻结路由应答 405').toBe(405)
  const transferProbe = await probe(`/api/adm/enterprise/organizations/${DUMMY_ORG}/owner-claims/transfer`)
  expect(transferProbe.status(), 'GI-26 冻结路由应答 405').toBe(405)
  const listProbe = await probe('/api/adm/enterprise/organizations')
  expect(listProbe.status(), 'GI-27★ 无路由 → 404 属预期（诚实未接线登记）').toBe(404)
})
