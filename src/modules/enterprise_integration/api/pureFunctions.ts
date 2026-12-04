/**
 * Admin 第三方系统集成治理面纯函数层（可单测，无 IO）。
 *
 * 镜像 enterprise_apps/api/pureFunctions.ts 三类职责：
 *   1. **白名单投影** —— 每个视图的键集合被逐键钉死（无 secret hydration）；
 *      未登记取值一律 fail-safe 到 `unknown`/丢弃，不猜测。
 *   2. **语义判定** —— 系统生命周期迁移、密钥到期、secret_once 信封解析。
 *   3. **失败分类 / RBAC 纯闸门** —— 把后端/传输/前端守卫错误映射成稳定 UI 状态；
 *      写权限的最终 fail-closed 判定。
 *
 * 熔断守卫在 `guards.ts`（单一职责拆分，便于独立取证）。
 */
import { coerceEntityId } from '@/lib/entityId'
import { toApiInstantIso } from '@/lib/apiInstant'
import { assertNoSecretFields } from './guards'
import type { EntityId } from '@/types/common'
import {
  ACCESS_KEY_SAFE_KEYS,
  ACCESS_KEY_STATUSES,
  AUDIT_ACTION_LABELS,
  BINDING_SAFE_KEYS,
  BINDING_STATES,
  BINDING_STATE_LABELS,
  INTEGRATION_BACKEND_WIRED,
  READ_PERMISSION,
  SYSTEM_NAME_MAX_LENGTH,
  SYSTEM_NAME_PATTERN,
  SYSTEM_SAFE_KEYS,
  SYSTEM_STATUSES,
  SYSTEM_STATUS_LABELS,
  SYSTEM_STATUS_TRANSITIONS,
  SYSTEM_DISPLAY_NAME_MAX_LENGTH,
  WRITE_PERMISSION,
  isSensitiveKey,
  type AccessKeyStatus,
  type BindingState,
  type SystemStatus,
} from './contracts'

/** 未知取值的安全侧标记：不猜测、不误标。 */
type Unknownable<T extends string> = T | 'unknown'

// ---------------------------------------------------------------------------
// 1. 白名单投影
// ---------------------------------------------------------------------------

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function toStr(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function toId(value: unknown): EntityId | null {
  const id = coerceEntityId(value, '')
  return id.length > 0 ? id : null
}

function toIntOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed)) return parsed
  }
  return null
}

function toInt(value: unknown, fallback = 0): number {
  return toIntOrNull(value) ?? fallback
}

/** 白名单投影：只保留 allowKeys（且不含敏感键；isSensitiveKey 含豁免表）。 */
function pickAllowed(raw: Record<string, unknown>, allowKeys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of allowKeys) {
    if (isSensitiveKey(key)) continue
    if (key in raw) out[key] = raw[key]
  }
  return out
}

export function toSystemStatus(value: unknown): Unknownable<SystemStatus> {
  const raw = toStr(value)
  return (SYSTEM_STATUSES as readonly string[]).includes(raw) ? (raw as SystemStatus) : 'unknown'
}

export function systemStatusLabel(status: Unknownable<SystemStatus>): string {
  if (status === 'unknown') return '未知状态（fail-safe）'
  return SYSTEM_STATUS_LABELS[status]
}

/**
 * 系统机器名校验（合同 §A.1 GI-02：`^[a-z0-9][a-z0-9_-]*$`，1..128）。
 * 返回 null = 合法；字符串 = 违规文案。
 */
export function validateSystemName(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed.length === 0) return '请填写系统机器名（name）'
  if (trimmed.length > SYSTEM_NAME_MAX_LENGTH) return `name 长度须为 1..${SYSTEM_NAME_MAX_LENGTH}`
  if (!SYSTEM_NAME_PATTERN.test(trimmed)) return 'name 须为小写字母/数字开头，仅含小写字母、数字、下划线、连字符'
  return null
}

