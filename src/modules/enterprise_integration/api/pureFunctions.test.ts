/**
 * Admin 第三方系统集成治理 — 纯函数层测试（投影 / 状态机 / secret_once 信封 / 失败分类）。
 */
import { describe, expect, it } from 'bun:test'

import {
  accessKeyExpiryLabel,
  accessKeyExpiryState,
  assertBindingActionAllowed,
  assertSystemStatusTransition,
  assertWriteAllowed,
  bindingExpiryLabel,
  bindingExpiryState,
  bindingStateLabel,
  classifyIntegrationFailure,
  integrationFailureMessage,
  nextAllowedSystemStatuses,
  splitCredentialSecret,
  toBindingList,
  toBindingPage,
  toBindingView,
  toAccessKeyMeta,
  toAccessKeyMetaList,
  toIssuedKeyOnce,
  toSystemDetailFromPayload,
  toSystemPage,
  toSystemStatus,
  systemStatusLabel,
  validateSystemDisplayName,
  validateSystemName,
} from './pureFunctions'

const NOW = 1700000000000

describe('绑定投影 / 状态机（AD03）', () => {
  const raw = {
    system: { id: '4234567890123456789', name: 'oa-gateway', display_name: 'OA 网关' },
    external_organization_id: 'ext-oa-0001',
    organization_id: '1234567890123456789',
    org_display_name: '测试企业',
    binding_state: 'confirmed',
    enabled: true,
    confirmed_owner_user_id: '1334567890123456789',
    confirmed_at: '2026-02-01T00:00:00Z',
    authorization_expires_at: null,
    requested_at: '2026-01-15T00:00:00Z',
    configuration_version: 4,
    secret_hint: 'SHOULD_NOT_LEAK',
  }

  it('GI-09 行白名单投影：system 包裹展开、enabled 布尔、未知键丢弃', () => {
    const view = toBindingView(raw)
    expect(view).not.toBeNull()
    expect(view!.systemId).toBe('4234567890123456789')
    expect(view!.externalOrganizationId).toBe('ext-oa-0001')
    expect(view!.organizationId).toBe('1234567890123456789')
    expect(view!.bindingState).toBe('confirmed')
    expect(view!.enabled).toBe(true)
    expect(view!.configurationVersion).toBe(4)
    expect(JSON.stringify(view)).not.toContain('SHOULD_NOT_LEAK')
  })

  it('缺 external_organization_id 行丢弃；非法 state fail-safe unknown', () => {
    expect(toBindingView({ organization_id: '1' })).toBeNull()
    const list = toBindingList([raw, { external_organization_id: 'x', binding_state: 'weird' }, 'bad'])
    expect(list).toHaveLength(2)
    expect(list[1]!.bindingState).toBe('unknown')
    expect(bindingStateLabel('unknown')).toContain('未知')
  })

  it('toBindingPage 分页投影', () => {
    const page = toBindingPage({ items: [raw], total: 7, page: 2, size: 10 }, 10)
    expect(page.items).toHaveLength(1)
    expect(page.total).toBe(7)
  })

  it('授权有效期呈现：pending/revoked 优先、null=长期、恰等含等号、非法 unknown', () => {
    expect(bindingExpiryState({ bindingState: 'pending', authorizationExpiresAt: null }, NOW)).toBe('pending')
    expect(bindingExpiryState({ bindingState: 'revoked', authorizationExpiresAt: null }, NOW)).toBe('revoked')
    expect(bindingExpiryState({ bindingState: 'confirmed', authorizationExpiresAt: null }, NOW)).toBe('noExpiry')
    expect(bindingExpiryState({ bindingState: 'confirmed', authorizationExpiresAt: '2020-01-01T00:00:00Z' }, NOW)).toBe('expired')
    const equalMoment = '2023-11-14T22:13:20.000Z' // = NOW（毫秒）
    expect(bindingExpiryState({ bindingState: 'confirmed', authorizationExpiresAt: equalMoment }, NOW)).toBe('expired')
    expect(bindingExpiryState({ bindingState: 'confirmed', authorizationExpiresAt: 'not-a-date' }, NOW)).toBe('unknown')
    expect(bindingExpiryLabel('pending')).toContain('待 Owner 确认')
    expect(bindingExpiryLabel('noExpiry')).toContain('长期有效')
  })

  it('绑定动作纯判定（fail-closed）', () => {
    const pendingRow = { bindingState: 'pending' as const }
    const confirmedRow = { bindingState: 'confirmed' as const }
    const disabledRow = { bindingState: 'disabled' as const }
    const revokedRow = { bindingState: 'revoked' as const }
    const unknownRow = { bindingState: 'unknown' as const }
    expect(() => assertBindingActionAllowed(pendingRow, 'confirm')).not.toThrow()
    expect(() => assertBindingActionAllowed(confirmedRow, 'confirm')).toThrow(/pending/)
    expect(() => assertBindingActionAllowed(pendingRow, 'disable')).toThrow(/Owner 确认/)
    expect(() => assertBindingActionAllowed(disabledRow, 'enable')).not.toThrow()
    expect(() => assertBindingActionAllowed(confirmedRow, 'expires')).not.toThrow()
    expect(() => assertBindingActionAllowed(pendingRow, 'unbind')).not.toThrow()
    expect(() => assertBindingActionAllowed(revokedRow, 'unbind')).toThrow(/终态/)
    expect(() => assertBindingActionAllowed(revokedRow, 'enable')).toThrow(/终态/)
    expect(() => assertBindingActionAllowed(unknownRow, 'confirm')).toThrow(/不可识别/)
  })
})

