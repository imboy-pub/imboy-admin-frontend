/**
 * 真实浏览器 E2E：Admin 企业应用治理（`/enterprise/applications*`）。
 *
 * 口径：Chromium 真实浏览器 + 真实应用代码（React 路由守卫 / RBAC 门 /
 * 组件 / 服务层熔断）；`/api/adm/*` 全部由 `page.route` 以确定性合成响应提供，
 * 不需要真实后端与真实凭据。本 spec 不使用 `test.skip`。
 *
 * R11/R15 清理后的覆盖范围（旧 application credential 面板与凭证端点已退役）：
 *   ① 主链：登录 → 列表 → 详情（生命周期治理/身份映射/审计）→ 状态变更 + 审计可见，
 *      且详情页不含任何旧凭证面板/动作、零 `/credentials` 请求；
 *   ② 边界：全程 0 次 `/api/internal/v1/*` 与 `/api/v1/*` 请求（INV-2/INV-3）；
 *   ③ 投递与健康度：无 payload/secret，含后端违规掺 payload 的熔断负例；
 *   ④ 聚合面 404：诚实失败提示，不伪造数据；
 *   ⑤ 推送 token 明文不回显（只展示不可逆指纹）；
 *   ⑥ 无权限拒绝链：ops_admin 只读可读不可写（0 写请求）、服务端 403 显示失败、
 *      audit_admin 无权限直链被拒到 /forbidden。
 */
import { expect, test, type Page, type Route } from '@playwright/test'

const ORG = '9100000000000000001'
const APP = '9100000000000000002'

const PAYLOAD_CANARY = 'CANARY-PAYLOAD-MUST-NEVER-RENDER'
const PUSH_TOKEN_PROBE = 'SYNTHETIC-PUSH-TOKEN-PROBE-0001-not-a-real-device-credential'

const PERM_READ = 'enterprise_business:read'
const PERM_WRITE = 'enterprise_business:write'

// 测试专用 RSA **公钥**（SPKI），非秘密；行尾 gitleaks:allow 与既有写法一致。
const TEST_LOGIN_PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\n'
  + 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAp9Ki9Sre7Ttb5Utauzgo0l8n7qvFWGl2zcTSFbEhN46pmVKuTBaA1MDvo/KUmnVg7PQiJ8aBHCtg9YUR3xtRtS4/UmL64emHvpueyogcnToZtRVb2Mca+8/0I5aeQK2cjiQ+LYrlz2vqZsT4B+hbuLagkv1yq8tvFsBQ5f242Gn/DqoAPhct2ut9m7Auwvom8Z14FJ5T7prz+RGX8SOJHEmjd4KFux/bwm+izOnI4M7Q1GWhofMpYGMX7UZZsm7XZxX8IKnizbW5r8FVf/LHD5GMLg9tFn+QAJmM429kEVhIMz+kCX9PN5me3PzFlU8q8RbrpwJn2/gawK4ebKHcNQIDAQAB\n'
  + '-----END PUBLIC KEY-----' // gitleaks:allow

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Role = 'super' | 'readonly' | 'none'

type GovernanceState = {
  role: Role
  appVersion: number
  appStatus: 'draft' | 'active' | 'disabled' | 'archived'
  identities: Array<{
    id: string
    external_user_id: string
    user_id: string
    status: string
    created_at: string
    updated_at: string
  }>
  audits: Array<Record<string, unknown>>
  leakPayload: boolean
  writeCalls: string[]
  serverDeniesWrites: boolean
  internalCalls: string[]
  credentialCalls: string[]
}

function freshState(role: Role): GovernanceState {
  return {
    role,
    appVersion: 4,
    appStatus: 'active',
    identities: [],
    audits: [],
    leakPayload: false,
    writeCalls: [],
    serverDeniesWrites: false,
    internalCalls: [],
    credentialCalls: [],
  }
}