export function validateSystemDisplayName(displayName: string): string | null {
  const trimmed = displayName.trim()
  if (trimmed.length === 0) return '请填写系统显示名（display_name）'
  if (trimmed.length > SYSTEM_DISPLAY_NAME_MAX_LENGTH) {
    return `display_name 长度须为 1..${SYSTEM_DISPLAY_NAME_MAX_LENGTH}`
  }
  return null
}

export type SystemSummary = {
  id: EntityId
  name: string
  displayName: string
  status: Unknownable<SystemStatus>
  keyCount: number
  bindingCount: number
  createdAt: string
  updatedAt: string
}

/** GI-01 列表行投影（SYSTEM_SAFE_KEYS；无 organization_id——系统是平台级实体）。 */
export function toSystemSummary(raw: unknown): SystemSummary | null {
  if (!isPlainRecord(raw)) return null
  const id = toId(raw.id)
  if (id === null) return null
  const safe = pickAllowed(raw, SYSTEM_SAFE_KEYS)
  return {
    id,
    name: toStr(safe.name),
    displayName: toStr(safe.display_name),
    status: toSystemStatus(safe.status),
    keyCount: toInt(safe.key_count, 0),
    bindingCount: toInt(safe.binding_count, 0),
    createdAt: toStr(safe.created_at),
    updatedAt: toStr(safe.updated_at),
  }
}

export type SystemPage = {
  items: SystemSummary[]
  total: number
  page: number
  size: number
}

export function toSystemPage(raw: unknown, fallbackSize: number): SystemPage {
  const record = isPlainRecord(raw) ? raw : {}
  const rawItems = Array.isArray(record.items) ? record.items : []
  const items = rawItems
    .map((item) => toSystemSummary(item))
    .filter((item): item is SystemSummary => item !== null)
  return {
    items,
    total: toInt(record.total, items.length),
    page: toInt(record.page, 1),
    size: toInt(record.size, fallbackSize),
  }
}

export type SystemDetail = SystemSummary & {
  configurationVersion: number
}

/**
 * GI-03 详情端点的两种后端形状都接受：
 *  ① 顶层即 system（`{id,name,status,...}`）；
 *  ② `{system: {...}}` 包裹。
 * 缺 id 抛错（fail-loud，不渲染空壳）。
 */
export function toSystemDetailFromPayload(payload: unknown): SystemDetail {
  const parse = (raw: unknown): SystemDetail | null => {
    const summary = toSystemSummary(raw)
    if (summary === null || !isPlainRecord(raw)) return null
    const safe = pickAllowed(raw, SYSTEM_SAFE_KEYS)
    return { ...summary, configurationVersion: toInt(safe.configuration_version, 1) }
  }
  const direct = parse(payload)
  if (direct !== null) return direct
  if (isPlainRecord(payload)) {
    const wrapped = parse(payload.system)
    if (wrapped !== null) return wrapped
  }
  throw new Error('接入系统详情响应形状非法（缺少 id / system 包裹）')
}

/**
 * 接入密钥元数据视图：**没有** secret / digest 字段（类型层面即不可表达）。
 * `_at` 时刻字段按 enterprise_apps 同款毫秒 adapter（RFC3339 兼容回退）。
 */
export type AccessKeyMeta = {
  id: EntityId
  prefix: string
  status: Unknownable<AccessKeyStatus>
  createdAt: string | null
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  version: number
}

function toKeyInstant(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  return toApiInstantIso(value, 'milliseconds')
    ?? (typeof value === 'string' ? value : String(value))
}

function toAccessKeyStatus(value: unknown): Unknownable<AccessKeyStatus> {
  const raw = toStr(value)
  return (ACCESS_KEY_STATUSES as readonly string[]).includes(raw) ? (raw as AccessKeyStatus) : 'unknown'
}

