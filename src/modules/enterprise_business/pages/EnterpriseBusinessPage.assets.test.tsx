/**
 * AC15-ADM-03（EWS-09 口径）—— 企业业务页「附件内容」Tab 专项组件测试。
 *
 * V3 下载直连（B01 冻结 §1/§3 + GAP-1 重签）组件层覆盖：
 *
 * ① 必填门：asset_id 与 actor_user_id 任一为空 → 拒绝发请求（toast 提示，无网络调用）；
 * ② 成功：同源 mint 出 60s 授权载荷 {url, expires_at, method:'GET'} → 浏览器
 *    直连 S3（credentials omit / redirect error / 零业务头）→ meta 区展示
 *    Content-Type/字节数 + 下载链接（blob: URL），且**不渲染任何存储地址 /
 *    object key / 签名 URL**（CS-03-A05 泄漏门，组件 DOM 级断言）；
 * ③ 失败（mint envelope 错误体）：解析出稳定 msg → ErrorState 呈现 + 重试；
 * ④ 载荷缺 url（旧代理合同未升级）：fail-closed 错误，不发 S3 请求（无静默
 *    代理回退），不渲染半截 meta；
 * ⑤ 请求参数合同：asset/:id/content 携带 workspace_id + actor_user_id 双判据；
 * ⑥ GAP-1：S3 4xx（Garage 过期=400）→ 重 mint 重试一次，仍失败才冒泡；
 * ⑦ G1：ObjectURL 有界回收——重新获取立即 revoke 旧 URL，卸载兜底 revoke。
 *
 * 替身说明（unit 层替身，非真实后端）：axios client 走内存 responder（mint），
 * S3 第二跳走 globalThis.fetch 内存 responder；blob 下载链接经
 * URL.createObjectURL stub（JSDOM 无实现）。输入驱动统一 userEvent
 * （fireEvent.change 与 React 受控组件 value tracker 不兼容，项目内既有口径）。
 */
import '../../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import client from '@/services/api/client'
import { EnterpriseBusinessPage } from './EnterpriseBusinessPage'

type AnyFn = (..._args: unknown[]) => unknown
type MutableClient = { get: AnyFn }
const mutableClient = client as unknown as MutableClient
const originalGet = mutableClient.get
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
const originalFetch = globalThis.fetch

const ORG_A = '1603940848519155'
const WS_A1 = '1603940848519156'
const ASSET_ID = '7100000000000000123'
const ACTOR_ID = '94213488575060'

/** V3 下载直连测试用 S3 presigned GET 目标（不含泄漏门正则敏感串）。 */
const S3_GET_URL = 'https://objects.example.test/bucket/eb/obj-x?X-Amz-Expires=60'
const DOWNLOAD_PAYLOAD = { url: S3_GET_URL, expires_at: 1900000000, method: 'GET' }

type GetCall = { url: string; params?: Record<string, unknown> }
let getCalls: GetCall[] = []

function envelope(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function pageEnvelope(list: unknown[]) {
  return envelope({ list, page: 1, size: 200, total: list.length, total_page: 1 })
}

const ORG_ROWS = [{ id: ORG_A, name: '甲公司', owner_id: 'u1', status: 'active' }]
const WS_ROWS = [{ id: WS_A1, name: '默认工作区' }]

function stubSidebarFetch() {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        code: 0,
        msg: 'ok',
        payload: {
          menus: [],
          version: '1',
          rbac: { roles: [{ id: '1', name: 'super_admin', description: '', permissions: ['enterprise_business:read'] }] },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof globalThis.fetch
}

/** S3 第二跳替身：按调用序回 status 序列（GAP-1 重签测试用）；非 S3 URL 透传
 * 给先前的 sidebar stub。 */
function installS3Fetcher(statuses: number[], bodies?: string[]) {
  const previousFetch = globalThis.fetch
  let call = 0
  const s3Calls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (!url.startsWith('https://')) return previousFetch(input, init)
    s3Calls.push({ url, init: (init ?? {}) as RequestInit })
    const status = statuses[Math.min(call, statuses.length - 1)]
    const body = bodies?.[Math.min(call, bodies.length - 1)] ?? 'png-bytes-fixture'
    call += 1
    return new Response(body, { status, headers: { 'Content-Type': 'image/png' } })
  }) as typeof globalThis.fetch
  return s3Calls
}