function rolePermissions(role: Role): string[] {
  if (role === 'super') return [PERM_READ, PERM_WRITE, 'settings:view', 'dashboard:view']
  if (role === 'readonly') return [PERM_READ, 'dashboard:view']
  return []
}

function roleId(role: Role): string {
  if (role === 'super') return '1'
  if (role === 'readonly') return '2'
  return '3'
}

function envelope(payload: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify({ code: 0, msg: 'ok', payload }) }
}

function apiError(code: number, msg: string) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify({ code, msg, payload: null }) }
}

function httpStatus(status: number, msg: string) {
  return { status, contentType: 'application/json', body: JSON.stringify({ code: status, msg, payload: null }) }
}

function auditEntry(action: string, before: Record<string, unknown>, after: Record<string, unknown>) {
  return {
    id: `${action}-${Math.random().toString(36).slice(2, 8)}`,
    action,
    actor_account: 'e2e@example.invalid',
    target_kind: 'application',
    target_id: APP,
    created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    before,
    after,
  }
}

const ADM = '/api/adm'

async function installGovernanceRoutes(page: Page, state: GovernanceState) {
  page.on('request', (request) => {
    const url = request.url()
    if (url.includes('/api/internal/') || url.includes('/api/v1/')) {
      state.internalCalls.push(url)
    }
    if (url.includes('/api/adm/') && url.includes('/credentials')) {
      state.credentialCalls.push(`${request.method()} ${url}`)
    }
  })

  await page.route(`**${ADM}/admin/config/features*`, (route) =>
    route.fulfill(envelope({ appeal: false, channel: true, moment: true, report: true, feedback: true }))
  )
  await page.route(`**${ADM}/moment/report/list*`, (route) =>
    route.fulfill(envelope({ list: [], size: 1, total: 0, page: 1, total_pages: 0 }))
  )
  await page.route(`**${ADM}/feedback/index*`, (route) =>
    route.fulfill(envelope({ list: [], size: 1, total: 0, page: 1 }))
  )
  await page.route(`**${ADM}/setup/status*`, (route) => route.fulfill(envelope({ initialized: true })))
  await page.route(`**${ADM}/passport/meta*`, (route) =>
    route.fulfill(
      envelope({ csrf_token: 'e2e-csrf', public_key: TEST_LOGIN_PUBLIC_KEY, system_name: 'IMBoy Admin E2E' })
    )
  )
  await page.route(`**${ADM}/passport/captcha*`, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(TINY_PNG_BASE64, 'base64') })
  )
  await page.route(`**${ADM}/passport/do_login*`, (route) =>
    route.fulfill(
      envelope({
        id: '1',
        account: 'e2e-admin',
        nickname: 'E2E 管理员',
        avatar: '',
        role_id: roleId(state.role),
        next: '/dashboard',
      })
    )
  )
  await page.route(`**${ADM}/current*`, (route) =>
    route.fulfill(
      envelope({ id: '1', account: 'e2e-admin', nickname: 'E2E 管理员', avatar: '', role_id: roleId(state.role), status: 1 })
    )
  )
  await page.route(`**${ADM}/rbac/me*`, (route) =>
    route.fulfill(
      envelope({
        role_id: roleId(state.role),
        role_ids: [roleId(state.role)],
        role_name: state.role,
        permissions: rolePermissions(state.role),
        menu_paths: ['/enterprise/applications'],
      })
    )
  )
  await page.route(`**${ADM}/admin/config/sidebar*`, (route) =>
    route.fulfill(
      envelope({
        title: 'IMBoy Admin E2E',
        items: [
          { path: '/dashboard', icon: 'LayoutDashboard', label: '仪表盘', roles: ['1', '2', '3'] },
          {
            label: '企业业务',
            icon: 'Briefcase',
            children: [
              {
                path: '/enterprise/applications',
                icon: 'ShieldCheck',
                label: '企业应用治理',
                roles: ['1', '2'],
                permission: PERM_READ,
              },
            ],
          },
        ],
        rbac: { roles: [] },
      })
    )
  )

  const base = `${ADM}/enterprise/organizations/${ORG}/applications`
  const writeGuard = (route: Route): boolean => {
    const url = route.request().url()
    state.writeCalls.push(`${route.request().method()} ${url}`)
    if (state.serverDeniesWrites) {
      void route.fulfill(httpStatus(403, 'forbidden'))
      return false
    }
    if (state.role !== 'super') {
      void route.fulfill(apiError(403, 'forbidden'))
      return false
    }
    return true
  }

  await page.route(`**${base}?*`, async (route) => {
    await route.fulfill(
      envelope({
        items: [
          {
            id: APP,
            organization_id: ORG,
            name: 'OA 集成应用（合成）',
            status: state.appStatus,
            version: state.appVersion,
            created_at: '2026-09-01 10:00:00',
            updated_at: '2026-09-20 10:00:00',
          },
        ],
        total: 1,
        page: 1,
        size: 10,
      })
    )
  })

  await page.route(`**${base}/${APP}/identities*`, async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill(envelope(state.identities))
      return
    }
    if (method === 'POST') {
      if (!writeGuard(route)) return
      const body = route.request().postDataJSON() as { external_user_id?: string; user_id?: string }
      const row = {
        id: `910000000000000001${state.identities.length + 1}`,
        external_user_id: String(body.external_user_id ?? ''),
        user_id: String(body.user_id ?? ''),
        status: 'active',
        created_at: '2026-09-22 10:00:00',
        updated_at: '2026-09-22 10:00:00',
      }
      state.identities = [...state.identities, row]
      await route.fulfill(envelope(row))
      return
    }
    if (!writeGuard(route)) return
    const external = new URL(route.request().url()).searchParams.get('external_user_id') ?? ''
    state.identities = state.identities.map((row) =>
      row.external_user_id === external ? { ...row, status: 'removed' } : row
    )
    await route.fulfill(envelope({ external_user_id: external, status: 'removed' }))
  })

  await page.route(`**${base}/${APP}/delivery-stats`, async (route) =>
    route.fulfill(
      envelope({ total: 12, success: 9, retry: 2, dead: 1, pending: 0, success_rate: 0.9, dead_letter_rate: 0.1 })
    )
  )

  await page.route(`**${base}/${APP}/deliveries*`, async (route) => {
    const row: Record<string, unknown> = {
      id: '9300000000000000001',
      event_id: '9300000000000000002',
      event_type: 'message.created',
      status: 'retry',
      attempt_count: 2,
      endpoint_generation: 3,
      ledger_version: 5,
      replay_of: null,
      correlation_id: 'corr-1',
      next_retry_at: '2026-09-22 10:05:00',
      last_error_class: 'timeout',
      created_at: '2026-09-22 10:00:00',
      terminal_at: '',
    }
    if (state.leakPayload) row.payload = PAYLOAD_CANARY
    await route.fulfill(envelope([row]))
  })

  await page.route(`**${base}/${APP}/audit-logs*`, async (route) => route.fulfill(envelope(state.audits)))

  await page.route(`**${base}/${APP}/status`, async (route) => {
    if (!writeGuard(route)) return
    const body = route.request().postDataJSON() as { status?: string; expected_version?: number }
    const next = body.status as GovernanceState['appStatus']
    const prev = state.appStatus
    state.appStatus = next
    state.appVersion += 1
    state.audits = [auditEntry('application_status_changed', { status: prev }, { status: next }), ...state.audits]
    await route.fulfill(envelope({ id: APP, status: next, version: state.appVersion }))
  })

  await page.route(`**${base}/${APP}`, async (route) => {
    await route.fulfill(
      envelope({
        id: APP,
        organization_id: ORG,
        name: 'OA 集成应用（合成）',
        status: state.appStatus,
        version: state.appVersion,
        created_at: '2026-09-01 10:00:00',
        updated_at: '2026-09-20 10:00:00',
        description: 'E2E 合成数据（无 PII）',
        owner_application_key: 'oa-e2e-demo',
      })
    )
  })
}

