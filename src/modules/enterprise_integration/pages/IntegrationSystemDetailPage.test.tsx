/**
 * S3b 根因定位（AD11 后续）：创建流 `?reveal=` → SecretOncePanel 消费链组件级单测。
 *
 * 背景：E2E11 run7-run10 五轮端到端 S3b 红（面板永不渲染），但 URL 携参正确、
 * 窗口 armed 先于 navigate、无 route 清仓、bundle 新鲜、零 JS 异常——根因单点化为
 * 「挂载时序竞态 or 组件逻辑缺陷」。本文件用 mock HTTP + 真实 secretOnetime 内存仓
 * 直接驱动 IntegrationSystemDetailPage，钉死各时序下的行为：
 *
 *  A. canonical（armOnce 先于挂载 + URL 带 ?reveal=）→ 面板必须渲染（组件主路径）；
 *  B. A + StrictMode（app 实际跑在 StrictMode）→ 面板仍渲染；
 *  C. 竞态（URL 带 ?reveal= 但窗口挂载后才武装）→ 面板不渲染（initializer 一次性语义）；
 *  D. 先挂载后补 search（同路由补 ?reveal=）→ 元素不重挂载 → 面板不渲染；
 *  E. numeric TSID（armOnce 传 number id）→ armOnce 静默 no-op（仓 0 窗口）→ 面板不渲染；
 *  F. 防重放（?reveal= 但从未武装）→ 无面板无墓碑（静默）；
 *  G. 销毁语义（A 流程点「我已保存」）→ 明文消失 + 墓碑挂载；
 *  H. SPA 导航全链仿真（armOnce → React Router navigate → detail 挂载）→ 面板渲染；
 *  I. 补挂载重判（无窗挂载 → 补武装 → 重新挂载）→ 面板出现（initializer 随重挂载重跑）。
 *
 * ⚠️ 反污染（OrganizationDetailPage.test.tsx 同款纪律）：不使用 bun mock.module；
 * 权限源经真实 useAdminPermission 的权威端点 `GET /rbac/me` 供料；sidebar 走全局
 * fetch stub；secretOnetime 是模块级纯内存仓，每个用例前后 clearAllSecrets() 复位。
 * 查询一律用 render() 返回的 view.*（本仓 bun+jsdom 环境不用 screen——见既有测试）。
 */
import '../../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import client from '@/services/api/client'
import { IntegrationSystemDetailPage } from './IntegrationSystemDetailPage'
import {
  armOnce,
  clearAllSecrets,
  dismissOnce,
  armedWindowCount,
  hasVisibleSecret,
} from '../api/secretOnetime'

type AnyFn = (..._args: unknown[]) => unknown
const mutableClient = client as unknown as { get: AnyFn }
const realGet = mutableClient.get
const realFetch = globalThis.fetch

const SYS_ID = '127322512098068480'
const ONCE_PLAINTEXT = 'plain-demo-9f2c1e7a4b8d'

const RBAC_PROFILE = {
  role_id: '1',
  role_ids: ['1'],
  permissions: ['enterprise_business:read', 'enterprise_business:write'],
  menu_paths: [],
}

const SYSTEM_DETAIL = {
  id: SYS_ID,
  name: 'e2e11-entity-system',
  display_name: 'E2E11 实体腿系统',
  status: 'draft',
  key_count: 1,
  binding_count: 0,
  configuration_version: 1,
  created_at: '2026-12-05T00:00:00Z',
  updated_at: '2026-12-05T00:00:00Z',
}

const KEY_ROW = {
  id: '127322512099999999999',
  credential_prefix: `ibs_${SYS_ID}`,
  status: 'active',
  version: 1,
  created_at: '2026-12-05T00:00:00Z',
}

/** GI-02 正路同款武装（public.ts createSystem 在 onSuccess 前的同一调用形状）。 */
function armIssueWindow(credentialId: unknown = SYS_ID, secret = ONCE_PLAINTEXT): number {
  return armOnce({
    credentialId: credentialId as string,
    credentialPrefix: `ibs_${String(credentialId)}`,
    secret,
    mode: 'issue',
  })
}

