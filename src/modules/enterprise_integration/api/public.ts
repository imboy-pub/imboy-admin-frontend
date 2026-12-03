/**
 * Admin 第三方系统集成治理面 HTTP 服务层（只调 `/api/adm/enterprise/integration/*`）。
 *
 * 纪律（镜像 enterprise_apps/api/public.ts；合同 v0.9 §D 对齐点）：
 *  1. **不碰内部凭证域前缀**：本文件不发往内部 HMAC 面（ibs_/ib_int_ 凭证域专属）。
 *  2. **secret 只出现一次**：签发/轮换响应的 `secret_once.credential` 在服务层内部
 *     拆出明文并直接交给 `secretOnetime` 内存仓，**函数只返回 windowId 与密钥元数据**
 *     —— secret 不进入 React Query 缓存、不进入组件 state、不进 URL、不进任何 storage。
 *  3. **读面熔断**：所有读响应过 `assertNoSecretFields` / `assertNoPayloadFields`
 *     / `assertNoSecretEcho`（后者用 md5 指纹比对，仓内不留明文）。
 *     已签发 secret（含 ibs_ 域）进同一指纹集，任何后续响应回显即熔断。
 *  4. **写面 fail-closed**：调用方必须显式传入自己的权限集，缺
 *     `enterprise_business:write` 即在**发请求前**抛错。
 */
import { md5 } from 'js-md5'
import client from '@/services/api/client'
import type { ApiResponse } from '@/types/api'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { EntityId } from '@/types/common'
import {
  DEFAULT_PAGE_SIZE,
  ENDPOINTS,
  clampPage,
  clampPageSize,
  type SystemStatus,
} from './contracts'
import { assertNoPayloadFields, assertNoSecretFields, collectStringValues } from './guards'
import {
  assertSystemStatusTransition,
  assertWriteAllowed,
  toAccessKeyMetaList,
  toIssuedKeyOnce,
  toSystemDetailFromPayload,
  toSystemPage,
  type AccessKeyMeta,
  type SystemDetail,
  type SystemPage,
} from './pureFunctions'
import { armOnce } from './secretOnetime'

/**
 * 已签发 secret 的 md5 指纹集（**只留指纹，不留明文**；ibs_ 域自持一份，
 * 与 enterprise_apps 域隔离——域混存无碍，但模块自持避免跨模块可变状态）。
 * 任何后续响应若回显已签发 secret，指纹比对命中 → 抛错。
 */
const issuedSecretFingerprints = new Set<string>()

function fingerprint(secret: string): string {
  return md5(secret)
}

/** 递归找出 payload 里所有字符串值，逐个与已签发指纹比对。 */
function findSecretEcho(payload: unknown, fingerprints: ReadonlySet<string>): string | null {
  if (fingerprints.size === 0) return null
  for (const value of collectStringValues(payload)) {
    if (value.length >= 8 && fingerprints.has(fingerprint(value))) return value
  }
  return null
}

function assertNoSecretEcho(payload: unknown, context: string): void {
  const echoed = findSecretEcho(payload, issuedSecretFingerprints)
  if (echoed !== null) {
    throw new Error(`已签发的 secret 在后续响应中被二次回显 (${context})`)
  }
}

function guardRead(payload: unknown, context: string): void {
  assertNoSecretFields(payload, context)
  assertNoPayloadFields(payload, context)
  assertNoSecretEcho(payload, context)
}

function requireSystemId(systemId: EntityId): EntityId {
  const id = typeof systemId === 'string' ? systemId.trim() : ''
  if (id.length === 0) throw new Error('缺少必填 ID：system_id')
  return id
}

// ---------------------------------------------------------------------------
// 读面（GI-01 / GI-03 / GI-05）
// ---------------------------------------------------------------------------

/** GI-01 系统列表。 */
export async function listSystems(
  params: { page?: number; size?: number; status?: string; q?: string } = {}
): Promise<SystemPage> {
  const size = clampPageSize(params.size ?? DEFAULT_PAGE_SIZE)
  const response = await client.get<ApiResponse<unknown>>(
    ENDPOINTS.systems({ ...params, page: clampPage(params.page ?? 1), size })
  )
  const payload = requireApiPayload(response.data, 'GET admin integration systems')
  guardRead(payload, 'GET admin integration systems')
  return toSystemPage(payload, size)
}

/** GI-03 系统详情（含 configuration_version；keys/bindings 由面板按需另取）。 */
export async function getSystemDetail(systemId: EntityId): Promise<SystemDetail> {
  const id = requireSystemId(systemId)
  const response = await client.get<ApiResponse<unknown>>(ENDPOINTS.systemDetail(id))
  const payload = requireApiPayload(response.data, 'GET admin integration system detail')
  guardRead(payload, 'GET admin integration system detail')
  return toSystemDetailFromPayload(payload)
}

/** GI-05 接入密钥元数据列表（无 secret / 无 digest）。 */
export async function listKeys(systemId: EntityId): Promise<AccessKeyMeta[]> {
  const id = requireSystemId(systemId)
  const response = await client.get<ApiResponse<unknown>>(ENDPOINTS.keys(id))
  const payload = requireApiPayload(response.data, 'GET admin integration keys')
  guardRead(payload, 'GET admin integration keys')
  return toAccessKeyMetaList(payload)
}