async function login(page: Page) {
  await page.goto('/login')
  await expect(page.getByLabel('账号', { exact: true })).toBeVisible()
  await page.getByLabel('账号', { exact: true }).fill('e2e-admin')
  await page.getByLabel('密码', { exact: true }).fill('NotARealPassword1')
  await page.getByLabel('验证码', { exact: true }).fill('1234')
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page).toHaveURL(/\/dashboard(?:\?.*)?$/)
}

async function openGovernance(page: Page) {
  await page.goto('/enterprise/applications')
  await expect(page.locator('[data-page="enterprise-applications"]')).toBeVisible()
  await page.getByLabel('组织 ID（organization_id）').fill(ORG)
  await expect(page.getByRole('button', { name: '详情' }).first()).toBeVisible({ timeout: 15_000 })
}

async function openDetail(page: Page) {
  await page.getByRole('button', { name: '详情' }).first().click()
  await expect(page.locator('[data-page="enterprise-application-detail"]')).toBeVisible()
  await expect(page.getByTestId('application-governance-card')).toBeVisible({ timeout: 15_000 })
}

async function confirmAction(page: Page, testId: string) {
  await page.getByTestId(testId).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '确认执行' }).click()
}

function storageText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const dump = (storage: Storage): string => {
      const parts: string[] = []
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i)
        if (key === null) continue
        parts.push(`${key}=${storage.getItem(key) ?? ''}`)
      }
      return parts.join('\n')
    }
    return `${dump(window.localStorage)}\n${dump(window.sessionStorage)}\n${window.location.href}`
  })
}

