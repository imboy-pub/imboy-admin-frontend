/**
 * 系统接入密钥面板（AccessKeyPanel）DOM 级测试。
 *
 * R11 验收证据：系统凭据管理可用（新建 / 轮换 / 撤销 / 错误反馈 / 敏感值不持久化），
 * 旧应用凭据入口已移除（见 enterprise_apps 的契约与接线测试）。
 */
import '../../../test/setupDom'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import React from 'react'
import client from '@/services/api/client'
import { clearAllSecrets } from '../api/secretOnetime'
import { AccessKeyPanel } from './AccessKeyPanel'

type AnyFn = (..._args: unknown[]) => unknown
const mutableClient = client as unknown as { get: AnyFn; post: AnyFn; delete: AnyFn }
const origGet = mutableClient.get
const origPost = mutableClient.post
const origDelete = mutableClient.delete
const realFetch = globalThis.fetch

const SYS = '127322512098068480'
const KEY = '127322512099999999999'
const NEW_KEY = '127322512099999999998'
const SECRET_ISSUE = 'synthetic-issue-secret-9f2c1e7a' // gitleaks:allow
const SECRET_ROTATE = 'synthetic-rotate-secret-7a1e2c9f' // gitleaks:allow
const WRITE = 'enterprise_business:write'

const PROFILE = {
  role_id: '1',
  role_ids: ['1'],
  role_name: 'test',
  menu_paths: [],
}

type Call = { method: string; url: string; body?: unknown }
let calls: Call[] = []
let keyRows: Array<Record<string, unknown>> = []

function envelope(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function keyRow(id: string, prefix: string, status = 'active') {
  return {
    id,
    credential_prefix: prefix,
    status,
    version: 1,
    created_at: '2026-12-05T00:00:00Z',
  }
}

function issuedPayload(keyId: string, prefix: string, secret: string, mode: 'issue' | 'rotate') {
  return {
    key: keyRow(keyId, prefix),
    secret_once: {
      credential: `${prefix}.${secret}`,
      mode,
      ...(mode === 'rotate' ? { rotated_from_prefix: `ibs_${SYS}` } : {}),
    },
  }
}

function stubSession(permissions: string[]) {
  mutableClient.get = (async (url: string) => {
    const u = String(url)
    if (u === '/rbac/me') return envelope({ ...PROFILE, permissions })
    if (u.endsWith(`/systems/${SYS}/keys`)) return envelope(keyRows)
    return envelope({})
  }) as AnyFn
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ code: 0, msg: 'ok', payload: { menus: [], version: '1.0', rbac: { roles: [] } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof globalThis.fetch
}

function stubWrites(
  onPost?: (url: string, body?: unknown) => unknown,
  onDelete?: (url: string) => unknown
) {
  mutableClient.post = (async (url: string, body?: unknown) => {
    calls.push({ method: 'POST', url: String(url), body })
    if (onPost) return envelope(onPost(String(url), body))
    return envelope({})
  }) as AnyFn
  mutableClient.delete = (async (url: string) => {
    calls.push({ method: 'DELETE', url: String(url) })
    if (onDelete) return envelope(onDelete(String(url)))
    return envelope({ ok: true })
  }) as AnyFn
}

function wrap(permissions: string[], systemArchived = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } } })
  stubSession(permissions)
  return render(
    <QueryClientProvider client={qc}>
      <AccessKeyPanel systemId={SYS} systemArchived={systemArchived} />
    </QueryClientProvider>
  )
}

function clickConfirm() {
  const confirm = document.querySelector('[role="alertdialog"] button:last-child') as HTMLButtonElement | null
  expect(confirm).not.toBeNull()
  fireEvent.click(confirm!)
}

beforeEach(() => {
  calls = []
  keyRows = []
  clearAllSecrets()
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  mutableClient.get = origGet
  mutableClient.post = origPost
  mutableClient.delete = origDelete
  globalThis.fetch = realFetch
  clearAllSecrets()
  cleanup()
})

