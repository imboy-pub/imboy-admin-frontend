import '../../../test/setupDom'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import client from '@/services/api/client'
import { WRITE_PERMISSION } from '../api/contracts'
import * as contracts from '../api/webhookContracts'

mock.module('../api/webhookContracts', () => ({ ...contracts, WEBHOOK_BACKEND_WIRED: true }))
const { WebhookConfigPanel } = await import('./WebhookConfigPanel')
const { WebhookDeliveryPanel } = await import('./WebhookDeliveryPanel')

const SYSTEM = '1942412345678901234'
const WEBHOOK = '1942412345678901235'
const ORG = '1942412345678901236'
const DELIVERY = '1942412345678901237'
const TS = '2026-12-03T17:10:00+08:00'
const NO_RESPONSE = { code: -1, msg: '网络错误' }

const webhook = {
  id: WEBHOOK,
  system: { id: SYSTEM, name: 'source-01', display_name: '来源系统' },
  organization_id: ORG,
  source_kind: 'integration_system',
  url: 'https://example.invalid/webhook',
  events: ['file.confirmed'],
  status: 'enabled',
  endpoint_generation: 1,
  configuration_version: 4,
  last_rotated_at: null,
  created_at: TS,
  updated_at: TS,
}
const delivery = {
  delivery_id: DELIVERY,
  event_type: 'file.confirmed',
  status: 'dead',
  attempt_count: 3,
  next_retry_at: null,
  webhook_host: 'example.invalid',
  endpoint_generation: 1,
  created_at: TS,
  source: { kind: 'integration_system', id: SYSTEM, display: '来源系统' },
  replay_of: null,
}

const originalFetch = globalThis.fetch
let cache: QueryClient

