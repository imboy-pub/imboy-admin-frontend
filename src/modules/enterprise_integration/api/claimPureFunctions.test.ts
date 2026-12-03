import { describe, expect, it } from 'bun:test'
import {
  assertNoBareOwnerRewrite,
  assertOwnerClaimActionAllowed,
  claimEvidenceState,
  claimRequestBody,
  ownerClaimStatusLabel,
  ownerMutationRequestBody,
  requireOrganizationId,
  toDirectoryOwnerEvidence,
  toOwnerClaimEventList,
  toOwnerClaimOrgPage,
  toOwnerClaimOrgView,
  validateClaimReason,
  validateDirectoryOwnerEvidence,
} from './claimPureFunctions'

const ORG = '1942412345678901234'
const OWNER = '1942412345678901299'
const OPERATOR = '1942412345678901300'
const TS = '2026-12-03T18:30:00+08:00'
const MARKER = { source_system_id: 'oa-gateway', external_user_id: 'emp-1001' }

const pendingRow = {
  id: ORG,
  name: 'auto-org-001',
  display_name: '自动创建企业',
  owner_claim_status: 'pending_claim',
  owner_id: null,
  owner_claim_version: 1,
  directory_owner_marker: MARKER,
  created_at: TS,
  updated_at: TS,
}

