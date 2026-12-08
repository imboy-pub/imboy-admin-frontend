import '../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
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

function rbacMeResponse(permissions: string[]) {
  return {
    data: {
      code: 0,
      msg: 'ok',
      payload: {
        role_id: 1,
        role_ids: [1],
        role_name: 'super_admin',
        permissions,
        menu_paths: [],
      },
    },
  }
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/channels/8']}>
        <ChannelOrdersPanel channelId="8" />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function findButton(view: { baseElement: HTMLElement }, text: string): HTMLButtonElement {
  const button = Array.from(view.baseElement.querySelectorAll('button')).find(
    (btn) => btn.textContent === text
  )
  if (!button) throw new Error(`button not found: ${text}`)
  return button as HTMLButtonElement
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
        return rbacMeResponse(['channels:read', 'channel_order_refund'])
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

    let view: ReturnType<typeof renderPanel>
    await act(async () => {
      view = renderPanel()
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('CO-PAID')
    })
    // 状态徽标逐值对齐权威映射（含 refunding=5 → 退款中）
    expect(view.container.textContent).toContain('CO-REFUNDING')
    expect(view.container.textContent).toContain('CO-REFUNDED')
    expect(view.container.textContent).toContain('已支付')
    expect(view.container.textContent).toContain('退款中')
    expect(view.container.textContent).toContain('已退款')
  })

  it('shows refund action only on paid(1)/refunding(5) rows and completes the refund flow', async () => {
    mockSidebarFetch(true)
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = []
    let ordersFetches = 0
    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return rbacMeResponse(['channels:read', 'channel_order_refund'])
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

    let view: ReturnType<typeof renderPanel>
    await act(async () => {
      view = renderPanel()
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('CO-PAID')
    })

    // paid(1)/refunding(5) 各有一个退款按钮；refunded(2) 行无。
    // DataTable 桌面表格与移动卡片双渲染，统计收窄到桌面表格内。
    const refundButtons = Array.from(
      view.baseElement.querySelectorAll('table button[title="退款"]')
    )
    expect(refundButtons.length).toBe(2)

    await act(async () => {
      fireEvent.click(refundButtons[0] as HTMLElement)
    })

    // 退款原因必填（后端 refund_reason 缺失返回 400）
    await waitFor(() => {
      expect(document.body.textContent).toContain('退款确认')
    })
    const confirmBtn = findButton(view, '确认退款')
    expect(confirmBtn.disabled).toBe(true)

    const reasonBox = view.baseElement.querySelector('textarea') as HTMLTextAreaElement
    expect(reasonBox).toBeDefined()
    await act(async () => {
      fireEvent.input(reasonBox, { target: { value: '运营代客退款' } })
    })
    expect(findButton(view, '确认退款').disabled).toBe(false)

    const fetchesBefore = ordersFetches
    await act(async () => {
      fireEvent.click(findButton(view, '确认退款'))
    })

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
        return rbacMeResponse(['channels:read'])
      }
      if (url === '/channel/8/orders') {
        return ordersResponse([makeOrder({ order_no: 'CO-PAID', status: 1 })])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    let view: ReturnType<typeof renderPanel>
    await act(async () => {
      view = renderPanel()
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('CO-PAID')
    })
    expect(view.queryByTitle('退款')).toBeNull()
  })

  it('surfaces the backend rejection message via error toast (sonner spy)', async () => {
    mockSidebarFetch(true)
    const errorToasts: string[] = []
    const originalToastError = toast.error
    toast.error = ((...args: unknown[]) => {
      errorToasts.push(String(args[0]))
    }) as typeof toast.error

    mutableClient.get = async (url: string) => {
      if (url === '/rbac/me') {
        return rbacMeResponse(['channels:read', 'channel_order_refund'])
      }
      if (url === '/channel/8/orders') {
        return ordersResponse([makeOrder({ order_no: 'CO-BAD', status: 1 })])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }
    // 真实 client 响应拦截器把非零 code 转为 ApiError reject；此处 mock 同型
    mutableClient.post = async () => {
      throw Object.assign(new Error('请求失败'), { code: 1, msg: '订单状态不允许退款' })
    }

    try {
      let view: ReturnType<typeof renderPanel>
      await act(async () => {
        view = renderPanel()
      })

      await waitFor(() => {
        expect(view.container.textContent).toContain('CO-BAD')
      })
      await act(async () => {
        const refundButton = view.baseElement.querySelector(
          'table button[title="退款"]'
        ) as HTMLElement
        fireEvent.click(refundButton)
      })
      await waitFor(() => {
        expect(document.body.textContent).toContain('退款确认')
      })
      await act(async () => {
        fireEvent.input(view.baseElement.querySelector('textarea') as HTMLTextAreaElement, {
          target: { value: '测试' },
        })
      })
      await act(async () => {
        fireEvent.click(findButton(view, '确认退款'))
      })

      await waitFor(() => {
        expect(errorToasts.some((msg) => msg.includes('订单状态不允许退款'))).toBe(true)
      })
    } finally {
      toast.error = originalToastError
    }
  })
})