export function toAccessKeyMeta(raw: unknown): AccessKeyMeta | null {
  if (!isPlainRecord(raw)) return null
  const id = toId(raw.id)
  if (id === null) return null
  const safe = pickAllowed(raw, ACCESS_KEY_SAFE_KEYS)
  return {
    id,
    prefix: toStr(safe.credential_prefix),
    status: toAccessKeyStatus(safe.status),
    createdAt: toKeyInstant(safe.created_at),
    expiresAt: toKeyInstant(safe.expires_at),
    lastUsedAt: toKeyInstant(safe.last_used_at),
    revokedAt: toKeyInstant(safe.revoked_at),
    version: toInt(safe.version, 1),
  }
}

export function toAccessKeyMetaList(raw: unknown): AccessKeyMeta[] {
  const rawItems = Array.isArray(raw) ? raw : []
  return rawItems
    .map((item) => toAccessKeyMeta(item))
    .filter((item): item is AccessKeyMeta => item !== null)
}

/** 密钥到期呈现（客户端派生，不改后端 status）：已撤销优先于期限判定。 */
export function accessKeyExpiryState(
  meta: Pick<AccessKeyMeta, 'status' | 'expiresAt'>,
  now: number = Date.now()
): 'revoked' | 'expired' | 'active' | 'noExpiry' | 'unknown' {
  if (meta.status === 'unknown') return 'unknown'
  if (meta.status === 'revoked') return 'revoked'
  if (meta.expiresAt === null || meta.expiresAt === '') return 'noExpiry'
  const expiresAt = Date.parse(meta.expiresAt)
  if (Number.isNaN(expiresAt)) return 'unknown'
  return expiresAt <= now ? 'expired' : 'active'
}

export function accessKeyExpiryLabel(state: ReturnType<typeof accessKeyExpiryState>): string {
  switch (state) {
    case 'revoked':
      return '已撤销'
    case 'expired':
      return '已过期'
    case 'active':
      return '有效（未过期）'
    case 'noExpiry':
      return '有效（无到期）'
    default:
      return '未知（fail-safe）'
  }
}

/** last-used 呈现：空值不伪造成“刚刚”。 */
export function lastUsedLabel(value: string | null): string {
  const text = value ?? ''
  return text.length > 0 ? text : '从未使用'
}

// ---------------------------------------------------------------------------
// 1.b 绑定投影（AD03，合同 §A.1 GI-09 / GI-03 bindings[]）
// ---------------------------------------------------------------------------

function toBindingState(value: unknown): Unknownable<BindingState> {
  const raw = toStr(value)
  return (BINDING_STATES as readonly string[]).includes(raw) ? (raw as BindingState) : 'unknown'
}

export function bindingStateLabel(state: Unknownable<BindingState>): string {
  if (state === 'unknown') return '未知状态（fail-safe）'
  return BINDING_STATE_LABELS[state]
}

/** 绑定行视图（白名单投影；无 secret/payload——纯授权元数据）。 */
export type BindingView = {
  systemId: EntityId
  externalOrganizationId: string
  organizationId: EntityId | null
  orgDisplayName: string
  bindingState: Unknownable<BindingState>
  enabled: boolean | null
  confirmedOwnerUserId: EntityId | null
  confirmedAt: string | null
  authorizationExpiresAt: string | null
  requestedAt: string
  configurationVersion: number
}

export function toBindingView(raw: unknown): BindingView | null {
  if (!isPlainRecord(raw)) return null
  const external = toStr(raw.external_organization_id)
  if (external.length === 0) return null
  const safe = pickAllowed(raw, BINDING_SAFE_KEYS)
  const systemRaw = isPlainRecord(raw.system) ? raw.system : null
  return {
    systemId: toId(safe.system_id) ?? (systemRaw === null ? '' : toId(systemRaw.id) ?? ''),
    externalOrganizationId: external,
    organizationId: toId(safe.organization_id),
    orgDisplayName: toStr(safe.org_display_name),
    bindingState: toBindingState(safe.binding_state),
    enabled: typeof safe.enabled === 'boolean' ? safe.enabled : null,
    confirmedOwnerUserId: toId(safe.confirmed_owner_user_id),
    confirmedAt: toKeyInstant(safe.confirmed_at),
    authorizationExpiresAt: toKeyInstant(safe.authorization_expires_at),
    requestedAt: toStr(safe.requested_at),
    configurationVersion: toInt(safe.configuration_version, 1),
  }
}