test.describe('企业应用治理主链（R11 后）', () => {
  test('登录 → 列表 → 详情治理 → 状态变更 + 审计可见 + 无旧凭证入口 + 零 internal/v1', async ({ page }) => {
    const state = freshState('super')
    await installGovernanceRoutes(page, state)
    await login(page)
    await openGovernance(page)
    await expect(page.getByTestId(`app-status-${APP}`).first()).toContainText('启用')
    await openDetail(page)

    // 详情页保留治理/身份/审计三块，且不再挂载旧凭证面板或签发/轮换/撤销入口
    await expect(page.getByTestId('identity-panel')).toBeVisible()
    await expect(page.getByTestId('audit-trail-panel')).toBeVisible()
    await expect(page.getByTestId('credential-panel')).toHaveCount(0)
    await expect(page.getByTestId('secret-once-panel')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /签发凭证|轮换|撤销凭证/ })).toHaveCount(0)

    // 生命周期治理：active → disabled（二次确认），审计刷新可见 before/after
    await confirmAction(page, 'lifecycle-to-disabled')
    await expect(page.getByTestId('governance-feedback')).toContainText('生命周期已变更')
    await expect(page.getByTestId('application-status')).toContainText('停用')
    await expect(page.getByTestId('audit-action-application_status_changed')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('audit-before-status')).toContainText('active')
    await expect(page.getByTestId('audit-after-status')).toContainText('disabled')
    expect(state.writeCalls.some((call) => call.startsWith('POST ') && call.endsWith(`/${APP}/status`))).toBe(true)

    // 边界：全程 0 次 internal/v1 与旧凭证端点请求
    expect(state.internalCalls).toEqual([])
    expect(state.credentialCalls).toEqual([])
  })

  test('旧凭据历史审计仍可读（credential_issued 历史动作标签）', async ({ page }) => {
    const state = freshState('super')
    state.audits = [
      auditEntry(
        'credential_issued',
        {},
        { credential_prefix: 'masked-historical-prefix' }
      ),
    ]
    await installGovernanceRoutes(page, state)
    await login(page)
    await openGovernance(page)
    await openDetail(page)
    await expect(page.getByTestId('audit-action-credential_issued')).toBeVisible()
    await expect(page.getByText('签发凭证（历史）')).toBeVisible()
    await expect(page.getByTestId('credential-panel')).toHaveCount(0)
  })

  test('投递与健康度：无 payload / 无 secret（含后端违规掺 payload 的熔断负例）', async ({ page }) => {
    const state = freshState('super')
    await installGovernanceRoutes(page, state)
    await login(page)
    await page.goto(`/enterprise/applications/${APP}/deliveries?org_id=${ORG}`)
    await expect(page.locator('[data-page="enterprise-deliveries"]')).toBeVisible()

    await expect(page.getByTestId('delivery-health-panel')).toBeVisible()
    await expect(page.getByRole('heading', { name: '成功率' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '死信' })).toBeVisible()
    await expect(page.getByText('90%')).toBeVisible()
    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain(PAYLOAD_CANARY)
    const headers = await page.locator('[data-testid="delivery-health-panel"] th').allInnerTexts()
    expect(headers.join(',')).not.toMatch(/payload|body|content/i)

    state.leakPayload = true
    await page.reload()
    await expect(page.getByText(/熔断/)).toBeVisible({ timeout: 15_000 })
    const afterLeak = await page.locator('body').innerText()
    expect(afterLeak).not.toContain(PAYLOAD_CANARY)
  })

  test('聚合面 404：诚实失败提示，不伪造数据', async ({ page }) => {
    const state = freshState('super')
    await installGovernanceRoutes(page, state)
    await page.route(`**${ADM}/enterprise/organizations/${ORG}/applications?*`, (route) =>
      route.fulfill(httpStatus(404, 'not_found'))
    )
    await login(page)
    await page.goto('/enterprise/applications')
    await page.getByLabel('组织 ID（organization_id）').fill(ORG)

    await expect(page.getByText(/资源不存在或不在当前组织作用域内/)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: '详情' })).toHaveCount(0)
  })

  test('推送 token 明文不回显（只展示不可逆指纹）', async ({ page }) => {
    const state = freshState('super')
    await installGovernanceRoutes(page, state)
    await page.route(`**${ADM}/admin/push_token/list*`, (route) =>
      route.fulfill(
        envelope({
          list: [
            {
              user_id: '9100000000000000005',
              device_id: 'e2e-device-001',
              device_type: 'phone',
              platform: 'android',
              token: PUSH_TOKEN_PROBE,
              created_at: '2026-09-22 10:00:00',
              updated_at: '2026-09-22 10:00:00',
            },
          ],
          total: 1,
          page: 1,
          size: 10,
        })
      )
    )

    await login(page)
    await page.goto('/settings/push-tokens')
    await expect(page.getByText('推送 Token 管理')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('9100000000000000005')).toBeVisible()

    const bodyText = await page.locator('body').innerText()
    expect(bodyText.indexOf(PUSH_TOKEN_PROBE)).toBe(-1)
    expect(bodyText).not.toContain(PUSH_TOKEN_PROBE.slice(0, 20))
    const html = await page.content()
    expect(html.indexOf(PUSH_TOKEN_PROBE)).toBe(-1)
    const titles = await page.$$eval('[title]', (nodes) =>
      nodes.map((node) => node.getAttribute('title') ?? '').join('|')
    )
    expect(titles).not.toContain(PUSH_TOKEN_PROBE)
    expect(await storageText(page)).not.toContain(PUSH_TOKEN_PROBE)
    await expect(page.getByText(`:${PUSH_TOKEN_PROBE.length}`)).toBeVisible()
  })

  test('ops_admin（只读）：可读不可写；全程 0 个写请求、0 个旧凭证请求', async ({ page }) => {
    const state = freshState('readonly')
    await installGovernanceRoutes(page, state)
    await login(page)
    await openGovernance(page)
    await openDetail(page)

    await expect(page.getByTestId('identity-panel')).toBeVisible()
    await expect(page.getByTestId('governance-readonly-hint')).toBeVisible()
    await expect(page.getByTestId('lifecycle-to-disabled')).toBeDisabled()
    await expect(page.getByTestId('identity-panel').getByRole('button', { name: '绑定' })).toBeDisabled()
    await expect(
      page.getByTestId('identity-panel').getByLabel('external_user_id（OA 侧唯一标识）')
    ).toBeDisabled()

    await page.getByTestId('lifecycle-to-disabled').click({ force: true })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)

    expect(state.writeCalls).toEqual([])
    expect(state.internalCalls).toEqual([])
    expect(state.credentialCalls).toEqual([])
  })

  test('服务端 403（可写角色被拒）：页面显示失败，不产生成功态', async ({ page }) => {
    const state = freshState('super')
    state.serverDeniesWrites = true
    await installGovernanceRoutes(page, state)
    await login(page)
    await openGovernance(page)
    await openDetail(page)

    await confirmAction(page, 'lifecycle-to-disabled')
    await expect(page.getByTestId('governance-feedback')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('governance-feedback')).toContainText('权限')
    await expect(page.getByTestId('application-status')).toContainText('启用')
    expect(state.writeCalls.length).toBeGreaterThan(0)
  })

  test('audit_admin（无 enterprise_business 权限）：直链被拒到 /forbidden', async ({ page }) => {
    const state = freshState('none')
    await installGovernanceRoutes(page, state)
    await login(page)
    await page.goto('/enterprise/applications')

    await expect(page).toHaveURL(/\/forbidden$/)
    await expect(page.locator('[data-page="enterprise-applications"]')).toHaveCount(0)

    await page.goto(`/enterprise/applications/${APP}?org_id=${ORG}`)
    await expect(page).toHaveURL(/\/forbidden$/)
    expect(state.writeCalls).toEqual([])
    expect(state.internalCalls).toEqual([])
  })
})

