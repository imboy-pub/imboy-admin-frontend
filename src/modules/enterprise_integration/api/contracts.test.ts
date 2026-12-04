/**
 * Admin 第三方系统集成治理 — 冻结合同测试（v0.9 provisional）。
 *
 *  1. GI-01..GI-08（AD02）与 GI-09..GI-13+GI-14★（AD03）的 path 逐字字符串
 *     （be01-contract-draft.md §A.0，防漂移）；
 *  2. 权限码沿用 enterprise_business:read|write（不新增权限码）；
 *  3. 治理面前缀结构上不是内部凭证域前缀；
 *  4. 禁键清单覆盖 secret / digest / payload 家族；SAFE_KEYS 逐字对齐；
 *  5. 分页边界夹紧（1..100，缺省 10）；
 *  6. INTEGRATION_BACKEND_WIRED 已翻 true（AD08 联验后；回滚开关语义不变）。
 */
import { describe, expect, it } from 'bun:test'

import {
  ACCESS_KEY_SAFE_KEYS,
  ACCESS_KEY_STATUSES,
  AUDIT_ACTION_LABELS,
  BINDING_AUDIT_DIFF_FIELDS,
  BINDING_SAFE_KEYS,
  BINDING_STATES,
  BINDING_STATE_LABELS,
  DEFAULT_PAGE_SIZE,
  ENDPOINTS,
  INTEGRATION_BACKEND_WIRED,
  MAX_PAGE_SIZE,
  PAYLOAD_FORBIDDEN_KEYS,
  READ_PERMISSION,
  SECRET_FORBIDDEN_KEYS,
  isSensitiveKey,
  SYSTEM_SAFE_KEYS,
  SYSTEM_STATUSES,
  SYSTEM_STATUS_TRANSITIONS,
  WRITE_PERMISSION,
  clampPage,
  clampPageSize,
  validateExternalOrganizationId,
} from './contracts'

const SYS = '4234567890123456789'
const KEY = '5234567890123456789'
const EXT_ORG = 'ext-oa-0001'

