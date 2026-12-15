import '../../test/setupDom'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { act } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { FeedbackListPage } from './FeedbackListPage'
import client from '../../services/api/client'

type AnyFn = (..._args: unknown[]) => unknown
type MutableClient = { get: AnyFn; post: AnyFn }

const mutableClient = client as unknown as MutableClient
const originalGet = mutableClient.get
const originalPost = mutableClient.post
const originalFetch = globalThis.fetch

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: 0 },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/feedback']}>
        <Routes>
          <Route path="/feedback" element={<FeedbackListPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const feedbackFixture = {
  id: 2001,
  user_id: '9001',
  content: 'this-is-feedback',
  status: 1,
  category: 'bug',
  platform: 'ios',
  app_version: '1.0.0',
  contact: '',
  reply: null,
  created_at: '2026-01-10 08:00:00',
  updated_at: '2026-01-10 08:00:00',
}

function makeFeedbackListResponse(items = [feedbackFixture]) {
  return {
    data: {
      code: 0,
      msg: 'ok',
      payload: {
        items,
        page: 1,
        size: 10,
        total: items.length,
        total_pages: 1,
      },
    },
  }
}

function mockWorkflowConfigFetch() {
  globalThis.fetch = async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        reply_templates: ['感谢反馈', '已记录'],
        sla_hours: 24,
      }),
    }) as Response
}

describe('FeedbackListPage flow', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    mockWorkflowConfigFetch()
    mutableClient.post = async () => ({ data: { code: 0, msg: 'ok', payload: {} } })
  })

  afterEach(() => {
    mutableClient.get = originalGet
    mutableClient.post = originalPost
    globalThis.fetch = originalFetch
    cleanup()
  })

  it('loads and displays feedback list', async () => {
    const getCalls: Array<{ url: string; params?: Record<string, unknown> }> = []

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      getCalls.push({ url, params: config?.params })
      if (url === '/feedback/index') {
        return makeFeedbackListResponse()
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    let view: ReturnType<typeof renderPage>
    await act(async () => {
      view = renderPage()
    })

    await waitFor(() => {
      expect(getCalls.some((c) => c.url === '/feedback/index')).toBe(true)
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('反馈管理')
      expect(view.container.textContent).toContain('this-is-feedback')
    })
  })

  it('shows loading state initially', async () => {
    // Delay the response to observe loading state
    let resolveGet: (_value: unknown) => void
    const pendingGet = new Promise((resolve) => { resolveGet = resolve })

    mutableClient.get = async (url: string) => {
      if (url === '/feedback/index') {
        await pendingGet
        return makeFeedbackListResponse()
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    let view: ReturnType<typeof renderPage>
    await act(async () => {
      view = renderPage()
    })

    // Loading message should appear
    expect(view.container.textContent).toContain('加载反馈数据')

    // Resolve the pending request
    resolveGet!(null)

    await waitFor(() => {
      expect(view.container.textContent).toContain('反馈管理')
    })
  })

  it('shows error state when API fails', async () => {
    mutableClient.get = async () => {
      throw new Error('network error')
    }

    let view: ReturnType<typeof renderPage>
    await act(async () => {
      view = renderPage()
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('加载反馈数据失败')
    })
  })

  it('shows empty state with no feedbacks', async () => {
    mutableClient.get = async (url: string) => {
      if (url === '/feedback/index') {
        return makeFeedbackListResponse([])
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    let view: ReturnType<typeof renderPage>
    await act(async () => {
      view = renderPage()
    })

    await waitFor(() => {
      expect(view.container.textContent).toContain('反馈管理')
    })
  })

  it('paginates feedback list correctly', async () => {
    const getCalls: Array<{ url: string; params?: Record<string, unknown> }> = []

    mutableClient.get = async (url: string, config?: { params?: Record<string, unknown> }) => {
      getCalls.push({ url, params: config?.params })
      if (url === '/feedback/index') {
        const page = Number((config?.params as Record<string, unknown>)?.page ?? 1)
        const size = Number((config?.params as Record<string, unknown>)?.size ?? 10)
        return {
          data: {
            code: 0,
            msg: 'ok',
            payload: {
              items: [{ ...feedbackFixture, content: `feedback-page-${page}` }],
              page,
              size,
              total: 25,
              total_pages: Math.ceil(25 / size),
            },
          },
        }
      }
      throw new Error(`unexpected GET url: ${url}`)
    }

    let _view: ReturnType<typeof renderPage>
    await act(async () => {
      _view = renderPage()
    })

    await waitFor(() => {
      expect(getCalls.some((c) => c.url === '/feedback/index')).toBe(true)
    })

    const firstCall = getCalls.find((c) => c.url === '/feedback/index')
    expect(firstCall?.params).toMatchObject({ page: 1, size: 10 })
  })

  // —— ADM-04 补测：删除为破坏性操作，必须经 destructive ConfirmDialog 确认 ——
  it('requires destructive confirmation before deleting feedback (ADM-04)', async () => {
    const postCalls: Array<{ url: string; body?: Record<string, unknown> }> = []

    mutableClient.get = async (url: string) => {
      if (url === '/feedback/index') {
        return makeFeedbackListResponse()
      }
      throw new Error(`unexpected GET url: ${url}`)
    }
    mutableClient.post = async (url: string, body?: Record<string, unknown>) => {
      postCalls.push({ url, body })
      return { data: { code: 0, msg: 'ok', payload: {} } }
    }

    let view: ReturnType<typeof renderPage>
    await act(async () => { view = renderPage() })

    await waitFor(() => {
      expect(view.container.textContent).toContain('this-is-feedback')
    })

    // 未确认前不触发 mutation（桌面表格与移动端卡片各渲染一份行内按钮，取其一）
    fireEvent.click(view.getAllByTitle('删除反馈')[0])

    // 弹窗出现：破坏性样式 + 目标标识（内容摘要；Radix portal 挂在 body，须用 body 作用域查询）
    await waitFor(() => {
      expect(document.body.textContent).toContain('确认删除反馈')
    })
    expect(document.body.textContent).toContain('this-is-feedback')
    const confirmBtn = view.getByRole('button', { name: '确认删除' }) as HTMLButtonElement
    expect(confirmBtn.className).toContain('destructive')
    expect(postCalls.length).toBe(0)

    // 取消 → 不发请求，弹窗关闭
    fireEvent.click(view.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(view.queryByRole('button', { name: '确认删除' })).toBeNull()
    })
    expect(postCalls.length).toBe(0)

    // 再次打开并确认 → 恰好一次删除请求，携带目标 feedback_id
    fireEvent.click(view.getAllByTitle('删除反馈')[0])
    fireEvent.click(view.getByRole('button', { name: '确认删除' }))
    await waitFor(() => {
      expect(postCalls.some((c) => c.url === '/feedback/delete')).toBe(true)
    })
    expect(postCalls.length).toBe(1)
    // EntityId 规范字符串（TSID 严禁经 Number 回转）
    expect(postCalls[0].body).toMatchObject({ feedback_id: '2001' })
  })
})