test.describe('系统集成绑定语义（Root 凭据边界）', () => {
  test('绑定停用/解绑文案明示不撤销系统 Root 凭据', async ({ page }) => {
    const state = freshState('super')
    await installGovernanceRoutes(page, state)
    const SYS = '9100000000000000003'
    await page.route('**/api/adm/enterprise/integration/**', (route) =>
      route.fulfill(envelope({ items: [], total: 0, page: 1, size: 10 }))
    )
    await page.route('**/api/adm/enterprise/integration/systems/' + SYS, (route) =>
      route.fulfill(
        envelope({
          id: SYS,
          name: 'binding-semantics-sys',
          display_name: '绑定语义系统',
          status: 'active',
          key_count: 0,
          binding_count: 1,
          configuration_version: 1,
          created_at: '2026-12-17T00:00:00Z',
          updated_at: '2026-12-17T00:00:00Z',
        })
      )
    )
    await page.route('**/api/adm/enterprise/integration/bindings*', (route) =>
      route.fulfill(
        envelope({
          items: [{
            system_id: SYS,
            external_organization_id: 'binding-semantics-ext',
            organization_id: '123',
            org_display_name: '绑定语义企业',
            binding_state: 'confirmed',
            enabled: true,
            configuration_version: 1,
          }],
          total: 1,
          page: 1,
          size: 10,
        })
      )
    )
    await login(page)
    await page.goto('/enterprise/integration-systems/' + SYS)
    await expect(page.getByTestId('integration-binding-scope-hint')).toContainText('不会撤销系统 Root 凭据')
    await page.getByTestId('integration-binding-disable-binding-semantics-ext').click()
    await expect(page.getByText('停用绑定（非撤销凭据）')).toBeVisible()
    await expect(page.getByText(/不撤销系统 Root 凭据/)).toBeVisible()
  })
})