describe('AccessKeyPanel · 系统凭据管理', () => {
  it('只读角色：签发 / 轮换 / 撤销全部 disabled + 只读提示', async () => {
    keyRows = [keyRow(KEY, `ibs_${SYS}`)]
    const view = wrap(['enterprise_business:read'])
    await waitFor(() => {
      expect(view.getByTestId(`integration-key-rotate-${KEY}`)).toBeTruthy()
    })
    expect(view.getByTestId('integration-key-readonly-hint')).toBeTruthy()
    expect((view.getByTestId('integration-key-issue') as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByTestId(`integration-key-rotate-${KEY}`) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByTestId(`integration-key-revoke-${KEY}`) as HTMLButtonElement).disabled).toBe(true)
  })

  it('新建/签发：POST /keys → 明文 secret 只展示一次且不落任何存储', async () => {
    stubWrites(() => issuedPayload(NEW_KEY, `ibs_${SYS}`, SECRET_ISSUE, 'issue'))
    const view = wrap(['enterprise_business:read', WRITE])
    await waitFor(() => {
      expect((view.getByTestId('integration-key-issue') as HTMLButtonElement).disabled).toBe(false)
    }, { timeout: 5000 })

    fireEvent.click(view.getByTestId('integration-key-issue'))
    clickConfirm()

    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    const post = calls.find((call) => call.method === 'POST')
    expect(post?.url).toBe(`/enterprise/integration/systems/${SYS}/keys`)
    expect(view.getByTestId('secret-once-value').textContent).toBe(SECRET_ISSUE)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET_ISSUE)

    // 点击「我已保存」后明文永不回显（墓碑）
    fireEvent.click(view.getByTestId('secret-once-dismiss'))
    expect(view.queryByTestId('secret-once-value')).toBeNull()
    expect(document.body.textContent).not.toContain(SECRET_ISSUE)
  })

  it('轮换：POST /keys/:id/rotate → 新 secret 一次性展示', async () => {
    keyRows = [keyRow(KEY, `ibs_${SYS}`)]
    stubWrites((url) =>
      url.endsWith(`/keys/${KEY}/rotate`)
        ? issuedPayload(NEW_KEY, `ibs_new_${SYS}`, SECRET_ROTATE, 'rotate')
        : {}
    )
    const view = wrap(['enterprise_business:read', WRITE])
    await waitFor(() => {
      expect(view.getByTestId(`integration-key-rotate-${KEY}`)).toBeTruthy()
    })

    fireEvent.click(view.getByTestId(`integration-key-rotate-${KEY}`))
    clickConfirm()

    await waitFor(() => {
      expect(view.getByTestId('secret-once-panel')).toBeTruthy()
    })
    const post = calls.find((call) => call.method === 'POST')
    expect(post?.url).toBe(`/enterprise/integration/systems/${SYS}/keys/${KEY}/rotate`)
    expect(view.getByTestId('secret-once-value').textContent).toBe(SECRET_ROTATE)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('撤销：DELETE /keys/:id（二次确认后发出）', async () => {
    keyRows = [keyRow(KEY, `ibs_${SYS}`)]
    stubWrites(undefined, () => ({ ok: true }))
    const view = wrap(['enterprise_business:read', WRITE])
    await waitFor(() => {
      expect(view.getByTestId(`integration-key-revoke-${KEY}`)).toBeTruthy()
    })

    fireEvent.click(view.getByTestId(`integration-key-revoke-${KEY}`))
    clickConfirm()

    await waitFor(() => {
      expect(calls.some((call) => call.method === 'DELETE')).toBe(true)
    })
    expect(calls.find((call) => call.method === 'DELETE')?.url).toBe(
      `/enterprise/integration/systems/${SYS}/keys/${KEY}`
    )
  })

  it('错误反馈：写失败显示错误且不出现一次性 secret 面板', async () => {
    mutableClient.post = (async (url: string) => {
      calls.push({ method: 'POST', url: String(url) })
      throw { code: 500, msg: 'server_error' }
    }) as AnyFn
    const view = wrap(['enterprise_business:read', WRITE])

    await waitFor(() => {
      expect((view.getByTestId('integration-key-issue') as HTMLButtonElement).disabled).toBe(false)
    }, { timeout: 5000 })
    fireEvent.click(view.getByTestId('integration-key-issue'))
    clickConfirm()

    await waitFor(() => {
      expect(view.getByTestId('integration-key-action-error')).toBeTruthy()
    })
    expect(view.getByTestId('integration-key-action-error').textContent).not.toBe('')
    expect(view.queryByTestId('secret-once-value')).toBeNull()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('归档系统：写入口全部关闭并显示归档提示', async () => {
    keyRows = [keyRow(KEY, `ibs_${SYS}`)]
    const view = wrap(['enterprise_business:read', WRITE], true)
    await waitFor(() => {
      expect(view.getByTestId(`integration-key-rotate-${KEY}`)).toBeTruthy()
    }, { timeout: 5000 })
    expect(view.getByTestId('integration-key-archived-hint')).toBeTruthy()
    expect((view.getByTestId('integration-key-issue') as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByTestId(`integration-key-rotate-${KEY}`) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByTestId(`integration-key-revoke-${KEY}`) as HTMLButtonElement).disabled).toBe(true)
  })
})
