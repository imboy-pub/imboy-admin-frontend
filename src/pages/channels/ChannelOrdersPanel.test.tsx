import '../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChannelOrdersPanel } from './ChannelOrdersPanel'
import client from '../../services/api/client'
import { useAuthStore } from '../../stores/authStore'

type AnyFn = (..._args: unknown[]) => unknown
type MutableClient = { get: AnyFn; post: AnyFn }

const mutableClient = client as unknown as MutableClient
const originalGet = mutableClient.get
const originalPost = mutableClient.post
const originalFetch = globalThis.fetch

// sidebar 模板兜底（并行测试文件可能 mock.module 劫持 /rbac/me 主路径，
// useAdminPermission 随即回落 sidebar 角色模板；全局 fetch 仅服务 sidebar）。
function mockSidebarFetch(withRefundPermission: boolean) {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        code: 0,
        msg: 'ok',
        payload: {
          menus: [],
          version: '1.0',
          rbac: {
            roles: [
              {
                id: 1,
                name: 'super_admin',
                description: '',
                permissions: withRefundPermission
                  ? ['channels:read', 'channel_order_refund']
                  : ['channels:read'],
              },
            ],
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
}

function makeOrder(overrides: Record<string, unknown>) {
  return {
    id: '106791271148029953',
    channel_id: 8,
    user_id: '106791271148029952',
    order_no: 'CO20261208001',
    amount: 9.9,
    currency: 'CNY',
    status: 1,
    payment_method: 'wallet',
    payment_no: null,
    payment_at: null,
    subscription_start_at: null,
    subscription_end_at: null,
    expires_at: null,
    refund_reason: null,
    refund_at: null,
    created_at: '2026-12-01 10:00:00',
    updated_at: '2026-12-01 10:00:00',
    user: { id: '106791271148029952', account: 'u1', nickname: '买家甲', status: 1 },
    ...overrides,
  }
}

function ordersResponse(items: ReturnType<typeof makeOrder>[]) {
  return {
    data: {
      code: 0,
      msg: 'ok',
      payload: { items, page: 1, size: 10, total: items.length },
    },
  }
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ChannelOrdersPanel channelId="8" />
    </QueryClientProvider>
  )
}

describe('ChannelOrdersPanel', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    // 自持 authStore：权限门在 /rbac/me 被并行 mock 劫持时回落 role_id 模板。
    useAuthStore.setState({
      admin: {
        id: '106791271148029952',
        account: 'e2e_admin',
        nickname: 'e2e_admin',
        avatar: '',
        role_id: [1],
        status: 1,
        created_at: 0,
        last_login_at: 0,
        last_login_ip: '',
        login_count: 0,
      },
      isAuthenticated: true,
    })
  })

  afterEach(() => {
    mutableClient.get = originalGet
    mutableClient.post = originalPost
    globalThis.fetch = originalFetch
    useAuthStore.getState().logout()
    cleanup()
  })

  it('renders order rows with authoritative status badges', async () => {
    mockSidebarFetch(true)
    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              role_id: 1,
              role_ids: [1],
              role_name: 'super_admin',
              permissions: ['channels:read', 'channel_order_refund'],
              menu_paths: [],
            },
          },
        }
      }
      if (url === '/channel/8/orders') {
        return ordersResponse([
          makeOrder({ order_no: 'CO-PAID', status: 1 }),
          makeOrder({ order_no: 'CO-REFUNDING', status: 5 }),
          makeOrder({ order_no: 'CO-REFUNDED', status: 2 }),
        ])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    renderPanel()

    await waitFor(() => {
      expect(screen.getByText('CO-PAID')).toBeDefined()
    })
    // 状态徽标逐值对齐权威映射（含 refunding=5）
    expect(screen.getByText('已支付')).toBeDefined()
    expect(screen.getByText('退款中')).toBeDefined()
    expect(screen.getByText('已退款')).toBeDefined()
  })

  it('shows refund action only on paid(1)/refunding(5) rows and completes the refund flow', async () => {
    mockSidebarFetch(true)
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = []
    let ordersFetches = 0
    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              role_id: 1,
              role_ids: [1],
              role_name: 'super_admin',
              permissions: ['channels:read', 'channel_order_refund'],
              menu_paths: [],
            },
          },
        }
      }
      if (url === '/channel/8/orders') {
        ordersFetches += 1
        return ordersResponse([
          makeOrder({ order_no: 'CO-PAID', status: 1 }),
          makeOrder({ order_no: 'CO-REFUNDING', status: 5 }),
          makeOrder({ order_no: 'CO-REFUNDED', status: 2, refund_reason: '已退' }),
        ])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }
    mutableClient.post = async (url: string, body: Record<string, unknown>) => {
      postCalls.push({ url, body })
      return { data: { code: 0, msg: 'ok', payload: { order_no: body.order_no } } }
    }

    renderPanel()

    await waitFor(() => {
      expect(screen.getByText('CO-PAID')).toBeDefined()
    })

    // paid(1)/refunding(5) 各有一个退款按钮；refunded(2) 行无
    const refundButtons = screen.getAllByTitle('退款')
    expect(refundButtons.length).toBe(2)

    fireEvent.click(refundButtons[0] as HTMLElement)

    // 退款原因必填（后端 refund_reason 缺失返回 400）
    await waitFor(() => {
      expect(screen.getByText('确认退款')).toBeDefined()
    })
    const confirmBtn = screen.getByRole('button', { name: '确认退款' }) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)

    const reasonBox = screen.getByPlaceholderText('请输入退款原因') as HTMLTextAreaElement
    fireEvent.change(reasonBox, { target: { value: '运营代客退款' } })
    expect((screen.getByRole('button', { name: '确认退款' }) as HTMLButtonElement).disabled).toBe(
      false
    )

    const fetchesBefore = ordersFetches
    fireEvent.click(screen.getByRole('button', { name: '确认退款' }))

    await waitFor(() => {
      expect(postCalls.length).toBe(1)
    })
    expect(postCalls[0]?.url).toBe('/channel/order/refund')
    expect(postCalls[0]?.body).toEqual({ order_no: 'CO-PAID', refund_reason: '运营代客退款' })

    // 成功后 invalidate → 列表重新拉取
    await waitFor(
      () => {
        expect(ordersFetches).toBeGreaterThan(fetchesBefore)
      },
      { timeout: 3000 }
    )
  })

  it('hides refund actions without channel_order_refund permission', async () => {
    mockSidebarFetch(false)
    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              role_id: 1,
              role_ids: [1],
              role_name: 'ops',
              permissions: ['channels:read'],
              menu_paths: [],
            },
          },
        }
      }
      if (url === '/channel/8/orders') {
        return ordersResponse([makeOrder({ order_no: 'CO-PAID', status: 1 })])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    renderPanel()

    await waitFor(() => {
      expect(screen.getByText('CO-PAID')).toBeDefined()
    })
    expect(screen.queryByTitle('退款')).toBeNull()
  })

  it('renders the backend error message when refund is rejected', async () => {
    mockSidebarFetch(true)
    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              role_id: 1,
              role_ids: [1],
              role_name: 'super_admin',
              permissions: ['channels:read', 'channel_order_refund'],
              menu_paths: [],
            },
          },
        }
      }
      if (url === '/channel/8/orders') {
        return ordersResponse([makeOrder({ order_no: 'CO-BAD', status: 1 })])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }
    mutableClient.post = async () => ({
      data: { code: 1, msg: '订单状态不允许退款', payload: null },
    })

    renderPanel()

    await waitFor(() => {
      expect(screen.getByText('CO-BAD')).toBeDefined()
    })
    fireEvent.click(screen.getByTitle('退款') as HTMLElement)
    await waitFor(() => {
      expect(screen.getByText('确认退款')).toBeDefined()
    })
    fireEvent.change(screen.getByPlaceholderText('请输入退款原因'), {
      target: { value: '测试' },
    })
    fireEvent.click(screen.getByRole('button', { name: '确认退款' }))

    await waitFor(() => {
      expect(screen.getByText(/订单状态不允许退款/)).toBeDefined()
    })
  })
})