export function toBindingList(raw: unknown): BindingView[] {
  const rawItems = Array.isArray(raw) ? raw : []
  return rawItems.map((item) => toBindingView(item)).filter((item): item is BindingView => item !== null)
}

export type BindingPage = {
  items: BindingView[]
  total: number
  page: number
  size: number
}

export function toBindingPage(raw: unknown, fallbackSize: number): BindingPage {
  const record = isPlainRecord(raw) ? raw : {}
  const items = toBindingList(record.items)
  return {
    items,
    total: toInt(record.total, items.length),
    page: toInt(record.page, 1),
    size: toInt(record.size, fallbackSize),
  }
}

/**
 * 授权有效期呈现（GI-12）：null=长期有效；恰等时刻视为已过期
 * （`expires_at <= now` 判过期，开放问题 E-8 建议口径）；非法时间戳 unknown。
 */
export function bindingExpiryState(
  binding: Pick<BindingView, 'authorizationExpiresAt' | 'bindingState'>,
  now: number = Date.now()
): 'revoked' | 'pending' | 'expired' | 'active' | 'noExpiry' | 'unknown' {
  if (binding.bindingState === 'unknown') return 'unknown'
  if (binding.bindingState === 'revoked') return 'revoked'
  if (binding.bindingState === 'pending') return 'pending'
  if (binding.authorizationExpiresAt === null || binding.authorizationExpiresAt === '') return 'noExpiry'
  const expiresAt = Date.parse(binding.authorizationExpiresAt)
  if (Number.isNaN(expiresAt)) return 'unknown'
  return expiresAt <= now ? 'expired' : 'active'
}

export function bindingExpiryLabel(state: ReturnType<typeof bindingExpiryState>): string {
  switch (state) {
    case 'revoked':
      return '已解绑'
    case 'pending':
      return '待 Owner 确认（未生效）'
    case 'expired':
      return '授权已过期'
    case 'active':
      return '授权有效（未过期）'
    case 'noExpiry':
      return '长期有效（无到期）'
    default:
      return '未知（fail-safe）'
  }
}

/**
 * 绑定动作合法性的纯判定（fail-closed；后端仍为最终裁决）：
 *  - confirm：仅 pending 可确认（GI-10；重复确认 → already_confirmed）；
 *  - enable/disable/expires：pending 行须先确认（GI-11 pending 禁用非法 → invalid_request）；
 *  - unbind（含 pending 的「拒绝」）：pending/confirmed/disabled 可解绑；revoked 为终态。
 */
export function assertBindingActionAllowed(
  binding: Pick<BindingView, 'bindingState'>,
  action: 'confirm' | 'enable' | 'disable' | 'expires' | 'unbind'
): void {
  const state = binding.bindingState
  if (state === 'unknown') {
    throw new Error('绑定状态不可识别，拒绝操作（fail-closed）')
  }
  if (state === 'revoked') {
    throw new Error('绑定已解绑（终态），不可再操作')
  }
  if (action === 'confirm') {
    if (state !== 'pending') throw new Error('仅待确认（pending）绑定可执行 Owner 确认')
    return
  }
  if (state === 'pending') {
    // pending 的 unbind = 「拒绝」（GI-13 软解绑）；其余写动作须先确认
    if (action === 'unbind') return
    throw new Error('待确认（pending）绑定须先经 Owner 确认，才能执行该操作')
  }
}

// ---------------------------------------------------------------------------
// 2. secret_once 信封解析（合同 §0.1）
// ---------------------------------------------------------------------------

/** 签发/轮换响应的**唯一**允许形状：密钥元数据 + `secret_once` 信封。 */
export type IssuedKeyOnce = {
  key: AccessKeyMeta
  /** 从 secret_once.credential 拆出的 secret 部分（明文只此一份，入内存仓后丢弃）。 */
  secret: string
  mode: 'issue' | 'rotate'
  rotatedFromPrefix: string | null
}

