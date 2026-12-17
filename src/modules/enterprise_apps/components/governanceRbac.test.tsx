/**
 * 生命周期治理 RBAC 越权负例（DOM 级）：证明「UI 隐藏 ≠ 安全」在本 phase 的两道锁上都成立。
 *
 * 锁 1（渲染层）：无 `enterprise_business:write` 时状态迁移入口 disabled + 显式只读提示。
 * 应用凭证面板已随 R10/R11 退役（应用管理页不再提供旧 application credential 入口）；
 * 系统级凭据（`ibs_`）的新建/轮换/撤销由 enterprise_integration 的 AccessKeyPanel 承担。
 * 后端角色矩阵事实源：imboy `src/adm/adm_index_handler.erl:role_acl/1`
 *   role 1 super_admin     → read + write
 *   role 2 ops_admin       → read only
 *   role 3..6              → 无 enterprise_business 权限
 */
import '../../../test/setupDom'
import { afterEach, describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import React from 'react'
import client from '@/services/api/client'
import { useAuthStore } from '@/stores/authStore'
import { ApplicationGovernanceCard } from './ApplicationGovernanceCard'
import { READ_PERMISSION, WRITE_PERMISSION } from '../api/contracts'
import type { ApplicationDetail } from '../api/pureFunctions'

type AnyFn = (..._args: unknown[]) => unknown
type MutableClient = { get: AnyFn; post: AnyFn; put: AnyFn; patch: AnyFn; delete: AnyFn }

const mutableClient = client as unknown as MutableClient
const origGet = mutableClient.get
const origPost = mutableClient.post
const origPut = mutableClient.put
const origPatch = mutableClient.patch
const origDelete = mutableClient.delete

const ORG = '1234567890123456789'
const APP = '2234567890123456789'

const DETAIL: ApplicationDetail = {
  id: APP,
  organizationId: ORG,
  name: 'OA 集成应用',
  status: 'active',
  version: 4,
  createdAt: '2026-09-01 10:00:00',
  updatedAt: '2026-09-20 10:00:00',
  description: '合成测试数据（无 PII）',
  ownerApplicationKey: 'oa-demo',
}

function payload(body: unknown) {
  return { data: { code: 0, msg: 'ok', payload: body } }
}

/** 装 RBAC 会话：permissions 决定读/写门；只读账号的写请求在后端会被 403。 */
function mockRbac(permissions: string[]) {
  mutableClient.get = async (url: string) => {
    if (url === '/rbac/me') {
      return payload({ role_id: '1', role_ids: ['1'], role_name: 'test', permissions, menu_paths: [] })
    }
    // useAdminPermission 的 sidebar 模板兜底：返回空角色模板，权限只由 profile 决定
    return payload({ items: [], rbac: { roles: [] }, title: 'Imboy Admin' })
  }
}

function wrap(element: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>
  )
}

afterEach(() => {
  mutableClient.get = origGet
  mutableClient.post = origPost
  mutableClient.put = origPut
  mutableClient.patch = origPatch
  mutableClient.delete = origDelete
  useAuthStore.setState({ admin: null, isAuthenticated: false })
  cleanup()
})

describe('RBAC 越权负例 · 渲染层（锁 1）', () => {
  it('只读角色（role 2 语义：仅 read）：生命周期写按钮全 disabled + 显式只读提示', async () => {
    mockRbac([READ_PERMISSION])
    const view = wrap(<ApplicationGovernanceCard scope={{ organizationId: ORG, applicationId: APP }} detail={DETAIL} onRefresh={() => {}} />)

    await waitFor(() => {
      expect(view.getByTestId('governance-readonly-hint')).toBeTruthy()
    })
    const transition = view.getByTestId('lifecycle-to-disabled') as HTMLButtonElement
    expect(transition.disabled).toBe(true)
    expect(view.queryByTestId('application-scope-save')).toBeNull()
  })

  it('可写角色（role 1 语义：read+write）：写入口可用且无只读提示', async () => {
    mockRbac([READ_PERMISSION, WRITE_PERMISSION])
    const view = wrap(<ApplicationGovernanceCard scope={{ organizationId: ORG, applicationId: APP }} detail={DETAIL} onRefresh={() => {}} />)

    // bun+jsdom 下条件渲染节点消失有 0.6-1.1s 事件循环延迟（本机 80 端口
    // nginx 使未 stub 的原生 fetch 出网进一步拖慢），默认 1000ms 会稳定超时
    await waitFor(() => {
      expect(view.queryByTestId('governance-readonly-hint')).toBeNull()
    }, { timeout: 5000 })
    await waitFor(() => {
      expect((view.getByTestId('lifecycle-to-disabled') as HTMLButtonElement).disabled).toBe(false)
    }, { timeout: 5000 })
  })

  it('已归档应用：写入口关闭并给出归档提示（生命周期终态）', async () => {
    mockRbac([READ_PERMISSION, WRITE_PERMISSION])
    const view = wrap(
      <ApplicationGovernanceCard
        scope={{ organizationId: ORG, applicationId: APP }}
        detail={{ ...DETAIL, status: 'archived' }}
        onRefresh={() => {}}
      />
    )
    await waitFor(() => {
      expect(view.getByTestId('lifecycle-terminal')).toBeTruthy()
    })
    expect(view.queryByTestId('lifecycle-to-disabled')).toBeNull()
  })
})
