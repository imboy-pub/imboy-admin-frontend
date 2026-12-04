import '../../../test/setupDom'
import { describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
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

describe('System 展示名受控修改面板（AD05；AD08 终轮接线态）', () => {
  it('接线后无未接线标注、编辑入口可用（rbac 授写）', async () => {
    // useAdminPermission 合法拉取 /rbac/me（应用级 hook）——mock 授写以验证
    // 接线态编辑入口与当前块渲染（GI-15 面板零请求直到提交）。
    const get = spyOn(client, 'get').mockImplementation(async (url: string) => {
      if (String(url).includes('/rbac/me')) {
        return { data: { code: 0, msg: 'ok', payload: { role_id: '1', role_ids: ['1'], permissions: ['enterprise_business:read', 'enterprise_business:write'] } } }
      }
      return { data: { code: 0, msg: 'ok', payload: {} } }
    })
    const post = spyOn(client, 'post')
    try {
      const { view, cache } = renderPanel(system({}))
      expect(view.queryByTestId('system-display-name-unwired')).toBeNull()
      expect(view.getByTestId('system-display-name-current-block').textContent).toContain('OA 网关')
      expect(view.getByTestId('system-display-name-version').textContent).toContain('1')
      const edit = view.getByTestId('system-display-name-edit-button') as HTMLButtonElement
      await waitFor(() => expect(edit.disabled).toBe(false))
      expect(view.queryByTestId('system-display-name-edit-box')).toBeNull()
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