/** 基础 mock（无 asset 分支）：补充 asset mint responder 即覆盖附件链路。 */
function installMock(assetMintResponder?: () => unknown, mintError?: unknown) {
  mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
    getCalls.push({ url, params: config?.params })
    if (url === '/rbac/me') {
      return envelope({ role_id: '1', role_name: 'super_admin', permissions: ['enterprise_business:read'], menu_paths: [] })
    }
    if (url === '/organizations') return pageEnvelope(ORG_ROWS)
    if (url === `/organizations/${ORG_A}/workspaces`) return pageEnvelope(WS_ROWS)
    if (/^\/enterprise-business\/organizations\/[^/]+\/identities$/.test(url)) return envelope([])
    if (/\/assets\/.+\/content(?=\?|$)/.test(url)) {
      if (mintError !== undefined) throw mintError
      return envelope(assetMintResponder?.() ?? DOWNLOAD_PAYLOAD)
    }
    throw new Error(`unexpected GET url: ${url}`)
  }
}

function renderPage(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/enterprise-business" element={<EnterpriseBusinessPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** 打开「附件内容」Tab：先等权限门就绪（Tabs 挂载），再切换。 */
async function openAssetsTab(getByRole: (_t: string, _o: { name: string }) => HTMLElement) {
  await waitFor(() => {
    expect(getByRole('tab', { name: '附件内容' })).toBeTruthy()
  })
  await userEvent.setup().click(getByRole('tab', { name: '附件内容' }))
  const card = await waitFor(() => {
    const el = document.querySelector('[data-testid="eb-assets"]')
    expect(el).toBeTruthy()
    return el as HTMLElement
  })
  return within(card)
}

async function fillAndFetch(assets: ReturnType<typeof within>, assetId: string, actorId: string) {
  const user = userEvent.setup()
  await user.type(assets.getByLabelText(/附件 ID（asset_id）/), assetId)
  await user.type(assets.getByLabelText(/责任人 user ID/), actorId)
  await user.click(assets.getByRole('button', { name: /获取内容/ }))
}

let revokedUrls: string[] = []
let blobUrlSeq = 0

beforeEach(() => {
  document.body.innerHTML = ''
  getCalls = []
  revokedUrls = []
  blobUrlSeq = 0
  stubSidebarFetch()
  // JSDOM 无 createObjectURL：stub 成自增标识（断言下载链接指向内存副本）。
  URL.createObjectURL = (() => `blob:mock-${(blobUrlSeq += 1)}`) as typeof URL.createObjectURL
  URL.revokeObjectURL = ((url: string) => {
    revokedUrls.push(url)
  }) as typeof URL.revokeObjectURL
  installMock()
})

afterEach(() => {
  mutableClient.get = originalGet
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  globalThis.fetch = originalFetch
  cleanup()
})

describe('EnterpriseBusinessPage — 附件内容 Tab（AC15-ADM-03 / V3 直连）', () => {
  it('必填门：asset_id / actor_user_id 任一为空时拒绝发请求', async () => {
    const { getByRole } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    // 两个输入框均为空 → 点获取：不发 asset content 请求。
    await userEvent.setup().click(assets.getByRole('button', { name: /获取内容/ }))
    await waitFor(() => {
      // 停留空态（尚未获取），无 meta、无错误请求路径。
      expect(assets.getByText('尚未获取附件')).toBeTruthy()
    })
    expect(getCalls.some((c) => c.url.includes('/assets/'))).toBe(false)

    // 只填 asset_id 仍拒绝（actor_user_id 是后端 ACL 必填判据）。
    await userEvent.setup().type(assets.getByLabelText(/附件 ID（asset_id）/), ASSET_ID)
    await userEvent.setup().click(assets.getByRole('button', { name: /获取内容/ }))
    expect(getCalls.some((c) => c.url.includes('/assets/'))).toBe(false)
    expect(assets.getByText('尚未获取附件')).toBeTruthy()
  })

  it('成功获取：mint → S3 直连（零业务头）→ meta 展示 + blob 下载链接，且无存储地址/object key 泄漏', async () => {
    installMock(() => DOWNLOAD_PAYLOAD)
    const s3Calls = installS3Fetcher([200])
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)

    const meta = await waitFor(() => {
      const el = getByTestId('eb-asset-meta')
      expect(el).toBeTruthy()
      return el
    })
    expect(meta.textContent).toContain('image/png')
    // 字节数来自运行时 Blob.size（构造串长度），断言形态而非硬编码字面量。
    expect(meta.textContent).toMatch(/\d+ 字节/)
    // 下载链接 = 内存副本（blob: URL），不是存储 URL。
    const download = getByTestId('eb-asset-download') as HTMLAnchorElement
    expect(download.href).toMatch(/^blob:mock-/)
    // B01 §3：S3 直连零业务凭据（无 Cookie/Authorization 形状头）。
    expect(s3Calls).toHaveLength(1)
    expect(s3Calls[0]!.url).toBe(S3_GET_URL)
    expect(s3Calls[0]!.init.credentials).toBe('omit')
    expect(s3Calls[0]!.init.redirect).toBe('error')
    const s3Headers = s3Calls[0]!.init.headers as Record<string, string>
    expect(s3Headers.Cookie).toBeUndefined()
    expect(s3Headers.Authorization).toBeUndefined()
    // CS-03-A05 泄漏门（DOM 级）：附件成功态不渲染任何存储地址/object key/签名串。
    const zoneText = (getByTestId('eb-assets').textContent ?? '') + download.outerHTML
    expect(zoneText).not.toMatch(/object[_-]?key|storage|presign|s3|garage|access[_-]?key|signature=|X-Amz/i)
  })

  it('请求参数合同：content 查询串携带 workspace_id 与 actor_user_id（后端 ACL 双判据）', async () => {
    installMock(() => DOWNLOAD_PAYLOAD)
    installS3Fetcher([200])
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)
    await waitFor(() => {
      expect(getByTestId('eb-asset-meta')).toBeTruthy()
    })

    // public.ts fetchEbAssetContent 以 URLSearchParams 内联查询串构造请求。
    const assetCall = getCalls.find((c) => /\/assets\/.+\/content\?/.test(c.url))
    expect(assetCall).toBeDefined()
    expect(assetCall!.url.startsWith(`/enterprise-business/organizations/${ORG_A}/assets/${ASSET_ID}/content`)).toBe(true)
    expect(assetCall!.url).toContain(`workspace_id=${WS_A1}`)
    expect(assetCall!.url).toContain(`actor_user_id=${ACTOR_ID}`)
  })

  it('失败路径：mint envelope Blob 错误体解析出稳定 msg → ErrorState 呈现 + 可重试', async () => {
    let failFirst = true
    installS3Fetcher([200])
    // 首次 mint 抛 envelope Blob 错误体；重试走正常载荷。
    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      getCalls.push({ url, params: config?.params })
      if (/\/assets\/.+\/content(?=\?|$)/.test(url)) {
        if (failFirst) {
          failFirst = false
          throw { response: { data: new Blob([JSON.stringify({ code: 404, msg: 'asset_not_in_scope' })], { type: 'application/json' }) } }
        }
        return envelope(DOWNLOAD_PAYLOAD)
      }
      if (url === '/rbac/me') {
        return envelope({ role_id: '1', role_name: 'super_admin', permissions: ['enterprise_business:read'], menu_paths: [] })
      }
      if (url === '/organizations') return pageEnvelope(ORG_ROWS)
      if (url === `/organizations/${ORG_A}/workspaces`) return pageEnvelope(WS_ROWS)
      if (/^\/enterprise-business\/organizations\/[^/]+\/identities$/.test(url)) return envelope([])
      throw new Error(`unexpected GET url: ${url}`)
    }
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)

    await waitFor(() => {
      expect(getByTestId('eb-assets').textContent).toContain('附件获取失败：asset_not_in_scope')
    })
    // 失败态不渲染半截 meta。
    expect(document.querySelector('[data-testid="eb-asset-meta"]')).toBeNull()

    // 重试成功 → meta 就位（错误态退出）。
    await userEvent.setup().click(assets.getByRole('button', { name: /重试/ }))
    await waitFor(() => {
      expect(getByTestId('eb-asset-meta').textContent).toMatch(/\d+ 字节/)
    })
    expect(getCalls.filter((c) => /\/assets\/.+\/content(?=\?|$)/.test(c.url)).length).toBe(2)
  })

  it('载荷缺 url（旧代理合同未升级）→ fail-closed 错误，不发 S3 请求（无静默代理回退）', async () => {
    installMock(() => ({ blob_ref: 'legacy-proxy' }))
    const s3Calls = installS3Fetcher([200])
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)

    await waitFor(() => {
      expect(getByTestId('eb-assets').textContent).toContain('附件获取失败')
    })
    expect(document.querySelector('[data-testid="eb-asset-meta"]')).toBeNull()
    // 无静默代理回退：S3 直连零请求（载荷无效在发送前 fail-closed）。
    expect(s3Calls).toHaveLength(0)
  })

  it('GAP-1：S3 400（Garage 过期 "Date is too old"）→ 重 mint 重试一次后成功', async () => {
    installMock(() => DOWNLOAD_PAYLOAD)
    const s3Calls = installS3Fetcher([400, 200])
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)
    await waitFor(() => {
      expect(getByTestId('eb-asset-meta')).toBeTruthy()
    })
    // mint×2 + S3×2：首跳 4xx 只触发重签，不冒泡业务错误。
    expect(getCalls.filter((c) => /\/assets\/.+\/content(?=\?|$)/.test(c.url)).length).toBe(2)
    expect(s3Calls).toHaveLength(2)
  })

  it('GAP-1：S3 重签后仍 4xx → 冒泡明确错误（ErrorState 呈现，无半截 meta）', async () => {
    installMock(() => DOWNLOAD_PAYLOAD)
    installS3Fetcher([403, 403])
    const { getByRole, getByTestId } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)
    await waitFor(() => {
      expect(getByTestId('eb-assets').textContent).toContain('附件获取失败')
    })
    expect(getByTestId('eb-assets').textContent).toContain('重新获取')
    expect(document.querySelector('[data-testid="eb-asset-meta"]')).toBeNull()
    // mint×2 + S3×2（重签一次后仍失败才冒泡）。
    expect(getCalls.filter((c) => /\/assets\/.+\/content(?=\?|$)/.test(c.url)).length).toBe(2)
  })

  it('G1：重新获取立即 revoke 旧下载 URL；组件卸载兜底 revoke', async () => {
    installMock(() => DOWNLOAD_PAYLOAD)
    installS3Fetcher([200, 200])
    const { getByRole, getByTestId, unmount } = renderPage(`/enterprise-business?org=${ORG_A}&ws=${WS_A1}`)
    const assets = await openAssetsTab(getByRole)

    await fillAndFetch(assets, ASSET_ID, ACTOR_ID)
    await waitFor(() => {
      expect(getByTestId('eb-asset-meta')).toBeTruthy()
    })
    expect(revokedUrls).toHaveLength(0)
    const firstUrl = (getByTestId('eb-asset-download') as HTMLAnchorElement).href

    // 再次获取 → 旧 URL 立即 revoke（不再持有至页面卸载，G1 修复）。
    await userEvent.setup().click(assets.getByRole('button', { name: /获取内容/ }))
    await waitFor(() => {
      expect(revokedUrls).toContain(firstUrl)
    })

    // 卸载兜底：当前 URL 在 unmount 时 revoke。
    const secondUrl = (getByTestId('eb-asset-download') as HTMLAnchorElement).href
    unmount()
    expect(revokedUrls).toContain(secondUrl)
  })
})
