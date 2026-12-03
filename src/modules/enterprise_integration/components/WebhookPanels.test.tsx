import '../../../test/setupDom'
import { describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import client from '@/services/api/client'
import { WebhookConfigPanel } from './WebhookConfigPanel'
import { WebhookDeliveryPanel } from './WebhookDeliveryPanel'

const SYSTEM = '1942412345678901234'

describe('Webhook 管理入口', () => {
  it('BE11 未接线时报告实际状态并隐藏投递操作，创建按钮不可用', () => {
    const get = spyOn(client, 'get').mockRejectedValue(new Error('unwired test'))
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      const view = render(
        <QueryClientProvider client={cache}>
          <WebhookConfigPanel systemId={SYSTEM} systemActive />
          <WebhookDeliveryPanel systemId={SYSTEM} />
        </QueryClientProvider>,
      )
      expect(view.getAllByText('Webhook 聚合面未接线')).toHaveLength(2)
      const create = view.getByRole('button', { name: '创建订阅' }) as HTMLButtonElement
      expect(create.disabled).toBe(true)
      expect(view.queryByRole('button', { name: '重放投递' })).toBeNull()
      expect(get.mock.calls.some(([url]) => String(url).includes('webhook'))).toBe(false)
    } finally {
      cleanup()
      cache.clear()
      get.mockRestore()
    }
  })
})
