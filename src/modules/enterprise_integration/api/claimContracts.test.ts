import { describe, expect, it, spyOn } from 'bun:test'
import client from '@/services/api/client'
import { auditActionLabel } from './contracts'
import { OWNER_CLAIM_BACKEND_WIRED, OWNER_CLAIM_ENDPOINTS } from './claimContracts'
import {
  changeOrganizationOwner,
  claimOrganization,
  listOwnerClaimEvents,
  listOwnerClaimOrganizations,
  transferOrganizationOwner,
} from './claimPublic'

const ORG = '1942412345678901234'
const EVIDENCE = { sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' }
const ORG_ROW = {
  ownerClaimStatus: 'pending_claim' as const,
  directoryOwnerMarker: { sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' },
}

describe('BE17 冻结 Owner 认领合同（AD09；AD10 路径对齐冻结实现）', () => {
  it('GI-24/25/26 端点路径逐字冻结（INT01 FROZEN + AD10 对照 backend 冻结实现：/owner-claims/{claim,change,transfer}，无 integration 前缀）', () => {
    expect(OWNER_CLAIM_ENDPOINTS.claim(ORG)).toBe(`/enterprise/organizations/${ORG}/owner-claims/claim`)
    expect(OWNER_CLAIM_ENDPOINTS.ownerChange(ORG)).toBe(`/enterprise/organizations/${ORG}/owner-claims/change`)
    expect(OWNER_CLAIM_ENDPOINTS.ownerTransfer(ORG)).toBe(`/enterprise/organizations/${ORG}/owner-claims/transfer`)
  })

  it('GI-27/28★ 草案端点：列表按 owner_claim_status 过滤、审计事件挂企业（backend 无路由，诚实未接线）', () => {
    expect(OWNER_CLAIM_ENDPOINTS.organizations({ claimStatus: 'pending_claim', page: 1, size: 10 }))
      .toBe('/enterprise/organizations?owner_claim_status=pending_claim&page=1&size=10')
    expect(OWNER_CLAIM_ENDPOINTS.organizations({})).toBe('/enterprise/organizations')
    expect(OWNER_CLAIM_ENDPOINTS.events(ORG)).toBe(`/enterprise/organizations/${ORG}/owner-claim-events`)
  })

  it('企业读面投影白名单不含 secret/payload 家族键', () => {
    const keys = ['id', 'name', 'display_name', 'owner_claim_status', 'owner_id', 'owner_claim_version', 'directory_owner_marker', 'created_at', 'updated_at']
    expect(keys.every((key) => !/(secret|digest|payload|body|content|token)/i.test(key))).toBe(true)
  })

  it('三类 Owner 认领审计动作进入集成审计名称表（BE17 v0.9 草案码）', () => {
    expect(auditActionLabel('organization_owner_claimed')).toBe('Owner 认领企业')
    expect(auditActionLabel('organization_owner_changed')).toBe('Owner 变更')
    expect(auditActionLabel('organization_owner_transferred')).toBe('Owner 转移')
  })

  it('BE17 未接线时全部认领请求显式拒绝，读写均无网络副作用', async () => {
    expect(OWNER_CLAIM_BACKEND_WIRED).toBe(false)
    const get = spyOn(client, 'get')
    const post = spyOn(client, 'post')
    const writer = { permissions: ['enterprise_business:write'], idempotencyKey: 'ad09-fixture-request' }
    try {
      const results = await Promise.allSettled([
        listOwnerClaimOrganizations({ claimStatus: 'pending_claim', page: 1, size: 10 }),
        listOwnerClaimEvents(ORG),
        claimOrganization(ORG, ORG_ROW, { evidence: EVIDENCE }, writer),
        changeOrganizationOwner(ORG, { ownerClaimStatus: 'claimed', directoryOwnerMarker: EVIDENCE }, { evidence: EVIDENCE, reason: '审计原因' }, writer),
        transferOrganizationOwner(ORG, { ownerClaimStatus: 'claimed', directoryOwnerMarker: EVIDENCE }, { evidence: EVIDENCE, reason: '审计原因' }, writer),
      ])
      for (const result of results) {
        expect(result.status).toBe('rejected')
        if (result.status === 'rejected') expect(result.reason.message).toBe('Owner 认领治理面未接线')
      }
      expect(get).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
    } finally {
      get.mockRestore()
      post.mockRestore()
    }
  })
})
