/**
 * 接入系统新建（GI-02）流程测试：填写表单 → POST /enterprise/integration/systems
 * → 跳转详情并携带一次性 reveal 参数；secret 不落 localStorage/sessionStorage。
 */
import '../../../test/setupDom'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import client from '@/services/api/client'
import { clearAllSecrets, hasVisibleSecret } from '../api/secretOnetime'
import { IntegrationSystemsPage } from './IntegrationSystemsPage'

type AnyFn = (..._args: unknown[]) => unknown
const mutableClient = client as unknown as { get: AnyFn; post: AnyFn }
const origGet = mutableClient.get
const origPost = mutableClient.post
const realFetch = globalThis.fetch

const SYS_ID = '127322512098068480'
const SECRET = 'synthetic-create-secret-3b8f1c' // gitleaks:allow
let calls: Array<{ method: string; url: string; body?: unknown }> = []

function envelope(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location-probe">{`${location.pathname}${location.search}`}</span>
}

function stubBase(permissions: string[]) {
  mutableClient.get = (async (url: string) => {
    const u = String(url)
    if (u === '/rbac/me') {
      return envelope({ role_id: '1', role_ids: ['1'], role_name: 'test', permissions, menu_paths: [] })
    }
    if (u.startsWith('/enterprise/integration/systems')) {
      return envelope({ items: [], total: 0, page: 1, size: 10 })
    }
    return envelope({})
  }) as AnyFn
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ code: 0, msg: 'ok', payload: { menus: [], version: '1.0', rbac: { roles: [] } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof globalThis.fetch
}

beforeEach(() => {
  calls = []
  clearAllSecrets()
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  mutableClient.get = origGet
  mutableClient.post = origPost
  globalThis.fetch = realFetch
  clearAllSecrets()
  cleanup()
})

describe('IntegrationSystemsPage · 新建系统', () => {
  it('创建成功：POST /systems，跳转详情 ?reveal=，secret 不落存储', async () => {
    stubBase(['enterprise_business:read', 'enterprise_business:write'])
    mutableClient.post = (async (url: string, body?: unknown) => {
      calls.push({ method: 'POST', url: String(url), body })
      return envelope({
        system: { id: SYS_ID, name: 'oa-gateway', display_name: 'OA 网关', status: 'draft', version: 1 },
        secret_once: { credential: `ibs_${SYS_ID}.${SECRET}`, mode: 'issue' },
      })
    }) as AnyFn

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } } })
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/enterprise/integration-systems']}>
          <Routes>
            <Route path="/enterprise/integration-systems" element={<IntegrationSystemsPage />} />
            <Route path="/enterprise/integration-systems/:id" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect((view.getByTestId('create-integration-system') as HTMLButtonElement).disabled).toBe(false)
    }, { timeout: 5000 })
    const user = userEvent.setup()
    await user.click(view.getByTestId('create-integration-system'))
    await user.type(view.getByLabelText(/系统机器名/), 'oa-gateway')
    await user.type(view.getByLabelText(/系统显示名/), 'OA 网关')
    await user.click(view.getByTestId('integration-create-submit'))

    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST')).toBe(true)
    })
    expect(calls[0]!.url).toBe('/enterprise/integration/systems')
    expect(calls[0]!.body).toEqual({ name: 'oa-gateway', display_name: 'OA 网关', expires_at: null })

    await waitFor(() => {
      expect(view.getByTestId('location-probe').textContent).toBe(
        `/enterprise/integration-systems/${SYS_ID}?reveal=${SYS_ID}`
      )
    }, { timeout: 5000 })
    expect(hasVisibleSecret(SYS_ID)).toBe(true)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('创建失败（名称非法 / 后端错误）：显示错误且不跳转', async () => {
    stubBase(['enterprise_business:read', 'enterprise_business:write'])
    mutableClient.post = (async (url: string, body?: unknown) => {
      calls.push({ method: 'POST', url: String(url), body })
      throw { code: 422, msg: 'invalid_name' }
    }) as AnyFn

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } } })
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/enterprise/integration-systems']}>
          <Routes>
            <Route path="/enterprise/integration-systems" element={<IntegrationSystemsPage />} />
            <Route path="/enterprise/integration-systems/:id" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect((view.getByTestId('create-integration-system') as HTMLButtonElement).disabled).toBe(false)
    }, { timeout: 5000 })
    const user = userEvent.setup()
    await user.click(view.getByTestId('create-integration-system'))
    await user.type(view.getByLabelText(/系统机器名/), 'oa-gateway')
    await user.type(view.getByLabelText(/系统显示名/), 'OA 网关')
    await user.click(view.getByTestId('integration-create-submit'))

    await waitFor(() => {
      expect(view.getByTestId('integration-create-error')).toBeTruthy()
    })
    expect(calls.length).toBe(1)
    expect(view.getByTestId('integration-create-error').textContent).not.toBe('')
    expect(view.queryByTestId('location-probe')).toBeNull()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })
})