describe('系统投影', () => {
  it('GI-01 列表行白名单投影（丢弃未知键，ID 字符串化）', () => {
    const row = toSystemPage(
      {
        items: [
          {
            id: '4234567890123456789',
            name: 'oa-gateway',
            display_name: 'OA 网关',
            status: 'active',
            key_count: 2,
            binding_count: 1,
            secret: 'SHOULD_NOT_LEAK',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-02T00:00:00Z',
          },
        ],
        total: 1,
        page: 1,
        size: 10,
      },
      10
    )
    expect(row.items).toHaveLength(1)
    expect(row.items[0]!.name).toBe('oa-gateway')
    expect(row.items[0]!.displayName).toBe('OA 网关')
    expect(row.items[0]!.keyCount).toBe(2)
    expect(row.items[0]!.bindingCount).toBe(1)
    expect(JSON.stringify(row)).not.toContain('SHOULD_NOT_LEAK')
  })

  it('GI-03 详情两种形状都接受（顶层 / system 包裹），缺 id 抛错', () => {
    const direct = toSystemDetailFromPayload({
      id: '4234567890123456789',
      name: 'oa-gateway',
      display_name: 'OA 网关',
      status: 'draft',
      configuration_version: 7,
    })
    expect(direct.configurationVersion).toBe(7)
    const wrapped = toSystemDetailFromPayload({
      system: { id: '4234567890123456789', name: 'oa-gateway', display_name: 'OA 网关', status: 'draft' },
    })
    expect(wrapped.configurationVersion).toBe(1)
    expect(() => toSystemDetailFromPayload({ name: 'no-id' })).toThrow()
  })

  it('未知状态 fail-safe 到 unknown（不猜测）', () => {
    expect(toSystemStatus('weird')).toBe('unknown')
    expect(systemStatusLabel('unknown')).toContain('未知')
  })
})

describe('系统机器名校验（GI-02 形态）', () => {
  it('合法：小写字母/数字开头，含 - _', () => {
    expect(validateSystemName('oa-gateway')).toBeNull()
    expect(validateSystemName('0abc_def')).toBeNull()
    expect(validateSystemName('a')).toBeNull()
  })

  it('非法：空 / 大写 / 非法开头 / 超长', () => {
    expect(validateSystemName('')).not.toBeNull()
    expect(validateSystemName('  ')).not.toBeNull()
    expect(validateSystemName('-abc')).not.toBeNull()
    expect(validateSystemName('Abc')).not.toBeNull()
    expect(validateSystemName('a'.repeat(129))).not.toBeNull()
  })

  it('display_name 非空且 ≤256', () => {
    expect(validateSystemDisplayName('OA 网关')).toBeNull()
    expect(validateSystemDisplayName('')).not.toBeNull()
    expect(validateSystemDisplayName('长'.repeat(257))).not.toBeNull()
  })
})