describe('AD09 Owner 认领投影（GI-27/28★ 白名单）', () => {
  it('待认领企业行投影：owner 为空、证据在、状态逐字', () => {
    const view = toOwnerClaimOrgView(pendingRow)
    expect(view).not.toBeNull()
    expect(view!.id).toBe(ORG)
    expect(view!.ownerClaimStatus).toBe('pending_claim')
    expect(view!.ownerId).toBeNull()
    expect(view!.directoryOwnerMarker).toEqual({ sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' })
    expect(view!.ownerClaimVersion).toBe(1)
  })

  it('非对象行 / 缺 id 行 → null（fail-safe 丢弃，不猜测）', () => {
    expect(toOwnerClaimOrgView(null)).toBeNull()
    expect(toOwnerClaimOrgView('x')).toBeNull()
    expect(toOwnerClaimOrgView({ name: '缺 id' })).toBeNull()
  })

  it('未知认领状态 → unknown（fail-safe），标签不误标', () => {
    const view = toOwnerClaimOrgView({ ...pendingRow, owner_claim_status: 'weird' })
    expect(view!.ownerClaimStatus).toBe('unknown')
    expect(ownerClaimStatusLabel(view!.ownerClaimStatus)).toBe('未知状态（fail-safe）')
    expect(ownerClaimStatusLabel('pending_claim')).toBe('待认领')
    expect(ownerClaimStatusLabel('claimed')).toBe('已认领')
  })

  it('目录 Owner 标记两侧皆非空才算证据；残缺标记 → null', () => {
    expect(toDirectoryOwnerEvidence(MARKER)).toEqual({ sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' })
    expect(toDirectoryOwnerEvidence({ source_system_id: 'oa-gateway' })).toBeNull()
    expect(toDirectoryOwnerEvidence({ source_system_id: '', external_user_id: 'emp-1001' })).toBeNull()
    expect(toDirectoryOwnerEvidence(null)).toBeNull()
  })

  it('列表页投影：total/page/size 回退安全', () => {
    const page = toOwnerClaimOrgPage({ items: [pendingRow, 'junk'], total: 2, page: 1, size: 10 }, 10)
    expect(page.items).toHaveLength(1)
    expect(page.total).toBe(2)
    expect(toOwnerClaimOrgPage(null, 10)).toEqual({ items: [], total: 0, page: 1, size: 10 })
  })

  it('审计事件行投影：operator/前后 owner/证据类型齐全；缺 action 丢弃', () => {
    const events = toOwnerClaimEventList([
      {
        action: 'organization_owner_claimed',
        operator_id: OPERATOR,
        occurred_at: TS,
        previous_owner_id: null,
        next_owner_id: OWNER,
        evidence_type: 'directory_owner_marker',
      },
      { occurred_at: TS },
    ])
    expect(events).toHaveLength(1)
    expect(events[0].operatorId).toBe(OPERATOR)
    expect(events[0].previousOwnerId).toBeNull()
    expect(events[0].nextOwnerId).toBe(OWNER)
    expect(events[0].evidenceType).toBe('directory_owner_marker')
  })
})

describe('AD09 防抢占语义（D-5/D-8 强制）', () => {
  it('证据门：无标记 → missingMarker；状态未知 → unknownStatus', () => {
    expect(claimEvidenceState({ ownerClaimStatus: 'pending_claim', directoryOwnerMarker: { sourceSystemId: 's', externalUserId: 'e' } })).toBe('ready')
    expect(claimEvidenceState({ ownerClaimStatus: 'pending_claim', directoryOwnerMarker: null })).toBe('missingMarker')
    expect(claimEvidenceState({ ownerClaimStatus: 'unknown', directoryOwnerMarker: null })).toBe('unknownStatus')
  })

  it('认领：仅 pending_claim + 证据就绪；已认领/无标记/未知状态一律拒绝', () => {
    const ready = { ownerClaimStatus: 'pending_claim' as const, directoryOwnerMarker: { sourceSystemId: 's', externalUserId: 'e' } }
    const claimed = { ownerClaimStatus: 'claimed' as const, directoryOwnerMarker: { sourceSystemId: 's', externalUserId: 'e' } }
    const noMarker = { ownerClaimStatus: 'pending_claim' as const, directoryOwnerMarker: null }
    expect(() => assertOwnerClaimActionAllowed(ready, 'claim')).not.toThrow()
    expect(() => assertOwnerClaimActionAllowed(claimed, 'claim')).toThrow('仅待认领')
    expect(() => assertOwnerClaimActionAllowed(noMarker, 'claim')).toThrow('无认领证据')
    expect(() => assertOwnerClaimActionAllowed({ ownerClaimStatus: 'unknown', directoryOwnerMarker: null }, 'claim')).toThrow('不可识别')
  })

  it('变更/转移：仅 claimed + 证据就绪；待认领须先认领', () => {
    const ready = { ownerClaimStatus: 'claimed' as const, directoryOwnerMarker: { sourceSystemId: 's', externalUserId: 'e' } }
    const pending = { ownerClaimStatus: 'pending_claim' as const, directoryOwnerMarker: { sourceSystemId: 's', externalUserId: 'e' } }
    expect(() => assertOwnerClaimActionAllowed(ready, 'change')).not.toThrow()
    expect(() => assertOwnerClaimActionAllowed(ready, 'transfer')).not.toThrow()
    expect(() => assertOwnerClaimActionAllowed(pending, 'change')).toThrow('待认领企业须先认领')
    expect(() => assertOwnerClaimActionAllowed(pending, 'transfer')).toThrow('待认领企业须先认领')
    expect(() => assertOwnerClaimActionAllowed({ ownerClaimStatus: 'claimed' as const, directoryOwnerMarker: null }, 'transfer')).toThrow('无认领证据')
  })

  it('裸 Owner 改写熔断：请求体出现 owner_id 家族键即 fail-loud', () => {
    for (const key of ['owner_id', 'owner_user_id', 'new_owner_id', 'target_owner_id', 'confirmed_owner_user_id']) {
      expect(() => assertNoBareOwnerRewrite({ evidence: {}, [key]: '123' }, 'test')).toThrow('裸 Owner 改写')
    }
    expect(() => assertNoBareOwnerRewrite({ evidence: { source_system_id: 's', external_user_id: 'e' } }, 'test')).not.toThrow()
    expect(() => assertNoBareOwnerRewrite(null, 'test')).not.toThrow()
  })

  it('请求体唯一合法形状：认领=只含 evidence；变更/转移=evidence+reason——结构上没有 owner_id 字段', () => {
    const evidence = { sourceSystemId: 'oa-gateway', externalUserId: 'emp-1001' }
    const claimBody = claimRequestBody({ evidence })
    expect(Object.keys(claimBody).sort()).toEqual(['evidence'])
    expect(claimBody.evidence).toEqual({ source_system_id: 'oa-gateway', external_user_id: 'emp-1001' })
    const mutationBody = ownerMutationRequestBody({ evidence, reason: '交接给新负责人' })
    expect(Object.keys(mutationBody).sort()).toEqual(['evidence', 'reason'])
    for (const body of [claimBody, mutationBody]) {
      expect(() => assertNoBareOwnerRewrite(body, 'shape')).not.toThrow()
    }
  })

  it('证据/原因/组织 ID 校验：fail-closed 文案', () => {
    expect(validateDirectoryOwnerEvidence({ sourceSystemId: '', externalUserId: 'e' })).toContain('source_system_id')
    expect(validateDirectoryOwnerEvidence({ sourceSystemId: 's', externalUserId: ' ' })).toContain('external_user_id')
    expect(validateDirectoryOwnerEvidence({ sourceSystemId: 's', externalUserId: 'e'.repeat(257) })).toContain('字节')
    expect(validateDirectoryOwnerEvidence({ sourceSystemId: 's', externalUserId: 'e' })).toBeNull()
    expect(validateClaimReason('')).toContain('审计必填')
    expect(validateClaimReason('x'.repeat(513))).toContain('512')
    expect(validateClaimReason(' 正常原因 ')).toBeNull()
    expect(() => requireOrganizationId('')).toThrow('organization_id')
    expect(requireOrganizationId(` ${ORG} `)).toBe(ORG)
  })

  it('GI-27★ 行投影不夹带白名单之外的键（多余键丢弃）', () => {
    const view = toOwnerClaimOrgView({ ...pendingRow, secret: 'nope', payload: { x: 1 } })
    expect(view).not.toBeNull()
    expect(JSON.stringify(view)).not.toContain('nope')
  })
})
