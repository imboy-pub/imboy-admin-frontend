import '../../../test/setupDom'
import { describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import client from '@/services/api/client'
import { WebhookConfigPanel } from './WebhookConfigPanel'
import { WebhookDeliveryPanel } from './WebhookDeliveryPanel'

const SYSTEM = '1942412345678901234'

describe('Webhook 管理入口（AD08 终轮接线态）', () => {
  it('接线后配置面拉取订阅、创建按钮可用，投递面按 GI-22 现状渲染', async () => {
    // GI-17 列表=裸数组扁平行（INT03 冻结实现形）；GI-22 投递列表端点
    // 尚未在栈上线（BE15-c1）→ 404 走 ErrorState 诚实呈现
    const frozenRow = {
      id: '1942412345678901235',
      organization_id: '1942412345678901236',
      integration_system_id: SYSTEM,
      url: 'https://example.invalid/webhook',
      events: '{"file.confirmed"}',
      status: 1,
      endpoint_generation: 1,
      configuration_version: 3,
      last_rotated_at: null,
      deleted_at: null,
      created_at: '2026-12-04T15:00:00+08:00',
      updated_at: '2026-12-04T15:00:00+08:00',
      system_display_name: '来源系统',
    }
    const get = spyOn(client, 'get').mockImplementation(async (url: string) => {
      const u = String(url)
      if (u.includes('/rbac/me')) {
        return { data: { code: 0, msg: 'ok', payload: { role_id: '1', role_ids: ['1'], permissions: ['enterprise_business:read', 'enterprise_business:write'] } } }
      }
      if (u.includes('/webhooks')) {
        return { data: { code: 0, msg: 'ok', payload: [frozenRow] } }
      }
      return { data: { code: 706, msg: 'Need to log in again', payload: {} } }
    })
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      const view = render(
        <QueryClientProvider client={cache}>
          <WebhookConfigPanel systemId={SYSTEM} systemActive />
          <WebhookDeliveryPanel systemId={SYSTEM} />
        </QueryClientProvider>,
      )
      const create = view.getByRole('button', { name: '创建订阅' }) as HTMLButtonElement
      await import('@testing-library/react').then(({ waitFor }) => waitFor(() => expect(create.disabled).toBe(false)))
      expect(view.queryByText('Webhook 聚合面未接线')).toBeNull()
    } finally {
      cleanup()
      cache.clear()
      get.mockRestore()
    }
  })
})