describe('密钥投影 / 到期', () => {
  // 合成 fixture（非任何真实凭据：前缀=同串 TSID 占位，无 secret 分量）；
  // 行尾 gitleaks:allow 为如实标注（仓内既有惯例，SecretOncePanel.test.tsx:22 同款）。
  const raw = {
    id: '5234567890123456789',
    credential_prefix: 'ibs_5234567890123456789', // gitleaks:allow — synthetic TSID locator, no secret component
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    expires_at: null,
    last_used_at: null,
    revoked_at: null,
    version: 3,
    secret_sha256: 'SHOULD_NOT_LEAK',
  }

  it('GI-05 白名单投影：无 digest / secret 键（逐字白名单 pick）', () => {
    const meta = toAccessKeyMeta(raw)
    expect(meta).not.toBeNull()
    expect(meta!.prefix).toBe('ibs_5234567890123456789')
    expect(meta!.version).toBe(3)
    expect(JSON.stringify(meta)).not.toContain('SHOULD_NOT_LEAK')
  })

  it('列表投影丢弃非法行', () => {
    const list = toAccessKeyMetaList([raw, { nope: 1 }, null])
    expect(list).toHaveLength(1)
  })

  it('到期状态：revoked 优先、无到期、过期含等号、未知 fail-safe', () => {
    expect(accessKeyExpiryState({ status: 'revoked', expiresAt: null }, NOW)).toBe('revoked')
    expect(accessKeyExpiryState({ status: 'active', expiresAt: null }, NOW)).toBe('noExpiry')
    expect(accessKeyExpiryState({ status: 'active', expiresAt: '2020-01-01T00:00:00Z' }, NOW)).toBe('expired')
    expect(accessKeyExpiryState({ status: 'active', expiresAt: '2100-01-01T00:00:00Z' }, NOW)).toBe('active')
    expect(accessKeyExpiryState({ status: 'active', expiresAt: 'not-a-date' }, NOW)).toBe('unknown')
    expect(accessKeyExpiryLabel('noExpiry')).toContain('无到期')
  })
})

describe('secret_once 信封（合同 §0.1）', () => {
  const KEY = '5234567890123456789'
  const SECRET = 's3cr3t-payload-42'

  it('credential 串拆 secret：第一个点之后；形态不符 null', () => {
    expect(splitCredentialSecret(`ibs_${KEY}.${SECRET}`)).toBe(SECRET)
    expect(splitCredentialSecret('no-dot')).toBeNull()
    expect(splitCredentialSecret('ibs_x.')).toBeNull()
    expect(splitCredentialSecret('.secret')).toBeNull()
    expect(splitCredentialSecret('ibs_x.')).toBeNull()
  })

  it('GI-06 签发响应解析：key 投影 + secret + mode=issue', () => {
    const once = toIssuedKeyOnce(
      {
        key: { id: KEY, credential_prefix: `ibs_${KEY}`, status: 'active', version: 1 },
        secret_once: { credential: `ibs_${KEY}.${SECRET}`, mode: 'issue', rotated_from_prefix: null },
      },
      'test-issue'
    )
    expect(once.key.id).toBe(KEY)
    expect(once.secret).toBe(SECRET)
    expect(once.mode).toBe('issue')
    expect(once.rotatedFromPrefix).toBeNull()
  })

  it('GI-07 轮换响应解析：mode=rotate + rotated_from_prefix', () => {
    const once = toIssuedKeyOnce(
      {
        key: { id: KEY, credential_prefix: `ibs_${KEY}`, status: 'active', version: 2 },
        secret_once: {
          credential: `ibs_${KEY}.${SECRET}`,
          mode: 'rotate',
          rotated_from_prefix: 'ibs_4234567890123456789',
        },
      },
      'test-rotate'
    )
    expect(once.mode).toBe('rotate')
    expect(once.rotatedFromPrefix).toBe('ibs_4234567890123456789')
  })

  it('缺 secret_once / 缺 key / credential 形态非法 → fail-loud', () => {
    expect(() =>
      toIssuedKeyOnce({ key: { id: KEY }, credential: `ibs_${KEY}.${SECRET}` }, 'c1')
    ).toThrow()
    expect(() =>
      toIssuedKeyOnce({ secret_once: { credential: `ibs_${KEY}.${SECRET}`, mode: 'issue' } }, 'c2')
    ).toThrow()
    expect(() =>
      toIssuedKeyOnce(
        { key: { id: KEY }, secret_once: { credential: 'malformed', mode: 'issue' } },
        'c3'
      )
    ).toThrow()
  })

  it('裸 secret 键仍在禁表：响应带裸 secret 键即熔断（allowSecretOnce 只豁免一个键）', () => {
    expect(() =>
      toIssuedKeyOnce(
        { key: { id: KEY }, secret: SECRET, secret_once: { credential: `ibs_${KEY}.${SECRET}`, mode: 'issue' } },
        'c4'
      )
    ).toThrow(/禁止/)
  })
})

describe('生命周期迁移', () => {
  it('合法迁移放行，非法迁移与未知态 fail-closed', () => {
    assertSystemStatusTransition('draft', 'active')
    assertSystemStatusTransition('active', 'disabled')
    assertSystemStatusTransition('disabled', 'active')
    expect(() => assertSystemStatusTransition('draft', 'disabled')).toThrow(/非法/)
    expect(() => assertSystemStatusTransition('archived', 'active')).toThrow(/非法/)
    expect(() => assertSystemStatusTransition('unknown', 'active')).toThrow(/不可识别/)
    expect(() => assertSystemStatusTransition('active', 'active')).toThrow(/无需迁移/)
    expect(nextAllowedSystemStatuses('unknown')).toEqual([])
    expect(nextAllowedSystemStatuses('archived')).toEqual([])
  })
})