/**
 * 从 `ibs_<key_id>.<secret>` 凭证串拆出 secret 部分（第一个 '.' 之后）。
 * 形态不符 → null（调用方抛错，不猜测）。
 */
export function splitCredentialSecret(credential: string): string | null {
  const text = typeof credential === 'string' ? credential.trim() : ''
  const dot = text.indexOf('.')
  if (dot <= 0 || dot === text.length - 1) return null
  const secret = text.slice(dot + 1)
  return secret.length > 0 ? secret : null
}

/**
 * GI-02/GI-06/GI-07 签发/轮换响应解析（合同 §0.1 secret_once 信封）。
 * - `secret_once` 外壳键不在 SECRET_FORBIDDEN_KEYS 精确表内（天然放行）；
 * - 明文只允许存在于 `credential` 值内（响应体不另设重复的 `secret` 键）；
 * - 形状不符即抛错（fail-loud）。
 */
export function toIssuedKeyOnce(raw: unknown, context: string): IssuedKeyOnce {
  // 严格守卫（不豁免任何键）：v0.9 合同明文只存在于 secret_once.credential 值内，
  // 响应若另设裸 secret 键即双重明文 = 契约违约，直接熔断。
  assertNoSecretFields(raw, context)
  if (!isPlainRecord(raw)) {
    throw new Error(`签发响应形状非法 (${context})`)
  }
  const once = isPlainRecord(raw.secret_once) ? raw.secret_once : null
  if (once === null) {
    throw new Error(`签发响应缺少 secret_once 信封 (${context})`)
  }
  const keyRaw = isPlainRecord(raw.key) ? raw.key : isPlainRecord(raw.system) ? raw.system : null
  const key = keyRaw === null ? null : toAccessKeyMeta(keyRaw)
  if (key === null) {
    throw new Error(`签发响应缺少 key id (${context})`)
  }
  const secret = splitCredentialSecret(toStr(once.credential))
  if (secret === null) {
    throw new Error(`secret_once.credential 形态非法（应为 前缀.secret）(${context})`)
  }
  const mode = toStr(once.mode) === 'rotate' ? 'rotate' : 'issue'
  const rotatedFrom = toStr(once.rotated_from_prefix)
  return {
    key,
    secret,
    mode,
    rotatedFromPrefix: rotatedFrom.length > 0 ? rotatedFrom : null,
  }
}

// ---------------------------------------------------------------------------
// 3. 语义判定
// ---------------------------------------------------------------------------

/** 允许的下一个状态（archived 为终态）。未知当前态 → 空集（fail-closed）。 */
export function nextAllowedSystemStatuses(current: Unknownable<SystemStatus>): readonly SystemStatus[] {
  if (current === 'unknown') return []
  return SYSTEM_STATUS_TRANSITIONS[current]
}

export function assertSystemStatusTransition(
  current: Unknownable<SystemStatus>,
  target: SystemStatus
): void {
  if (current === 'unknown') {
    throw new Error('当前生命周期状态不可识别，拒绝迁移（fail-closed）')
  }
  if (current === target) {
    throw new Error(`生命周期已是 ${current}，无需迁移`)
  }
  if (!SYSTEM_STATUS_TRANSITIONS[current].includes(target)) {
    throw new Error(`非法生命周期迁移：${current} → ${target}`)
  }
}

// ---------------------------------------------------------------------------
// 4. 失败分类
// ---------------------------------------------------------------------------

type IntegrationFailureKind =
  | 'contractViolation' // 响应契约违约（含禁止的 secret / payload 字段）—— 前端熔断
  | 'aggregationUnavailable' // 404/501 —— GI 聚合面未接线（BE01 未实现）
  | 'unauthenticated' // 401
  | 'forbidden' // 403 —— RBAC 拒绝
  | 'bindingState' // 403 + 绑定状态族（binding_disabled/binding_expired/owner_confirmation_required/org_not_bound）
  | 'sourceDisabled' // 403 + 来源停用族（application/integration_system/organization_disabled）
  | 'securityGate' // 403 + security_gate_closed（ADR-07 门）
  | 'notFound' // 404 且已接线（资源不存在）
  | 'versionConflict' // 409 + CAS 语义
  | 'idempotencyConflict' // 409 + idempotency_conflict（幂等键冲突）
  | 'conflict' // 409 其它
  | 'validation' // 400/422
  | 'rateLimited' // 429
  | 'serverError' // 5xx
  | 'network'
  | 'unknown'

