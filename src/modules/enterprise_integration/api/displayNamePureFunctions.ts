/**
 * System 发送者展示名受控配置纯函数层（无 IO，可单测；GI-15 / BE08 §D）。
 *
 * 职责（镜像 claimPureFunctions 三类职责）：
 *  1. **响应投影** —— GI-15 响应逐键钉死（`{ok, configuration_version}`；
 *     展示名/身字段回显 = 契约违约，熔断 fail-loud）；
 *  2. **CAS 动作门** —— 未知生命周期状态 fail-closed、archived 终态拒绝、
 *     无变化拒绝（镜像 assertSystemStatusTransition 范式）；
 *  3. **请求体构造 + 五别名熔断（R1-b-A）** —— 唯一合法形状 =
 *     `{ display_name, expected_version }`，结构上没有 display_name 之外的
 *     任何发送者身字段（含 `system_display_name`）。
 */
import {
  DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS,
  DISPLAY_NAME_RESPONSE_FORBIDDEN_KEYS,
  DISPLAY_NAME_RESPONSE_SAFE_KEYS,
  SYSTEM_DISPLAY_BACKEND_WIRED,
} from './displayNameContracts'
import type { SystemDetail } from './pureFunctions'

// ---------------------------------------------------------------------------
// 1. CAS 动作门（写前纯判定；后端仍为最终裁决）
// ---------------------------------------------------------------------------

/**
 * GI-15 动作合法性（fail-closed；BE08 §D 无「未配置」态——创建即登记）：
 *  - 生命周期状态不可识别 → 拒绝（fail-closed）；
 *  - archived 为终态 → 拒绝（与生命周期写面同口径）；
 *  - 新名与当前名相同（trim 后）→ 拒绝（无变化，不空转 CAS 版本）。
 */
export function assertDisplayNameChangeAllowed(
  system: Pick<SystemDetail, 'status' | 'displayName'>,
  nextDisplayName: string
): void {
  if (system.status === 'unknown') {
    throw new Error('当前生命周期状态不可识别，拒绝修改显示名（fail-closed）')
  }
  if (system.status === 'archived') {
    throw new Error('系统已归档（终态），不可修改显示名')
  }
  const current = system.displayName.trim()
  const next = nextDisplayName.trim()
  if (current.length > 0 && current === next) {
    throw new Error('显示名未变化，无需修改')
  }
}

// ---------------------------------------------------------------------------
// 2. 请求体构造 + 五别名熔断（R1-b-A）
// ---------------------------------------------------------------------------

/**
 * GI-15 请求体唯一合法构造口：`{ display_name, expected_version }`。
 * 逐键钉死——任何新增键都必须先改本函数并通过形状断言（防漂移）。
 */
export function displayNameRequestBody(input: { displayName: string; expectedVersion: number }): Record<string, unknown> {
  const version = typeof input.expectedVersion === 'number' && Number.isSafeInteger(input.expectedVersion) && input.expectedVersion >= 1
    ? input.expectedVersion
    : NaN
  if (Number.isNaN(version)) {
    throw new Error('expected_version 须为正整数（CAS 必填）')
  }
  return {
    display_name: input.displayName.trim(),
    expected_version: version,
  }
}

/**
 * **五别名结构熔断（R1-b-A）**：请求体出现任何发送者身字段键 → fail-loud。
 * 该守卫同时是「未来改动不会悄悄引入别名键」的闸门（防抢占同款结构强制）。
 */
export function assertNoSenderIdentityFields(body: unknown, context: string): void {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return
  const hits = DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS.filter((key) => key in body)
  if (hits.length > 0) {
    throw new Error(`请求体含禁止的发送者身字段（R1-b-A 五别名族）：${hits.join(', ')} (${context})`)
  }
}

// ---------------------------------------------------------------------------
// 3. 响应投影（白名单 + 回显熔断）
// ---------------------------------------------------------------------------

export type DisplayNameMutationResult = {
  ok: true
  configurationVersion: number
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * GI-15 响应投影（BE08 §D：`{ ok: true, configuration_version }`）：
 *  - 五别名（含 display_name 本键）在响应中出现 = 契约违约 → 熔断 fail-loud
 *    （R1-b-A 响应面同纪律）；
 *  - `ok !== true` 或 `configuration_version` 非正整数 → 形状非法抛错；
 *  - 白名单之外的未知键不渲染（前向兼容，INT01 冻结后复核）。
 */
export function toDisplayNameMutationResult(raw: unknown, context: string): DisplayNameMutationResult {
  if (isPlainRecord(raw)) {
    const echoed = DISPLAY_NAME_RESPONSE_FORBIDDEN_KEYS.filter((key) => key in raw)
    if (echoed.length > 0) {
      throw new Error(`响应含禁止回显的展示名/身字段（契约违约）：${echoed.join(', ')} (${context})`)
    }
  }
  if (!isPlainRecord(raw)) {
    throw new Error(`显示名修改响应形状非法 (${context})`)
  }
  if (raw.ok !== true) {
    throw new Error(`显示名修改响应 ok !== true (${context})`)
  }
  const version = raw.configuration_version
  const parsed = typeof version === 'number' && Number.isSafeInteger(version) && version >= 1
    ? version
    : (typeof version === 'string' && version.trim() !== '' && Number.isSafeInteger(Number(version)) && Number(version) >= 1
        ? Number(version)
        : NaN)
  if (Number.isNaN(parsed)) {
    throw new Error(`显示名修改响应缺少合法 configuration_version (${context})`)
  }
  return { ok: true, configurationVersion: parsed }
}

/** 响应白名单键集（供单测集合相等断言；投影实现不逐键外泄未知键）。 */
export function displayNameResponseSafeKeys(): readonly string[] {
  return DISPLAY_NAME_RESPONSE_SAFE_KEYS
}

/** 供面板开关接线分类使用（避免组件直接 import 布尔常量后再包装）。 */
export function displayNameWiredOption(): { wired: boolean } {
  return { wired: SYSTEM_DISPLAY_BACKEND_WIRED }
}
