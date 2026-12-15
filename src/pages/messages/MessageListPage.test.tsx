import '../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { act } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { MessageListPage } from '@/modules/messages'
import client from '../../services/api/client'

type AnyFn = (..._args: unknown[]) => unknown

type MutableClient = {
  get: AnyFn
}

type MessageListCall = {
  page: number
  size: number
  msg_scope: string
  uid?: string
  conversation?: string
  keyword?: string
}

const mutableClient = client as unknown as MutableClient
const originalGet = mutableClient.get

function renderMessageListPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        // Set a shorter cache time to prevent stale data between tests
        staleTime: 0,
        gcTime: 0,
      },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/messages']}>
        <Routes>
          <Route path="/messages" element={<MessageListPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function createMockMessageItem(suffix: string, scope: string = 'c2c') {
  return {
    scope,
    msg_id: `msg-${suffix}`,
    from_id: 1001,
    to_id: 2001,
    msg_type: 'text',
    action: 'send',
    payload: '{"content": "hello world"}',
    created_at: '2026-03-15 10:00:00',
    server_ts: 1773540000000,
  }
}

describe('MessageListPage flow', () => {
  let clipboardWriteMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    // Clean up any leftover DOM from previous tests
    cleanup()
    document.body.innerHTML = ''
    // Set up a default mock that returns empty data to prevent "loading..." state
    mutableClient.get = async () => ({
      data: {
        code: 0,
        msg: 'ok',
        payload: {
          items: [],
          page: 1,
          size: 10,
          total: 0,
          total_pages: 0,
        },
      },
    })

    clipboardWriteMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: clipboardWriteMock,
      },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    mutableClient.get = originalGet
    cleanup()
    vi.restoreAllMocks()
  })

  it('covers load, search, pagination and detail drawer', async () => {
    const getCalls: MessageListCall[] = []

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/message/list') {
        const page = Number(config?.params?.page ?? 1)
        const size = Number(config?.params?.size ?? 10)
        const msg_scope = String(config?.params?.msg_scope ?? 'all')
        const uid =
          config?.params?.uid !== undefined && String(config.params.uid).length > 0
            ? String(config.params.uid)
            : undefined
        const conversation =
          config?.params?.conversation !== undefined && String(config.params.conversation).length > 0
            ? String(config.params.conversation)
            : undefined
        const keyword =
          config?.params?.keyword !== undefined && String(config.params.keyword).length > 0
            ? String(config.params.keyword)
            : undefined

        getCalls.push({ page, size, msg_scope, uid, conversation, keyword })

        const keywordForDisplay = keyword ?? 'default'

        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              items: [createMockMessageItem(keywordForDisplay, msg_scope === 'all' ? 'c2c' : msg_scope)],
              page,
              size,
              total: 45,
              total_pages: Math.ceil(45 / size),
            },
          },
        }
      }

      if (url === '/message/detail') {
        const msgId = String(config?.params?.msg_id ?? 'unknown')
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              scope: 'c2c',
              msg_id: msgId,
              from_id: 1001,
              to_id: 2001,
              msg_type: 'text',
              action: 'send',
              payload: '{"content": "detail content here"}',
              created_at: '2026-03-15 10:00:00',
              server_ts: 1773540000000,
            },
          },
        }
      }

      throw new Error(`unexpected GET url: ${url}`)
    }

    const user = userEvent.setup()
    const view = renderMessageListPage()

    // 1. 初始加载列表
    await waitFor(() => {
      expect(getCalls.length).toBeGreaterThan(0)
    })

    expect(getCalls[0]).toEqual({
      page: 1,
      size: 10,
      msg_scope: 'all',
      uid: undefined,
      conversation: undefined,
      keyword: undefined,
    })
    // Wait for initial render and check page title and content
    await waitFor(() => {
      expect(view.container.textContent).toContain('消息管理')
      expect(view.container.textContent).toContain('msg-default')
    })

    // 2. 基于 scope/uid/conversation/keyword 的查询触发
    const scopeSelect = view.container.querySelector('select') as HTMLSelectElement
    const uidInput = view.getByPlaceholderText('UID') as HTMLInputElement
    const conversationInput = view.getByPlaceholderText('会话(12:34 或 7)') as HTMLInputElement
    const keywordInput = view.getByPlaceholderText('关键词(匹配 payload)') as HTMLInputElement

    await user.selectOptions(scopeSelect, 'c2c')
    await user.clear(uidInput)
    await user.type(uidInput, '1001')
    await user.clear(conversationInput)
    await user.type(conversationInput, '12:34')
    await user.clear(keywordInput)
    await user.type(keywordInput, 'alpha')

    await waitFor(() => {
      expect((view.getByPlaceholderText('UID') as HTMLInputElement).value).toBe('1001')
      expect((view.getByPlaceholderText('会话(12:34 或 7)') as HTMLInputElement).value).toBe('12:34')
      expect((view.getByPlaceholderText('关键词(匹配 payload)') as HTMLInputElement).value).toBe('alpha')
    })

    await user.click(view.getByRole('button', { name: '查询' }))

    await waitFor(() => {
      expect(
        getCalls.some(
          (call) =>
            call.page === 1 &&
            call.msg_scope === 'c2c' &&
            call.uid === '1001' &&
            call.conversation === '12:34' &&
            call.keyword === 'alpha'
        )
      ).toBe(true)
    })

    expect(view.container.textContent).toContain('msg-alpha')

    // 3. 分页 - 下一页
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: '下一页' }))
    })

    await waitFor(() => {
      expect(getCalls.some((call) => call.page === 2 && call.size === 10)).toBe(true)
    })

    // 4. 分页 - page size 变化
    await act(async () => {
      const pageSizeSelect = view
        .getAllByRole('combobox')
        .find((element) =>
          Array.from((element as HTMLSelectElement).options).some((option) => option.value === '50')
        )

      if (!pageSizeSelect) {
        throw new Error('未找到分页大小下拉框')
      }

      fireEvent.change(pageSizeSelect, {
        target: { value: '50' },
      })
    })

    await waitFor(() => {
      expect(getCalls.some((call) => call.page === 1 && call.size === 50)).toBe(true)
    })

    // 5. 打开消息详情抽屉
    await act(async () => {
      // Use getAllByTitle and take first since there may be multiple rows
      const detailButtons = view.getAllByTitle('查看详情')
      fireEvent.click(detailButtons[0])
    })

    expect(view.container.textContent).toContain('消息详情')
  })

  // AT09/D01 补测：筛选变化后页码必须重置 page=1（项目规范）
  it('resets to page 1 when filter changes after paging', async () => {
    const getCalls: MessageListCall[] = []

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url !== '/message/list') {
        throw new Error(`unexpected GET url: ${url}`)
      }
      const page = Number(config?.params?.page ?? 1)
      const size = Number(config?.params?.size ?? 10)
      const msg_scope = String(config?.params?.msg_scope ?? 'all')
      getCalls.push({ page, size, msg_scope })

      return {
        data: {
          code: 0,
          msg: 'ok',
          payload: {
            items: [createMockMessageItem(`p${page}`, msg_scope === 'all' ? 'c2c' : msg_scope)],
            page,
            size,
            total: 25,
            total_pages: Math.ceil(25 / size),
          },
        },
      }
    }

    const user = userEvent.setup()
    const view = renderMessageListPage()

    await waitFor(() => {
      expect(getCalls.length).toBeGreaterThan(0)
      expect(view.container.textContent).toContain('msg-p1')
    })
    expect(getCalls[0].page).toBe(1)

    // 先翻到第 2 页
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: '下一页' }))
    })
    await waitFor(() => {
      expect(getCalls.some((call) => call.page === 2 && call.msg_scope === 'all')).toBe(true)
      expect(view.container.textContent).toContain('msg-p2')
    })

    // 变更筛选（scope: all -> c2c）并查询
    const scopeSelect = view.container.querySelector('select') as HTMLSelectElement
    await user.selectOptions(scopeSelect, 'c2c')
    await user.click(view.getByRole('button', { name: '查询' }))

    // 新筛选以 page=1 发起请求
    await waitFor(() => {
      expect(getCalls.some((call) => call.page === 1 && call.msg_scope === 'c2c')).toBe(true)
    })
    // 筛选生效后不允许沿用旧页码（page=2 + 新筛选）的请求
    expect(getCalls.some((call) => call.page === 2 && call.msg_scope === 'c2c')).toBe(false)
  })

  // —— ADM-07 补测：乱序响应竞态 ——
  // 旧筛选的慢请求晚于新筛选的快请求返回时，表格必须只呈现新筛选结果，
  // 不允许 stale 响应覆盖新状态；且筛选变更触发的请求必须带 page=1。
  it('does not let a slow stale-filter response overwrite a newer filter result (ADM-07)', async () => {
    type RaceCall = { page: number; size: number; msg_scope: string; keyword?: string }
    const getCalls: RaceCall[] = []

    // 旧筛选（scope=all + keyword=old）的响应被闸门挂起，最后才 resolve
    let resolveStale!: (value: unknown) => void
    const staleGate = new Promise((resolve) => { resolveStale = resolve })
    let staleRequested = false

    const makePayload = (suffix: string, page: number, size: number) => ({
      data: {
        code: 0,
        msg: 'ok',
        payload: {
          items: [createMockMessageItem(suffix, 'c2c')],
          page,
          size,
          total: 25,
          total_pages: Math.ceil(25 / size),
        },
      },
    })

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url !== '/message/list') {
        throw new Error(`unexpected GET url: ${url}`)
      }
      const page = Number(config?.params?.page ?? 1)
      const size = Number(config?.params?.size ?? 10)
      const msg_scope = String(config?.params?.msg_scope ?? 'all')
      const rawKeyword = config?.params?.keyword
      const keyword =
        rawKeyword !== undefined && String(rawKeyword).length > 0 ? String(rawKeyword) : undefined
      getCalls.push({ page, size, msg_scope, keyword })

      if (msg_scope === 'all' && keyword === 'old') {
        staleRequested = true
        await staleGate
        return makePayload('stale', page, size)
      }
      if (msg_scope === 'c2c') {
        return makePayload('new', page, size)
      }
      return makePayload(`init-p${page}`, page, size)
    }

    const user = userEvent.setup()
    const view = renderMessageListPage()

    // 1. 初始加载（scope=all, page=1）
    await waitFor(() => {
      expect(view.container.textContent).toContain('msg-init-p1')
    })

    // 2. 翻到第 2 页
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: '下一页' }))
    })
    await waitFor(() => {
      expect(view.container.textContent).toContain('msg-init-p2')
    })

    // 3. 旧筛选搜索（keyword=old，scope 仍为 all）→ 慢请求挂起，不等待其返回
    await user.type(view.getByPlaceholderText('关键词(匹配 payload)'), 'old')
    await user.click(view.getByRole('button', { name: '查询' }))
    await waitFor(() => {
      expect(staleRequested).toBe(true)
    })
    // 筛选变更触发的请求必须已重置 page=1
    expect(getCalls.some((c) => c.msg_scope === 'all' && c.keyword === 'old' && c.page === 1)).toBe(true)
    expect(getCalls.some((c) => c.msg_scope === 'all' && c.keyword === 'old' && c.page === 2)).toBe(false)

    // 4. 新筛选（scope=c2c）的快请求先返回并渲染
    const scopeSelect = view.container.querySelector('select') as HTMLSelectElement
    await user.selectOptions(scopeSelect, 'c2c')
    await user.click(view.getByRole('button', { name: '查询' }))
    await waitFor(() => {
      expect(view.container.textContent).toContain('msg-new')
    })
    expect(getCalls.some((c) => c.msg_scope === 'c2c' && c.page === 1)).toBe(true)

    // 5. 旧筛选慢请求此刻才 resolve → 不得覆盖新筛选视图
    resolveStale(null)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(view.container.textContent).toContain('msg-new')
    expect(view.container.textContent).not.toContain('msg-stale')
  })

  it('covers copy row JSON action', async () => {
    // Set up mock BEFORE rendering
    const getCalls: MessageListCall[] = []

    const mockGet = vi.fn().mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url !== '/message/list') {
        throw new Error(`unexpected GET url: ${url}`)
      }

      const page = Number(config?.params?.page ?? 1)
      const size = Number(config?.params?.size ?? 10)
      const msg_scope = String(config?.params?.msg_scope ?? 'all')

      getCalls.push({ page, size, msg_scope })

      // Return axios-style response with data property
      return {
        data: {
          code: 0,
          msg: 'ok',
          payload: {
            items: [
              {
                scope: 'c2g',
                msg_id: 'msg-copy-test',
                from_id: 3001,
                to_id: 4001,
                msg_type: 'image',
                action: 'send',
                payload: '{"url": "https://example.com/img.png"}',
                created_at: '2026-03-15 11:00:00',
                server_ts: 1773543600000,
              },
            ],
            page,
            size,
            total: 1,
            total_pages: 1,
          },
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
      }
    })

    // Directly replace the get method
    mutableClient.get = mockGet

    // Now render with mock already in place
    let view: ReturnType<typeof renderMessageListPage>
    await act(async () => {
      view = renderMessageListPage()
    })

    await waitFor(() => {
      expect(getCalls.length).toBeGreaterThan(0)
    }, { timeout: 5000 })

    expect(view.container.textContent).toContain('msg-copy-test')

    // 点击复制整行JSON按钮
    await act(async () => {
      const copyButtons = view.getAllByTitle('复制整行JSON')
      fireEvent.click(copyButtons[copyButtons.length - 1]) // Use the last button (from current test)
    })

    await waitFor(() => {
      expect(clipboardWriteMock).toHaveBeenCalled()
      const copiedText = clipboardWriteMock.mock.calls[0][0]
      expect(copiedText).toContain('msg-copy-test')
      expect(copiedText).toContain('c2g')
    })
  })

  it('covers CSV export with mocked fetch and URL.createObjectURL', async () => {
    // Set up mocks BEFORE rendering
    const getCalls: MessageListCall[] = []

    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    const originalFetch = global.fetch

    const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-url')
    const revokeObjectURLMock = vi.fn()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['mock,csv,data'], { type: 'text/csv' }),
    })

    URL.createObjectURL = createObjectURLMock
    URL.revokeObjectURL = revokeObjectURLMock
    global.fetch = fetchMock as typeof fetch

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url !== '/message/list') {
        throw new Error(`unexpected GET url: ${url}`)
      }

      const page = Number(config?.params?.page ?? 1)
      const size = Number(config?.params?.size ?? 10)
      const msg_scope = String(config?.params?.msg_scope ?? 'all')

      getCalls.push({ page, size, msg_scope })

      return {
        data: {
          code: 0,
          msg: 'ok',
          payload: {
            items: [
              {
                scope: 'c2c',
                msg_id: 'msg-export-test',
                from_id: 1001,
                to_id: 2001,
                msg_type: 'text',
                action: 'send',
                payload: 'export test',
                created_at: '2026-03-15 10:00:00',
                server_ts: 1773540000000,
              },
            ],
            page,
            size,
            total: 1,
            total_pages: 1,
          },
        },
      }
    }

    // Now render with all mocks in place
    let view: ReturnType<typeof renderMessageListPage>
    await act(async () => {
      view = renderMessageListPage()
    })

    await waitFor(() => {
      expect(getCalls.length).toBeGreaterThan(0)
    })

    expect(view.container.textContent).toContain('msg-export-test')

    // 点击导出按钮
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: '导出当前结果 CSV' }))
    })

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
      expect(createObjectURLMock).toHaveBeenCalled()
    })

    // 恢复原始函数
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    global.fetch = originalFetch
  })
})