describe('失败分类（404/501 → aggregationUnavailable）', () => {
  it('未接线时 404 归聚合面未接线；501 恒归聚合面未接线', () => {
    expect(classifyIntegrationFailure({ code: 404 }, { wired: false })).toBe('aggregationUnavailable')
    expect(classifyIntegrationFailure({ code: 404 }, { wired: true })).toBe('notFound')
    expect(classifyIntegrationFailure({ code: 501 }, { wired: true })).toBe('aggregationUnavailable')
    expect(classifyIntegrationFailure({ code: 501 })).toBe('aggregationUnavailable')
  })

  it('401/403/409(CAS)/429/5xx 分类稳定', () => {
    expect(classifyIntegrationFailure({ code: 401 })).toBe('unauthenticated')
    expect(classifyIntegrationFailure({ code: 403 })).toBe('forbidden')
    expect(classifyIntegrationFailure({ code: 409, msg: 'version_conflict' })).toBe('versionConflict')
    expect(classifyIntegrationFailure({ code: 409, msg: 'key_revoked' })).toBe('conflict')
    expect(classifyIntegrationFailure({ code: 400 })).toBe('validation')
    expect(classifyIntegrationFailure({ code: 429 })).toBe('rateLimited')
    expect(classifyIntegrationFailure({ code: 502 })).toBe('serverError')
  })

  it('INT03 对照补齐：403 语义细分与 409 幂等冲突（冻结 adm 错误面 marker）', () => {
    // 绑定状态族（webhook_reply_error 403：binding_disabled/binding_expired/owner_confirmation_required；E-6 org_not_bound）
    expect(classifyIntegrationFailure({ code: 403, msg: 'binding_expired' })).toBe('bindingState')
    expect(classifyIntegrationFailure({ code: 403, msg: 'binding_disabled' })).toBe('bindingState')
    expect(classifyIntegrationFailure({ code: 403, msg: 'owner_confirmation_required' })).toBe('bindingState')
    expect(classifyIntegrationFailure({ code: 403, msg: 'org_not_bound' })).toBe('bindingState')
    // 来源停用族（manifest stable_error_codes）
    expect(classifyIntegrationFailure({ code: 403, msg: 'integration_system_disabled' })).toBe('sourceDisabled')
    expect(classifyIntegrationFailure({ code: 403, msg: 'organization_disabled' })).toBe('sourceDisabled')
    expect(classifyIntegrationFailure({ code: 403, msg: 'application_disabled' })).toBe('sourceDisabled')
    // 安全门（ADR-07；AD10 更正：冻结落点=503，enterprise_internal_error.erl:67）
    expect(classifyIntegrationFailure({ code: 503, msg: 'security_gate_closed' })).toBe('securityGate')
    // 403 marker 分支为防御性保留（冻结实现不产生该形态）
    expect(classifyIntegrationFailure({ code: 403, msg: 'security_gate_closed' })).toBe('securityGate')
    // 503 无 marker 仍归 serverError 兜底
    expect(classifyIntegrationFailure({ code: 503 })).toBe('serverError')
    // 幂等冲突（manifest idempotency_conflict；409 非 CAS marker 优先级次于 CAS）
    expect(classifyIntegrationFailure({ code: 409, msg: 'idempotency_conflict' })).toBe('idempotencyConflict')
    expect(classifyIntegrationFailure({ code: 409, msg: 'resource_conflict' })).toBe('conflict')
    // 403 无 marker 仍归 RBAC forbidden
    expect(classifyIntegrationFailure({ code: 403, msg: 'owner_verification_failed' })).toBe('forbidden')
  })

  it('前端守卫错误优先归 contractViolation / forbidden', () => {
    expect(classifyIntegrationFailure(new Error('响应含禁止的 secret/digest 字段'))).toBe('contractViolation')
    expect(classifyIntegrationFailure(new Error('缺少 enterprise_business:write 权限，拒绝执行：x'))).toBe('forbidden')
  })

  it('aggregationUnavailable 文案不含伪造数据暗示', () => {
    expect(integrationFailureMessage('aggregationUnavailable')).toContain('不展示伪造数据')
  })
})

describe('RBAC 纯闸门', () => {
  it('缺 write 即拒绝（fail-closed），即使 UI 被绕过', () => {
    expect(() => assertWriteAllowed(['enterprise_business:read'], 'x')).toThrow(/拒绝执行/)
    expect(() => assertWriteAllowed(['enterprise_business:write'], 'x')).not.toThrow()
  })
})