export type ApiErrorLike = { code?: unknown; msg?: unknown; message?: unknown }

function toApiErrorLike(err: unknown): ApiErrorLike | null {
  if (err && typeof err === 'object' && ('code' in err || 'msg' in err || 'message' in err)) {
    return err as ApiErrorLike
  }
  return null
}

function errorCodeOf(err: ApiErrorLike): number {
  const code = err.code
  if (typeof code === 'number' && Number.isFinite(code)) return code
  if (typeof code === 'string') {
    const parsed = Number(code)
    if (Number.isFinite(parsed)) return parsed
  }
  return -1
}

const CAS_MARKERS = ['stale_version', 'cas_mismatch', 'version_conflict', 'expected_version', 'conflict_stale']
const NETWORK_MARKERS = ['network', 'timeout', 'failed to fetch', 'load failed', 'econnrefused', 'etimedout']
// INT03 对照补齐（stable_error_codes 16 码 + 冻结 adm 错误面映射的分类补全）：
const BINDING_STATE_MARKERS = ['binding_disabled', 'binding_expired', 'owner_confirmation_required', 'org_not_bound']
const SOURCE_DISABLED_MARKERS = ['application_disabled', 'integration_system_disabled', 'organization_disabled']
const SECURITY_GATE_MARKERS = ['security_gate_closed']
const IDEMPOTENCY_MARKERS = ['idempotency_conflict']

function isNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true
  if (err === null || typeof err !== 'object') return false
  const record = err as { name?: unknown; code?: unknown; response?: unknown }
  if (typeof record.code === 'string' && record.code.startsWith('ERR_')) return true
  if (record.name === 'AxiosError') {
    return record.response === undefined || record.response === null
  }
  return false
}

const CONTRACT_VIOLATION_MARKERS = ['禁止的', '熔断', '二次回显', '触发熔断']
const PERMISSION_GUARD_MARKERS = ['缺少 enterprise_business', '权限，拒绝执行']

export function classifyIntegrationFailure(err: unknown, options: { wired?: boolean } = {}): IntegrationFailureKind {
  const wired = options.wired !== false
  const rawMessage = err instanceof Error ? err.message : ''
  if (CONTRACT_VIOLATION_MARKERS.some((marker) => rawMessage.includes(marker))) {
    return 'contractViolation'
  }
  if (PERMISSION_GUARD_MARKERS.some((marker) => rawMessage.includes(marker))) {
    return 'forbidden'
  }
  const apiErr = toApiErrorLike(err)
  if (!apiErr) {
    return isNetworkError(err) ? 'network' : 'unknown'
  }
  const code = errorCodeOf(apiErr)
  const msg = `${toStr(apiErr.msg)} ${toStr(apiErr.message)}`.toLowerCase()
  if (code === 401) return 'unauthenticated'
  if (code === 403) {
    // INT03 对照补齐：403 语义细分（稳定码 marker 优先于 RBAC 文案）。
    // security_gate_closed 冻结落点=503（AD10 更正），此处 403 marker 为防御性保留。
    if (BINDING_STATE_MARKERS.some((marker) => msg.includes(marker))) return 'bindingState'
    if (SOURCE_DISABLED_MARKERS.some((marker) => msg.includes(marker))) return 'sourceDisabled'
    if (SECURITY_GATE_MARKERS.some((marker) => msg.includes(marker))) return 'securityGate'
    return 'forbidden'
  }
  // BE01 未接线期间（wired=false），404 与 501 都归「聚合面未接线」诚实失败
  if (code === 404) return wired ? 'notFound' : 'aggregationUnavailable'
  if (code === 501) return 'aggregationUnavailable'
  // AD10（N-1 备注经 Q1 确认）：security_gate_closed 冻结落点=503
  // （backend enterprise_internal_error.erl:67），非 403——503 分支先于 5xx 兜底
  if (code === 503 && SECURITY_GATE_MARKERS.some((marker) => msg.includes(marker))) return 'securityGate'
  if (code === 409) {
    if (CAS_MARKERS.some((marker) => msg.includes(marker))) return 'versionConflict'
    if (IDEMPOTENCY_MARKERS.some((marker) => msg.includes(marker))) return 'idempotencyConflict'
    return 'conflict'
  }
  if (code === 400 || code === 422) return 'validation'
  if (code === 429) return 'rateLimited'
  if (code >= 500) return 'serverError'
  if (isNetworkError(err) || NETWORK_MARKERS.some((marker) => msg.includes(marker))) return 'network'
  return 'unknown'
}

