import { describe, expect, it } from 'bun:test'
import {
  assertDisplayNameChangeAllowed,
  assertNoSenderIdentityFields,
  displayNameRequestBody,
  displayNameResponseSafeKeys,
  displayNameWiredOption,
  toDisplayNameMutationResult,
} from './displayNamePureFunctions'
import { DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS } from './displayNameContracts'

describe('AD05 GI-15 请求体唯一合法形状（逐键断言防漂移，R1-b-A）', () => {
  it('请求体恰为 {display_name, expected_version} 两键——结构上没有其他发送者身字段', () => {
    const body = displayNameRequestBody({ displayName: '  OA 网关新名  ', expectedVersion: 3 })
    expect(Object.keys(body).sort()).toEqual(['display_name', 'expected_version'])
    expect(body.display_name).toBe('OA 网关新名')
    expect(body.expected_version).toBe(3)
    expect(() => assertNoSenderIdentityFields(body, 'shape')).not.toThrow()
  })

  it('expected_version 非正整数 → fail-loud（CAS 必填）', () => {
    expect(() => displayNameRequestBody({ displayName: 'x', expectedVersion: 0 })).toThrow('expected_version')
    expect(() => displayNameRequestBody({ displayName: 'x', expectedVersion: -1 })).toThrow('expected_version')
    expect(() => displayNameRequestBody({ displayName: 'x', expectedVersion: 1.5 })).toThrow('expected_version')
    expect(() => displayNameRequestBody({ displayName: 'x', expectedVersion: Number.NaN })).toThrow('expected_version')
  })

  it('五别名逐键熔断：请求体出现任一禁止键即 fail-loud', () => {
    const base = { display_name: 'x', expected_version: 1 }
    for (const key of DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS) {
      expect(() => assertNoSenderIdentityFields({ ...base, [key]: 'v' }, 'alias')).toThrow('发送者身字段')
      expect(() => assertNoSenderIdentityFields({ ...base, [key]: 'v' }, 'alias')).toThrow(key)
    }
    expect(() => assertNoSenderIdentityFields(base, 'clean')).not.toThrow()
    expect(() => assertNoSenderIdentityFields(null, 'null')).not.toThrow()
    expect(() => assertNoSenderIdentityFields('x', 'str')).not.toThrow()
    expect(() => assertNoSenderIdentityFields(['display_name'], 'arr')).not.toThrow()
  })
})

describe('AD05 GI-15 CAS 动作门（fail-closed）', () => {
  it('未知生命周期状态 → 拒绝', () => {
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'unknown', displayName: '旧名' }, '新名')
    ).toThrow('不可识别')
  })

  it('archived 终态 → 拒绝', () => {
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'archived', displayName: '旧名' }, '新名')
    ).toThrow('已归档')
  })

  it('新名与当前名相同（trim 后）→ 拒绝（无变化不空转版本）', () => {
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'active', displayName: 'OA 网关' }, '  OA 网关  ')
    ).toThrow('未变化')
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'active', displayName: 'OA 网关' }, 'OA 网关新名')
    ).not.toThrow()
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'draft', displayName: 'OA 网关' }, 'OA 网关新名')
    ).not.toThrow()
    expect(() =>
      assertDisplayNameChangeAllowed({ status: 'disabled', displayName: 'OA 网关' }, 'OA 网关新名')
    ).not.toThrow()
  })
})

describe('AD05 GI-15 响应投影（白名单 + 回显熔断）', () => {
  it('合法形状 {ok:true, configuration_version} → 投影为驼峰且逐键', () => {
    const result = toDisplayNameMutationResult({ ok: true, configuration_version: 7 }, 'ctx')
    expect(Object.keys(result).sort()).toEqual(['configurationVersion', 'ok'])
    expect(result.ok).toBe(true)
    expect(result.configurationVersion).toBe(7)
    expect(toDisplayNameMutationResult({ ok: true, configuration_version: '9' }, 'ctx').configurationVersion).toBe(9)
  })

  it('五别名回显（含 display_name 本键）= 契约违约 → 熔断 fail-loud', () => {
    for (const key of ['display_name', 'system_display_name', 'sender_display_name', 'sender_name', 'system_name']) {
      expect(() =>
        toDisplayNameMutationResult({ ok: true, configuration_version: 2, [key]: 'echo' }, 'echo')
      ).toThrow('契约违约')
    }
  })

  it('ok !== true / 缺版本 / 非对象 → 形状非法抛错', () => {
    expect(() => toDisplayNameMutationResult({ ok: false, configuration_version: 2 }, 'ctx')).toThrow('ok !== true')
    expect(() => toDisplayNameMutationResult({ ok: true }, 'ctx')).toThrow('configuration_version')
    expect(() => toDisplayNameMutationResult({ ok: true, configuration_version: 0 }, 'ctx')).toThrow('configuration_version')
    expect(() => toDisplayNameMutationResult(null, 'ctx')).toThrow('形状非法')
    expect(() => toDisplayNameMutationResult('x', 'ctx')).toThrow('形状非法')
  })

  it('响应白名单键集合恰为 {ok, configuration_version}；接线开关选项暴露 wired=false', () => {
    expect([...displayNameResponseSafeKeys()].sort()).toEqual(['configuration_version', 'ok'])
    expect(displayNameWiredOption()).toEqual({ wired: false })
  })
})
