import { describe, expect, it, spyOn } from 'bun:test'
import client from '@/services/api/client'
import { auditActionLabel } from './contracts'
import {
  DISPLAY_NAME_AUDIT_ACTION,
  DISPLAY_NAME_AUDIT_DIFF_FIELDS,
  DISPLAY_NAME_ENDPOINTS,
  DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS,
  DISPLAY_NAME_RESPONSE_FORBIDDEN_KEYS,
  DISPLAY_NAME_RESPONSE_SAFE_KEYS,
  SYSTEM_DISPLAY_BACKEND_WIRED,
} from './displayNameContracts'
import { updateSystemDisplayName } from './displayNamePublic'

const SYS = '1942412345678901234'
const ACTIVE_SYS = { status: 'active' as const, displayName: 'OA 网关' }
const WRITER = { permissions: ['enterprise_business:write'], idempotencyKey: 'ad05-fixture-request' }

describe('BE08 §D v0.9 草案 System 展示名合同（AD05 / GI-15）', () => {
  it('GI-15 端点路径逐字冻结（A0 冻结批注改号：GI-14→GI-15）', () => {
    expect(DISPLAY_NAME_ENDPOINTS.updateDisplayName(SYS)).toBe(
      `/enterprise/integration/systems/${SYS}/display-name`
    )
    expect(DISPLAY_NAME_ENDPOINTS.updateDisplayName(' 1942412345678901235 ')).toBe(
      '/enterprise/integration/systems/1942412345678901235/display-name'
    )
  })

  it('缺 system_id → fail-loud（不发半截请求）', () => {
    expect(() => DISPLAY_NAME_ENDPOINTS.updateDisplayName('')).toThrow('system_id')
    expect(() => DISPLAY_NAME_ENDPOINTS.updateDisplayName('   ')).toThrow('system_id')
  })

  it('请求体禁键含 R1-b-A 五别名（display_name 是唯一合法身字段，不在禁表）', () => {
    expect(DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS).toContain('system_display_name')
    expect(DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS).toContain('sender_display_name')
    expect(DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS).toContain('sender_name')
    expect(DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS).toContain('system_name')
    expect(DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS).toContain('sender_user_id')
    expect((DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS as readonly string[]).includes('display_name')).toBe(false)
    expect((DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS as readonly string[]).includes('expected_version')).toBe(false)
  })

  it('响应白名单恰为 {ok, configuration_version}；五别名回显键全在禁表', () => {
    expect([...DISPLAY_NAME_RESPONSE_SAFE_KEYS].sort()).toEqual(['configuration_version', 'ok'])
    for (const alias of ['display_name', 'system_display_name', 'sender_display_name', 'sender_name', 'system_name']) {
      expect(DISPLAY_NAME_RESPONSE_FORBIDDEN_KEYS).toContain(alias)
    }
  })

  it('审计 diff 字段仅 display_name；审计动作码进入集成审计名称表（BE08 §D 草案码）', () => {
    expect([...DISPLAY_NAME_AUDIT_DIFF_FIELDS]).toEqual(['display_name'])
    expect(DISPLAY_NAME_AUDIT_ACTION).toBe('integration_system_display_name_changed')
    expect(auditActionLabel(DISPLAY_NAME_AUDIT_ACTION)).toBe('变更系统显示名')
  })

  it('BE08 未接线时修改请求显式拒绝，无网络副作用', async () => {
    expect(SYSTEM_DISPLAY_BACKEND_WIRED).toBe(false)
    const get = spyOn(client, 'get')
    const post = spyOn(client, 'post')
    try {
      let message = ''
      try {
        await updateSystemDisplayName(SYS, ACTIVE_SYS, { displayName: '新展示名', expectedVersion: 1 }, WRITER)
      } catch (err) {
        message = err instanceof Error ? err.message : String(err)
      }
      expect(message).toBe('系统显示名治理面未接线')
      expect(get).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
    } finally {
      get.mockRestore()
      post.mockRestore()
    }
  })
})