function reply(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function stubGets(role: '1' | '2') {
  return spyOn(client, 'get').mockImplementation(async (url) => {
    if (url === '/rbac/me') return reply({ role_id: role, permissions: [WRITE_PERMISSION] })
    if (url === contracts.WEBHOOK_ENDPOINTS.list(SYSTEM)) return reply({ items: [webhook], total: 1, page: 1, size: 10 })
    if (url.startsWith('/enterprise/integration/bindings')) {
      return reply({ items: [{
        system_id: SYSTEM,
        external_organization_id: 'external-01',
        organization_id: ORG,
        org_display_name: '验收企业',
        binding_state: 'confirmed',
        enabled: true,
        authorization_expires_at: null,
        configuration_version: 1,
      }], total: 1, page: 1, size: 100 })
    }
    if (url === contracts.WEBHOOK_ENDPOINTS.detail(SYSTEM, WEBHOOK)) return reply(webhook)
    if (url === contracts.WEBHOOK_ENDPOINTS.deliveries()) return reply({ items: [delivery], has_more: false, next_cursor: null })
    throw new Error('unexpected GET in Webhook retry test')
  })
}

function signingReply(mode: 'issue' | 'rotate') {
  return reply({
    webhook,
    secret_once: { webhook_id: WEBHOOK, mode, secret: 'whsec_' + (mode === 'issue' ? 'T' : 'R').repeat(43), generated_at: TS },
  })
}

function renderConfig() {
  return render(
    <QueryClientProvider client={cache}>
      <WebhookConfigPanel systemId={SYSTEM} systemActive />
    </QueryClientProvider>
  )
}

function renderDeliveries() {
  return render(
    <QueryClientProvider client={cache}>
      <WebhookDeliveryPanel systemId={SYSTEM} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  globalThis.fetch = (async () => new Response(JSON.stringify({
    code: 0, msg: 'ok', payload: { menus: [], rbac: { roles: [] } },
  }), { status: 200 })) as typeof globalThis.fetch
})

afterEach(() => {
  cleanup()
  cache.clear()
  globalThis.fetch = originalFetch
  mock.restore()
})

describe('已确认 Webhook 请求的重试', () => {
  it('GI-16 超时后确认重试使用初次提交的创建数据及幂等键', async () => {
    stubGets('1')
    const post = spyOn(client, 'post').mockRejectedValueOnce(NO_RESPONSE).mockResolvedValueOnce(signingReply('issue'))
    const view = renderConfig()

    const create = view.getByTestId('integration-webhook-create') as HTMLButtonElement
    await waitFor(() => expect(create.disabled).toBe(false))
    fireEvent.click(create)
    await view.findByRole('option', { name: '验收企业' })
    fireEvent.change(view.getByLabelText('企业', { selector: 'select' }), { target: { value: ORG } })
    const address = view.getByRole('textbox', { name: 'HTTPS 回调地址' })
    const form = address.closest('form')
    if (form === null) throw new Error('Webhook 创建表单未挂载')
    fireEvent.input(address, { target: { value: webhook.url } })
    const subscribe = view.getByRole('checkbox', { name: 'file.confirmed' }) as HTMLInputElement
    fireEvent.click(subscribe)
    expect((address as HTMLInputElement).value).toBe(webhook.url)
    expect(subscribe.checked).toBe(true)
    expect((within(form).getByRole('button', { name: '创建订阅' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.submit(form)
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '创建订阅' }))
    const retry = await view.findByRole('button', { name: '重试上次请求' })
    // 草稿编辑不能改变上次已经确认并发送的请求。
    fireEvent.input(address, { target: { value: 'https://example.invalid/draft' } })
    fireEvent.click(retry)
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '创建订阅' }))

    await view.findByText('创建 Webhook 订阅：已完成')
    expect(post).toHaveBeenCalledTimes(2)
    const [initial, retried] = post.mock.calls
    expect(initial?.[1]).toEqual({ organization_id: ORG, url: webhook.url, events: ['file.confirmed'] })
    expect(initial?.[2]?.headers?.['Idempotency-Key']).toBeTruthy()
    expect(initial).toEqual(retried)
  })

  it('GI-19 网络响应丢失后重试保持请求路径、请求体和幂等键', async () => {
    stubGets('1')
    const post = spyOn(client, 'post').mockRejectedValueOnce(NO_RESPONSE).mockResolvedValueOnce(signingReply('rotate'))
    const view = renderConfig()

    fireEvent.click(await view.findByRole('button', { name: '查看详情' }))
    const firstRotate = await view.findByRole('button', { name: '轮换签名密钥' })
    await waitFor(() => expect((firstRotate as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(firstRotate)
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '轮换签名密钥' }))
    fireEvent.click(await view.findByRole('button', { name: '重试上次请求' }))
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '轮换签名密钥' }))

    await view.findByText('轮换 Webhook 签名密钥：已完成')
    expect(post).toHaveBeenCalledTimes(2)
    const [initial, retried] = post.mock.calls
    expect(initial?.[0]).toBe(contracts.WEBHOOK_ENDPOINTS.rotate(SYSTEM, WEBHOOK))
    expect(initial?.[2]?.headers?.['Idempotency-Key']).toBeTruthy()
    expect(initial).toEqual(retried)
  })

  it('GI-23 网络响应丢失后沿用幂等键，只有明确成功才报告已入队', async () => {
    stubGets('1')
    const post = spyOn(client, 'post').mockRejectedValueOnce(NO_RESPONSE).mockResolvedValueOnce(reply({ replayed: true }))
    const view = renderDeliveries()

    fireEvent.click(await view.findByRole('button', { name: '重放投递' }))
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '重放投递' }))
    const retry = await view.findByRole('button', { name: '重试上次请求' })
    expect(view.queryByText('重放 Webhook 投递：已加入重放队列')).toBeNull()
    fireEvent.click(retry)
    fireEvent.click(within(await view.findByRole('alertdialog')).getByRole('button', { name: '重放投递' }))

    await view.findByText('重放 Webhook 投递：已加入重放队列')
    expect(post).toHaveBeenCalledTimes(2)
    const [initial, retried] = post.mock.calls
    expect(initial?.[0]).toBe(contracts.WEBHOOK_ENDPOINTS.replay(DELIVERY))
    expect(initial?.[2]?.headers?.['Idempotency-Key']).toBeTruthy()
    expect(initial).toEqual(retried)
  })

  it('持写权限的角色 2 可以查看投递但看不到重放入口', async () => {
    stubGets('2')
    const post = spyOn(client, 'post').mockResolvedValue(reply({ replayed: true }))
    const view = renderDeliveries()

    await view.findByText(delivery.event_type)
    await waitFor(() => expect(cache.getQueryData(['rbac', 'me', 'permission-gate'])).toMatchObject({
      role_id: '2', permissions: [WRITE_PERMISSION],
    }))
    expect(view.queryByRole('button', { name: '重放投递' })).toBeNull()
    expect(post).not.toHaveBeenCalled()
  })
})