// ---------------------------------------------------------------------------
// 写面（全部要求显式权限集；GI-04 另要求 expected_version CAS）
// ---------------------------------------------------------------------------

export type MutateOptions = {
  /** 调用方当前权限集（来自 /rbac/me）；缺 write 即拒绝。 */
  permissions: readonly string[]
  /** 幂等键（Admin 写面与 internal 面 INV-7 同口径）。 */
  idempotencyKey?: string
}

function writeHeaders(options: MutateOptions): Record<string, string> {
  const key = typeof options.idempotencyKey === 'string' ? options.idempotencyKey.trim() : ''
  return key.length > 0 ? { 'Idempotency-Key': key } : {}
}

/** 生成幂等键（浏览器 crypto.randomUUID；不可用时退化为时间戳+随机）。 */
export function newIdempotencyKey(): string {
  const cryptoObj = globalThis.crypto
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID()
  }
  return `admin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export type IssuedKeyResult = {
  key: AccessKeyMeta
  /** 一次性展示窗口号（**不含 secret 本体**）。 */
  windowId: number
}

/** GI-02 创建系统（含首密钥签发；事务语义由后端保证）。 */
export async function createSystem(
  input: { name: string; displayName: string; expiresAt?: string | null },
  options: MutateOptions
): Promise<IssuedKeyResult> {
  assertWriteAllowed(options.permissions, 'create_integration_system')
  const name = input.name.trim()
  const displayName = input.displayName.trim()
  if (name.length === 0) throw new Error('缺少系统机器名 name')
  if (displayName.length === 0) throw new Error('缺少系统显示名 display_name')
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.createSystem(),
    {
      name,
      display_name: displayName,
      expires_at: input.expiresAt ?? null,
    },
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin create integration system')
  const once = toIssuedKeyOnce(payload, 'POST admin create integration system')
  issuedSecretFingerprints.add(fingerprint(once.secret))
  const windowId = armOnce({
    credentialId: once.key.id,
    credentialPrefix: once.key.prefix,
    secret: once.secret,
    mode: 'issue',
  })
  return { key: once.key, windowId }
}

/** GI-04 生命周期迁移（draft/active/disabled/archived；CAS 必填）。 */
export async function changeSystemStatus(
  systemId: EntityId,
  input: { currentStatus: SystemDetail['status']; target: SystemStatus; expectedVersion: number },
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'change_integration_system_status')
  assertSystemStatusTransition(input.currentStatus, input.target)
  const id = requireSystemId(systemId)
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.systemStatus(id),
    { status: input.target, expected_version: input.expectedVersion },
    { headers: writeHeaders(options) }
  )
  requireApiPayload(response.data, 'POST admin integration system status')
}

/**
 * GI-06 追加签发密钥。
 *
 * ⚠️ 返回值**不含 secret**：明文从 `secret_once.credential` 拆出后立刻进
 * `secretOnetime` 内存仓，由页面用 `readOnce(key.id)` 读出一次。
 */
export async function issueKey(
  systemId: EntityId,
  input: { expiresAt?: string | null } = {},
  options: MutateOptions
): Promise<IssuedKeyResult> {
  assertWriteAllowed(options.permissions, 'issue_integration_key')
  const id = requireSystemId(systemId)
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.issueKey(id),
    input.expiresAt ? { expires_at: input.expiresAt } : {},
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin issue integration key')
  const once = toIssuedKeyOnce(payload, 'POST admin issue integration key')
  issuedSecretFingerprints.add(fingerprint(once.secret))
  const windowId = armOnce({
    credentialId: once.key.id,
    credentialPrefix: once.key.prefix,
    secret: once.secret,
    mode: 'issue',
  })
  return { key: once.key, windowId }
}

/** GI-07 轮换密钥（旧 key 原子置 revoked + 新 key active；唯一携带 secret 的响应之一）。 */
export async function rotateKey(
  systemId: EntityId,
  keyId: EntityId,
  options: MutateOptions
): Promise<IssuedKeyResult> {
  assertWriteAllowed(options.permissions, 'rotate_integration_key')
  const id = requireSystemId(systemId)
  const key = typeof keyId === 'string' ? keyId.trim() : ''
  if (key.length === 0) throw new Error('缺少必填 ID：key_id')
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.rotateKey(id, key),
    {},
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin rotate integration key')
  const once = toIssuedKeyOnce(payload, 'POST admin rotate integration key')
  issuedSecretFingerprints.add(fingerprint(once.secret))
  const windowId = armOnce({
    credentialId: once.key.id,
    credentialPrefix: once.key.prefix,
    secret: once.secret,
    mode: 'rotate',
  })
  return { key: once.key, windowId }
}

/** GI-08 撤销密钥（敏感动作，UI 需二次确认）。 */
export async function revokeKey(
  systemId: EntityId,
  keyId: EntityId,
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'revoke_integration_key')
  const id = requireSystemId(systemId)
  const key = typeof keyId === 'string' ? keyId.trim() : ''
  if (key.length === 0) throw new Error('缺少必填 ID：key_id')
  const response = await client.delete<ApiResponse<unknown>>(
    ENDPOINTS.revokeKey(id, key),
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'DELETE admin integration key')
  guardRead(payload, 'DELETE admin integration key')
}