export function integrationFailureMessage(kind: IntegrationFailureKind): string {
  switch (kind) {
    case 'contractViolation':
      return '响应契约违约：响应体含被禁止的 secret / payload 字段，前端已熔断（不渲染、不缓存）'
    case 'aggregationUnavailable':
      return '集成治理聚合面未接线（/api/adm 集成端点返回 404/501，BE01 未实现）——本页不展示伪造数据'
    case 'unauthenticated':
      return '登录状态已失效，请重新登录'
    case 'forbidden':
      return '缺少 enterprise_business:read / enterprise_business:write 权限（RBAC 拒绝）'
    case 'bindingState':
      return '来源绑定状态不允许此操作（disabled/expired/待 Owner 确认）：请先完成绑定确认或有效期续期'
    case 'sourceDisabled':
      return '来源系统或组织已停用（disabled）：请联系平台管理员启用后再操作'
    case 'securityGate':
      return '安全门关闭（security_gate_closed）：目标会话不满足安全前置条件，操作被拒绝'
    case 'notFound':
      return '资源不存在'
    case 'versionConflict':
      return '版本已过期（expected_version CAS 冲突）：请刷新后按最新 version 重试'
    case 'conflict':
      return '操作与当前状态冲突，请刷新后重试'
    case 'idempotencyConflict':
      return '幂等键冲突（idempotency_conflict）：请更换 Idempotency-Key 后重试'
    case 'validation':
      return '请求参数不合法，请修正后重试'
    case 'rateLimited':
      return '请求过于频繁（429），请稍后重试'
    case 'serverError':
      return '服务端错误（5xx），请稍后重试'
    case 'network':
      return '网络异常，请检查连接后重试'
    default:
      return '操作失败，请稍后重试'
  }
}

/** 审计动作码 → 中文（本模块自持映射；未知动作原样展示）。 */
export function integrationAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action
}

// ---------------------------------------------------------------------------
// 5. RBAC 纯判定（与 useAdminPermission 同口径的单一事实）
// ---------------------------------------------------------------------------

export function hasPermission(permissions: readonly string[], required: string): boolean {
  return permissions.includes(required)
}

export function canReadIntegration(permissions: readonly string[]): boolean {
  return hasPermission(permissions, READ_PERMISSION)
}

export function canWriteIntegration(permissions: readonly string[]): boolean {
  return hasPermission(permissions, WRITE_PERMISSION)
}

/** 写动作的最终闸门（fail-closed）：无 write 权限 → 拒绝，即使 UI 按钮被绕过。 */
export function assertWriteAllowed(permissions: readonly string[], action: string): void {
  if (!canWriteIntegration(permissions)) {
    throw new Error(`缺少 ${WRITE_PERMISSION} 权限，拒绝执行：${action}`)
  }
}

/** 供页面开关接线分类使用（避免各组件直接 import 布尔常量后再包装）。 */
export function integrationWiredOption(): { wired: boolean } {
  return { wired: INTEGRATION_BACKEND_WIRED }
}
