import '../../../test/setupDom'
import { describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import client from '@/services/api/client'
import { SystemDisplayNamePanel } from './SystemDisplayNamePanel'
import type { SystemDetail } from '../api/pureFunctions'

const SYS_ID = '1942412345678901234'

function system(partial: Partial<SystemDetail>): SystemDetail {
  return {
    id: SYS_ID,
    name: 'oa-gateway',
    displayName: 'OA 网关',
    status: 'active',
    keyCount: 1,
    bindingCount: 0,
    configurationVersion: 1,
    createdAt: '2026-12-03T10:00:00+08:00',
    updatedAt: '2026-12-03T10:00:00+08:00',
    ...partial,
  }
}

function renderPanel(row: SystemDetail) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={cache}>
      <SystemDisplayNamePanel system={row} />
    </QueryClientProvider>,
  )
  return { view, cache }
}

describe('System 展示名受控修改面板（AD05，BE08/GI-15 未接线）', () => {
  it('未接线时诚实标注、编辑入口禁用，不发起任何集成请求', () => {
    // useAdminPermission 会合法拉取 /rbac/me（应用级 hook，非本面板行为），
    // 故 get 只断言「无集成域 URL」，post 断言零调用（先例=OwnerClaimPanel.test）。
    const get = spyOn(client, 'get').mockRejectedValue(new Error('unwired test'))
    const post = spyOn(client, 'post').mockRejectedValue(new Error('unwired test'))
    try {
      const { view, cache } = renderPanel(system({}))
      expect(view.getByTestId('system-display-name-unwired').textContent).toContain('未接线')
      expect(view.getByTestId('system-display-name-current-block').textContent).toContain('OA 网关')
      expect(view.getByTestId('system-display-name-version').textContent).toContain('1')
      expect((view.getByTestId('system-display-name-edit-button') as HTMLButtonElement).disabled).toBe(true)
      expect(view.queryByTestId('system-display-name-edit-box')).toBeNull()
      expect(get.mock.calls.some(([url]) => String(url).includes('integration'))).toBe(false)
      expect(post).not.toHaveBeenCalled()
      cache.clear()
    } finally {
      cleanup()
      get.mockRestore()
      post.mockRestore()
    }
  })

  it('archived（终态）时编辑入口禁用（CAS 动作门镜像）', () => {
    try {
      const { view, cache } = renderPanel(system({ status: 'archived' }))
      expect((view.getByTestId('system-display-name-edit-button') as HTMLButtonElement).disabled).toBe(true)
      cache.clear()
    } finally {
      cleanup()
    }
  })

  it('生命周期状态不可识别（unknown）时编辑入口禁用（fail-closed）', () => {
    try {
      const { view, cache } = renderPanel(system({ status: 'unknown' }))
      expect((view.getByTestId('system-display-name-edit-button') as HTMLButtonElement).disabled).toBe(true)
      cache.clear()
    } finally {
      cleanup()
    }
  })
})