function envelope(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function stubClientGet(permissions = RBAC_PROFILE.permissions, bindings: unknown[] = []) {
  mutableClient.get = ((url: string) => {
    const u = String(url)
    if (u === '/rbac/me') return Promise.resolve(envelope({ ...RBAC_PROFILE, permissions }))
    if (u.endsWith(`/enterprise/integration/systems/${SYS_ID}`)) {
      return Promise.resolve(envelope(SYSTEM_DETAIL))
    }
    if (u.includes('/enterprise/integration/systems/') && u.endsWith('/keys')) {
      return Promise.resolve(envelope([KEY_ROW]))
    }
    if (u.includes('/enterprise/integration/bindings')) {
      return Promise.resolve(envelope({ items: bindings, total: bindings.length, page: 1, size: 10 }))
    }
    if (u.includes('/webhook')) {
      return Promise.resolve(envelope({ list: [], total: 0 }))
    }
    return Promise.resolve(envelope({}))
  }) as AnyFn
}

/** sidebar 模板 stub：权限判定实际由 /rbac/me 决定（OrganizationDetailPage 同款）。 */
function stubSidebarFetch() {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ code: 0, msg: 'ok', payload: { menus: [], version: '1.0', rbac: { roles: [] } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof globalThis.fetch
}

function queryCache() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function renderDetailAt(initialEntry: string, strict = false): RenderResult {
  const tree = (
    <QueryClientProvider client={queryCache()}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route
            path="/enterprise/integration-systems/:id"
            element={<IntegrationSystemDetailPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return strict ? render(<React.StrictMode>{tree}</React.StrictMode>) : render(tree)
}

/** 等页面挂载完成（system_id 徽标出现 = 初始化已跑过、查询已发起）。 */
async function waitForPageMounted(view: RenderResult) {
  await waitFor(() => {
    expect(view.getByText(`system_id=${SYS_ID}`)).toBeTruthy()
  })
}

/** H/I 场景的导航探针：模拟「armOnce → navigate」事件序（GI-02 onSuccess 同构）。 */
function NavProbe({ target }: { target: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" data-testid="probe-nav" onClick={() => navigate(target)}>
      go-detail
    </button>
  )
}

/** D 场景的地址探针：渲染当前 search（MemoryRouter 不写 jsdom 地址栏）。 */
function LocationProbe() {
  const { search } = useLocation()
  return <span data-testid="probe-location">{search}</span>
}

beforeEach(() => {
  clearAllSecrets()
  stubSidebarFetch()
  stubClientGet()
})

afterEach(() => {
  cleanup()
  mutableClient.get = realGet
  globalThis.fetch = realFetch
  clearAllSecrets()
})

it('已绑定且启用的来源可配置公告，Owner 确认无需前置', async () => {
  stubClientGet(RBAC_PROFILE.permissions, [{
    system_id: SYS_ID,
    external_organization_id: 'active-bound',
    organization_id: '123',
    org_display_name: '已绑定企业',
    binding_state: 'pending',
    enabled: true,
  }, {
    system_id: SYS_ID,
    external_organization_id: 'expired-bound',
    organization_id: '124',
    org_display_name: '已过期企业',
    binding_state: 'pending',
    authorization_expires_at: '2000-01-01T00:00:00Z',
    enabled: true,
  }])
  const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}`)
  await view.findByText('已绑定企业')
  expect(view.getAllByRole('button', { name: '公告目标', exact: true })).toHaveLength(1)
})

it('组织绑定仅用于目标定位/映射，停用确认明确不撤销系统 Root 凭据', async () => {
  stubClientGet(RBAC_PROFILE.permissions, [{
    system_id: SYS_ID,
    external_organization_id: 'confirmed-bound',
    organization_id: '123',
    org_display_name: '已确认企业',
    binding_state: 'confirmed',
    enabled: true,
    configuration_version: 1,
  }])
  const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}`)
  await view.findByText('已确认企业')
  expect(view.getByTestId('integration-binding-scope-hint').textContent).toContain('不会撤销系统 Root 凭据')
  const user = userEvent.setup()
  await user.click(view.getByTestId('integration-binding-disable-confirmed-bound'))
  expect(await view.findByText('停用绑定（非撤销凭据）')).toBeTruthy()
  expect(view.getByText(/不撤销系统 Root 凭据/)).toBeTruthy()
})

describe('IntegrationSystemDetailPage ?reveal= 消费链（S3b 根因定位）', () => {
  it('A·canonical：armOnce 先于带 ?reveal= 挂载 → SecretOncePanel 渲染明文', async () => {
    expect(armIssueWindow()).toBeGreaterThan(0)
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(view)
    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    expect(view.getByTestId('secret-once-value').textContent).toContain(ONCE_PLAINTEXT)
    expect(view.queryByTestId('secret-once-tombstone')).toBeNull()
  })

  it('B·StrictMode：同 A 包 StrictMode（app 实际运行态）→ 面板仍渲染', async () => {
    expect(armIssueWindow()).toBeGreaterThan(0)
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`, true)
    await waitForPageMounted(view)
    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    expect(view.getByTestId('secret-once-value').textContent).toContain(ONCE_PLAINTEXT)
  })

  it('C·武装竞态：URL 带 ?reveal= 但窗口挂载后才武装 → 面板不渲染（initializer 一次性）', async () => {
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(view)
    expect(view.queryByTestId('secret-once-panel')).toBeNull()
    // 挂载后补武装：窗口确实进了仓，但 initializer 已判 null → 面板不出现
    expect(armIssueWindow()).toBeGreaterThan(0)
    expect(hasVisibleSecret(SYS_ID)).toBe(true)
    expect(armedWindowCount()).toBe(1)
    expect(view.queryByTestId('secret-once-panel')).toBeNull()
    expect(view.queryByTestId('secret-once-tombstone')).toBeNull()
  })

  it('D·先挂载后补参：无参挂载 → 同路由补 search ?reveal= → 面板不渲染（元素不重挂载）', async () => {
    expect(armIssueWindow()).toBeGreaterThan(0)
    const view = render(
      <QueryClientProvider client={queryCache()}>
        <MemoryRouter initialEntries={[`/enterprise/integration-systems/${SYS_ID}`]}>
          <Routes>
            <Route
              path="/enterprise/integration-systems/:id"
              element={(
                <>
                  <LocationProbe />
                  <NavProbe target={`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`} />
                  <IntegrationSystemDetailPage />
                </>
              )}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    // 先无参挂载（initializer 判 null）→ 同路径补 ?reveal=：React Router 对同一路由
    // 只换 search 不重挂载元素 → useState initializer 不重跑 → 面板缺席（一次性语义）
    await waitForPageMounted(view)
    expect(view.queryByTestId('secret-once-panel')).toBeNull()
    expect(view.getByTestId('probe-location').textContent).toBe('')
    const user = userEvent.setup()
    await user.click(view.getByTestId('probe-nav'))
    await waitFor(() => {
      expect(view.getByTestId('probe-location').textContent).toContain(`reveal=${SYS_ID}`)
    })
    expect(view.getByText(`system_id=${SYS_ID}`)).toBeTruthy() // 页面仍挂载
    expect(view.queryByTestId('secret-once-panel')).toBeNull()
  })

  it('E·numeric TSID：armOnce 传 number id → 静默 no-op（仓 0 窗口）→ 面板不渲染', () => {
    const numericId = 127322512098068480 as unknown as string
    expect(armIssueWindow(numericId)).toBe(0)
    expect(armedWindowCount()).toBe(0)
    expect(hasVisibleSecret(String(numericId))).toBe(false)
  })

  it('F·防重放：?reveal= 在 URL 但从未武装 → 无面板无墓碑（静默）', async () => {
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(view)
    expect(view.queryByTestId('secret-once-panel')).toBeNull()
    expect(view.queryByTestId('secret-once-tombstone')).toBeNull()
  })

  it('G·销毁语义：A 流程点「我已保存」→ 明文消失 + 墓碑保持挂载', async () => {
    expect(armIssueWindow()).toBeGreaterThan(0)
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(view)
    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    const user = userEvent.setup()
    await user.click(view.getByTestId('secret-once-dismiss'))
    await waitFor(() => {
      expect(view.getByTestId('secret-once-tombstone')).toBeTruthy()
    })
    expect(view.queryByTestId('secret-once-value')).toBeNull()
    expect(hasVisibleSecret(SYS_ID)).toBe(false)
    expect(dismissOnce(SYS_ID)).toBe(false) // 已销毁：二次 dismiss 无窗可销
  })

  it('H·SPA 导航全链仿真：armOnce → React Router navigate → detail 挂载 → 面板渲染', async () => {
    // 与 GI-02 onSuccess 完全同构：窗口先武装，同一事件轮内 navigate
    expect(armIssueWindow()).toBeGreaterThan(0)
    const view = render(
      <QueryClientProvider client={queryCache()}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<NavProbe target={`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`} />} />
            <Route path="/enterprise/integration-systems/:id" element={<IntegrationSystemDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await user.click(view.getByTestId('probe-nav'))
    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    expect(view.getByTestId('secret-once-value').textContent).toContain(ONCE_PLAINTEXT)
  })

  it('I·补挂载重判：无窗挂载静默 → 补武装 → 重新挂载 → 面板出现', async () => {
    const first = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(first)
    expect(first.queryByTestId('secret-once-panel')).toBeNull()
    expect(armIssueWindow()).toBeGreaterThan(0)
    // 重挂载（离开再回/路由重进等价形态）→ initializer 重跑 → 面板出现
    cleanup()
    const second = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`)
    await waitForPageMounted(second)
    await waitFor(() => {
      expect(second.getByTestId('secret-once-panel')).toBeTruthy()
    })
    expect(second.getByTestId('secret-once-value').textContent).toContain(ONCE_PLAINTEXT)
  })
})


describe('IntegrationSystemDetailPage configuration permissions', () => {
  it('显示系统配置版本并限制只读账号的配置操作', async () => {
    stubClientGet(['enterprise_business:read'])
    const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}`)
    await waitForPageMounted(view)
    expect(await view.findByText('configuration_version: 1')).toBeTruthy()
    const controls = view.getAllByTestId(/^integration-status-to-/)
    expect(controls.length).toBeGreaterThan(0)
    for (const control of controls) {
      expect((control as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it('使用打开页面时的配置版本；收到冲突时不会自动重写', async () => {
    const post = spyOn(client, 'post').mockRejectedValue(
      Object.assign(new Error('version_conflict'), { code: 409, msg: 'version_conflict' }),
    )
    try {
      const view = renderDetailAt(`/enterprise/integration-systems/${SYS_ID}`)
      const active = await view.findByTestId('integration-status-to-active')
      await waitFor(() => expect((active as HTMLButtonElement).disabled).toBe(false))
      const user = userEvent.setup()
      await user.click(active)
      await user.click(await view.findByRole('button', { name: '确认执行' }))
      await waitFor(() => expect(view.getByTestId('integration-status-action-error')).toBeTruthy())
      expect(view.getByTestId('integration-status-action-error').textContent).toContain('version_conflict')
      expect(post).toHaveBeenCalledTimes(1)
      expect(post.mock.calls[0]?.[1]).toEqual({ status: 'active', expected_version: 1 })
      expect(view.getByText('configuration_version: 1')).toBeTruthy()
    } finally {
      post.mockRestore()
    }
  })
})
