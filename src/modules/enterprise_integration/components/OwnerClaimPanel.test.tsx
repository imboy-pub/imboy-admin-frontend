import '../../../test/setupDom'
import { describe, expect, it, spyOn } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import client from '@/services/api/client'
import { OwnerClaimOrgActions, OwnerClaimPanel } from './OwnerClaimPanel'
import type { OwnerClaimOrgView } from '../api/claimPureFunctions'

const ORG_PENDING = '1942412345678901234'
const ORG_NO_MARKER = '1942412345678901235'
const ORG_CLAIMED = '1942412345678901236'
const OWNER = '1942412345678901299'
const MARKER = { sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' }

function org(partial: Partial<OwnerClaimOrgView>): OwnerClaimOrgView {
  return {
    id: ORG_PENDING,
    name: 'auto-org-001',
    displayName: '自动创建企业',
    ownerClaimStatus: 'pending_claim',
    ownerId: null,
    ownerClaimVersion: 1,
    directoryOwnerMarker: MARKER,
    createdAt: '2026-12-03T18:30:00+08:00',
    updatedAt: '2026-12-03T18:30:00+08:00',
    ...partial,
  }
}

describe('Owner 认领面板（AD09；AD08 终轮接线态）', () => {
  it('接线后拉取待认领企业列表并渲染证据驱动的操作区（GI-27★ 404 由 mock 供给页面形状）', async () => {
    const orgRow = {
      id: '1942412345678901234',
      name: 'auto-org-001',
      display_name: '自动创建企业',
      owner_claim_status: 'pending_claim',
      owner_id: null,
      owner_claim_version: 1,
      directory_owner_marker: { source_system_id: 'oa-gateway', external_user_id: 'emp-1001' },
      created_at: '2026-12-04T15:00:00+08:00',
      updated_at: '2026-12-04T15:00:00+08:00',
    }
    const get = spyOn(client, 'get').mockImplementation(async (url: string) => {
      const u = String(url)
      if (u.includes('/rbac/me')) {
        return { data: { code: 0, msg: 'ok', payload: { role_id: '1', role_ids: ['1'], permissions: ['enterprise_business:read', 'enterprise_business:write'] } } }
      }
      if (u.includes('/organizations')) {
        return { data: { code: 0, msg: 'ok', payload: { items: [orgRow], total: 1, page: 1, size: 10 } } }
      }
      return { data: { code: 0, msg: 'ok', payload: {} } }
    })
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      const view = render(
        <QueryClientProvider client={cache}>
          <OwnerClaimPanel />
        </QueryClientProvider>,
      )
      expect(await view.findByTestId('owner-claim-table')).toBeTruthy()
      expect(view.queryByTestId('owner-claim-unwired')).toBeNull()
      expect(get.mock.calls.some(([url]) => String(url).includes('/organizations'))).toBe(true)
    } finally {
      cleanup()
      cache.clear()
      get.mockRestore()
    }
  })
})

describe('防抢占操作区（证据驱动，无裸 owner 输入）', () => {
  function renderActions(orgRow: OwnerClaimOrgView, overrides: { canWrite?: boolean; wired?: boolean } = {}) {
    return render(
      <OwnerClaimOrgActions
        org={orgRow}
        canWrite={overrides.canWrite ?? true}
        wired={overrides.wired ?? true}
        disabled={false}
        onAction={() => undefined}
      />
    )
  }

  it('待认领 + 有目录 Owner 标记 → 认领按钮可用，无变更/转移入口', () => {
    try {
      const view = renderActions(org({ id: ORG_PENDING }))
      expect((view.getByRole('button', { name: '认领 Owner' }) as HTMLButtonElement).disabled).toBe(false)
      expect(view.queryByRole('button', { name: '变更 Owner' })).toBeNull()
      expect(view.queryByRole('button', { name: '转移 Owner' })).toBeNull()
    } finally {
      cleanup()
    }
  })

  it('待认领 + 无标记 → 按钮禁用 + 可解释文案（fail-closed）', () => {
    try {
      const view = renderActions(org({ id: ORG_NO_MARKER, directoryOwnerMarker: null }))
      const claim = view.getByRole('button', { name: '认领 Owner' }) as HTMLButtonElement
      expect(claim.disabled).toBe(true)
      expect(view.getByTestId(`owner-claim-evidence-blocked-${ORG_NO_MARKER}`).textContent).toContain('无 Owner 标记')
    } finally {
      cleanup()
    }
  })

  it('已认领 + 有标记 → 变更/转移入口可用，认领不可重复', () => {
    try {
      const view = renderActions(org({ id: ORG_CLAIMED, ownerClaimStatus: 'claimed', ownerId: OWNER }))
      expect((view.getByRole('button', { name: '变更 Owner' }) as HTMLButtonElement).disabled).toBe(false)
      expect((view.getByRole('button', { name: '转移 Owner' }) as HTMLButtonElement).disabled).toBe(false)
      expect(view.queryByRole('button', { name: '认领 Owner' })).toBeNull()
    } finally {
      cleanup()
    }
  })

  it('未接线时按钮整体禁用（诚实失败，不伪造可用性）', () => {
    try {
      const view = renderActions(org({ id: ORG_PENDING }), { wired: false })
      expect((view.getByRole('button', { name: '认领 Owner' }) as HTMLButtonElement).disabled).toBe(true)
    } finally {
      cleanup()
    }
  })
})
