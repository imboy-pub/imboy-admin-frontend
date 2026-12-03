/**
 * Admin 第三方系统集成治理 — 冻结合同测试（v0.9 provisional）。
 *
 *  1. GI-01..GI-08 的 path 逐字字符串（be01-contract-draft.md §A.0，防漂移）；
 *  2. 权限码沿用 enterprise_business:read|write（不新增权限码）；
 *  3. 治理面前缀结构上不是内部凭证域前缀；
 *  4. 禁键清单覆盖 secret / digest / payload 家族；ACCESS_KEY_SAFE_KEYS 逐字对齐；
 *  5. 分页边界夹紧（1..100，缺省 10）；
 *  6. INTEGRATION_BACKEND_WIRED=false（BE01 未实现，诚实失败）。
 */
import { describe, expect, it } from 'bun:test'

import {
  ACCESS_KEY_SAFE_KEYS,
  ACCESS_KEY_STATUSES,
  DEFAULT_PAGE_SIZE,
  ENDPOINTS,
  INTEGRATION_BACKEND_WIRED,
  MAX_PAGE_SIZE,
  PAYLOAD_FORBIDDEN_KEYS,
  READ_PERMISSION,
  SECRET_FORBIDDEN_KEYS,
  SENSITIVE_KEY_PATTERN,
  SYSTEM_SAFE_KEYS,
  SYSTEM_STATUSES,
  SYSTEM_STATUS_TRANSITIONS,
  WRITE_PERMISSION,
  clampPage,
  clampPageSize,
} from './contracts'

const SYS = '4234567890123456789'
const KEY = '5234567890123456789'

describe('enterprise_integration 冻结合同 v0.9 / contracts', () => {
  it('权限码恰为沿用 enterprise_business 两个码（不新增权限码，E-11）', () => {
    expect(READ_PERMISSION).toBe('enterprise_business:read')
    expect(WRITE_PERMISSION).toBe('enterprise_business:write')
  })

  it('BE01 未实现：接线开关为 false（404/501 → aggregationUnavailable 诚实失败）', () => {
    expect(INTEGRATION_BACKEND_WIRED).toBe(false)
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
    expect(SENSITIVE_KEY_PATTERN.test('secret_once')).toBe(true)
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
})