describe('enterprise_integration 冻结合同 v0.9 / contracts', () => {
  it('权限码恰为沿用 enterprise_business 两个码（不新增权限码，E-11）', () => {
    expect(READ_PERMISSION).toBe('enterprise_business:read')
    expect(WRITE_PERMISSION).toBe('enterprise_business:write')
  })

  it('BE01 未实现：接线开关为 false（404/501 → aggregationUnavailable 诚实失败）', () => {
    expect(INTEGRATION_BACKEND_WIRED).toBe(true)
  })

  it('GI-01..GI-08 路径逐字冻结（v0.9 §A.0；GI-09..13 归 AD03）', () => {
    expect(ENDPOINTS.systems()).toBe('/enterprise/integration/systems')
    expect(ENDPOINTS.systems({ page: 2, size: 10, status: 'active', q: 'oa' })).toBe(
      '/enterprise/integration/systems?page=2&size=10&status=active&q=oa'
    )
    expect(ENDPOINTS.createSystem()).toBe('/enterprise/integration/systems')
    expect(ENDPOINTS.systemDetail(SYS)).toBe(`/enterprise/integration/systems/${SYS}`)
    expect(ENDPOINTS.systemStatus(SYS)).toBe(`/enterprise/integration/systems/${SYS}/status`)
    expect(ENDPOINTS.keys(SYS)).toBe(`/enterprise/integration/systems/${SYS}/keys`)
    expect(ENDPOINTS.issueKey(SYS)).toBe(`/enterprise/integration/systems/${SYS}/keys`)
    expect(ENDPOINTS.rotateKey(SYS, KEY)).toBe(`/enterprise/integration/systems/${SYS}/keys/${KEY}/rotate`)
    expect(ENDPOINTS.revokeKey(SYS, KEY)).toBe(`/enterprise/integration/systems/${SYS}/keys/${KEY}`)
  })

  it('治理面前缀结构上不落在内部凭证域（最终路径在 /api/adm 之下，无内部段）', () => {
    const all = [
      ENDPOINTS.systems(),
      ENDPOINTS.createSystem(),
      ENDPOINTS.systemDetail(SYS),
      ENDPOINTS.systemStatus(SYS),
      ENDPOINTS.keys(SYS),
      ENDPOINTS.issueKey(SYS),
      ENDPOINTS.rotateKey(SYS, KEY),
      ENDPOINTS.revokeKey(SYS, KEY),
    ]
    for (const path of all) {
      expect(path.startsWith('/enterprise/integration/')).toBe(true)
      expect(path).not.toContain('/api/internal')
      expect(path).not.toContain('internal/v1')
      expect(path).not.toContain('/api/v1')
    }
  })

  it('缺少必填 ID 时抛错（不发出半截路径请求）', () => {
    expect(() => ENDPOINTS.systemDetail('')).toThrow()
    expect(() => ENDPOINTS.systemDetail('   ')).toThrow()
    expect(() => ENDPOINTS.rotateKey(SYS, '')).toThrow()
    expect(() => ENDPOINTS.revokeKey('', KEY)).toThrow()
  })

  it('系统生命周期四态与迁移表（与 Application 同表；archived 为终态）', () => {
    expect(SYSTEM_STATUSES).toEqual(['draft', 'active', 'disabled', 'archived'])
    expect(SYSTEM_STATUS_TRANSITIONS.archived).toEqual([])
    expect(SYSTEM_STATUS_TRANSITIONS.active).toEqual(['disabled', 'archived'])
    expect(SYSTEM_STATUS_TRANSITIONS.disabled).toEqual(['active', 'archived'])
    expect(SYSTEM_STATUS_TRANSITIONS.draft).toEqual(['active', 'archived'])
  })

  it('ACCESS_KEY_SAFE_KEYS 与 App 域 CREDENTIAL_SAFE_KEYS 逐字对齐（GI-05 键集）', () => {
    expect(ACCESS_KEY_SAFE_KEYS).toEqual([
      'id',
      'credential_prefix',
      'status',
      'created_at',
      'expires_at',
      'last_used_at',
      'revoked_at',
      'version',
    ])
    expect(ACCESS_KEY_STATUSES).toEqual(['active', 'revoked', 'expired'])
  })

  it('safe 白名单里不存在 secret / payload / digest 键（逐键扫）', () => {
    const forbiddenRoots = ['secret', 'payload', 'body', 'cipher', 'digest', 'token', 'hmac']
    for (const key of [...SYSTEM_SAFE_KEYS, ...ACCESS_KEY_SAFE_KEYS]) {
      const lowered = key.toLowerCase()
      for (const root of forbiddenRoots) {
        expect(lowered.includes(root)).toBe(false)
      }
    }
  })

  it('禁键清单覆盖 secret / digest / payload 家族；secret_once 外壳不在禁表（§0.1）', () => {
    for (const key of ['secret', 'secret_digest', 'credential_secret', 'token_digest', 'sha256_digest', 'signing_key']) {
      expect(SECRET_FORBIDDEN_KEYS).toContain(key as (typeof SECRET_FORBIDDEN_KEYS)[number])
    }
    for (const key of ['payload', 'request_body', 'response_body', 'body']) {
      expect(PAYLOAD_FORBIDDEN_KEYS).toContain(key as (typeof PAYLOAD_FORBIDDEN_KEYS)[number])
    }
    expect(SECRET_FORBIDDEN_KEYS).not.toContain('secret_once' as (typeof SECRET_FORBIDDEN_KEYS)[number])
    expect(isSensitiveKey('secret_once')).toBe(true)
  })

  it('分页夹紧：缺省 10，越界夹到 [1,100]，page 最小 1', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(10)
    expect(MAX_PAGE_SIZE).toBe(100)
    expect(clampPageSize(0)).toBe(10)
    expect(clampPageSize(-5)).toBe(10)
    expect(clampPageSize(999)).toBe(100)
    expect(clampPageSize(Number.NaN)).toBe(10)
    expect(clampPage(0)).toBe(1)
    expect(clampPage(-1)).toBe(1)
    expect(clampPage(3)).toBe(3)
  })

  it('GI-09..GI-13 路径逐字冻结（v0.9 §A.0 绑定族；external_organization_id URL 编码）', () => {
    expect(ENDPOINTS.bindings({ systemId: SYS })).toBe(`/enterprise/integration/bindings?system_id=${SYS}`)
    expect(ENDPOINTS.bindings({ organizationId: SYS, state: 'pending', page: 1, size: 10 })).toBe(
      `/enterprise/integration/bindings?organization_id=${SYS}&state=pending&page=1&size=10`
    )
    expect(ENDPOINTS.bindings()).toBe('/enterprise/integration/bindings')
    // GI-14★ delta 候选（v0.9 §A 无本端点；INT01 拍板）
    expect(ENDPOINTS.createBinding()).toBe('/enterprise/integration/bindings')
    expect(ENDPOINTS.confirmBinding(SYS, EXT_ORG)).toBe(
      `/enterprise/integration/bindings/${SYS}/${EXT_ORG}/confirm`
    )
    expect(ENDPOINTS.bindingEnable(SYS, 'ext oa 01')).toBe(
      `/enterprise/integration/bindings/${SYS}/ext%20oa%2001/enable`
    )
    expect(ENDPOINTS.bindingExpires(SYS, EXT_ORG)).toBe(
      `/enterprise/integration/bindings/${SYS}/${EXT_ORG}/expires`
    )
    expect(ENDPOINTS.unbindBinding(SYS, EXT_ORG)).toBe(`/enterprise/integration/bindings/${SYS}/${EXT_ORG}`)
  })

  it('绑定端点同样不落内部凭证域前缀；缺 external_organization_id 抛错', () => {
    const all = [
      ENDPOINTS.bindings({ systemId: SYS }),
      ENDPOINTS.createBinding(),
      ENDPOINTS.confirmBinding(SYS, EXT_ORG),
      ENDPOINTS.bindingEnable(SYS, EXT_ORG),
      ENDPOINTS.bindingExpires(SYS, EXT_ORG),
      ENDPOINTS.unbindBinding(SYS, EXT_ORG),
    ]
    for (const path of all) {
      expect(path.startsWith('/enterprise/integration/bindings')).toBe(true)
      expect(path).not.toContain('/api/internal')
      expect(path).not.toContain('/api/v1')
    }
    expect(() => ENDPOINTS.confirmBinding(SYS, '')).toThrow()
    expect(() => ENDPOINTS.bindingEnable(SYS, '   ')).toThrow()
    expect(() => ENDPOINTS.unbindBinding('', EXT_ORG)).toThrow()
  })

  it('external_organization_id 形态校验（非空、≤256 字节）', () => {
    expect(validateExternalOrganizationId('ext-oa-0001')).toBeNull()
    expect(validateExternalOrganizationId('')).not.toBeNull()
    expect(validateExternalOrganizationId('  ')).not.toBeNull()
    // 字节口径：'长' 为 3 字节 UTF-8；86 字 = 258 字节 > 256 → 违规；256 个 ASCII = 256 字节 → 合法
    expect(validateExternalOrganizationId('长'.repeat(86))).not.toBeNull()
    expect(validateExternalOrganizationId('a'.repeat(256))).toBeNull()
    expect(validateExternalOrganizationId('a'.repeat(257))).not.toBeNull()
  })

  it('绑定状态机四态 + 标签；BINDING_SAFE_KEYS 无敏感键', () => {
    expect(BINDING_STATES).toEqual(['pending', 'confirmed', 'disabled', 'revoked'])
    expect(BINDING_STATE_LABELS.pending).toBe('待确认')
    expect(BINDING_STATE_LABELS.revoked).toBe('已解绑')
    const forbiddenRoots = ['secret', 'payload', 'body', 'cipher', 'digest', 'token', 'hmac']
    for (const key of BINDING_SAFE_KEYS) {
      const lowered = key.toLowerCase()
      for (const root of forbiddenRoots) {
        expect(lowered.includes(root)).toBe(false)
      }
    }
    // GI-09 列表必含 CAS 版本键（无 expected_version 键入读面白名单——它只进请求体）
    expect(BINDING_SAFE_KEYS).toContain('configuration_version')
    expect(BINDING_SAFE_KEYS).not.toContain('expected_version')
  })

  it('绑定族审计 diff 白名单恰为三字段（enabled/authorization_expires_at/binding_state）', () => {
    expect(BINDING_AUDIT_DIFF_FIELDS).toEqual(['enabled', 'authorization_expires_at', 'binding_state'])
  })

  it('审计动作词表全量冻结：恰 20 码（AD07 收口——AD02/03 基础+绑定族、AD04 webhook 五码、AD05 display_name、AD09 Owner 三码）', () => {
    expect(Object.keys(AUDIT_ACTION_LABELS).sort()).toEqual([
      'integration_binding_confirmed',
      'integration_binding_disabled',
      'integration_binding_enabled',
      'integration_binding_expired_set',
      'integration_binding_requested',
      'integration_binding_revoked',
      'integration_key_issued',
      'integration_key_revoked',
      'integration_key_rotated',
      'integration_system_created',
      'integration_system_display_name_changed',
      'integration_system_status_changed',
      'integration_webhook_config_created',
      'integration_webhook_config_deleted',
      'integration_webhook_key_rotated',
      'integration_webhook_replay_issued',
      'integration_webhook_status_changed',
      'organization_owner_changed',
      'organization_owner_claimed',
      'organization_owner_transferred',
    ])
    // 词表值零空串（auditActionLabel 未知码原样展示，冻结码必须可译）
    for (const [action, label] of Object.entries(AUDIT_ACTION_LABELS)) {
      expect(label.length, `审计动作 ${action} 的 label 为空`).toBeGreaterThan(0)
    }
  })
})
