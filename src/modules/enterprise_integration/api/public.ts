/**
 * Admin 第三方系统集成治理面 HTTP 服务层（只调 `/api/adm/enterprise/integration/*`）。
 *
 * 纪律（镜像 enterprise_apps/api/public.ts；合同 v0.9 §D 对齐点）：
 *  1. **不碰内部凭证域前缀**：本文件不发往内部 HMAC 面（系统级 HMAC 凭证域专属：仅 ibs_；旧应用凭证已退役）。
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
  assertBindingActionAllowed,
  assertSystemStatusTransition,
  assertWriteAllowed,
  toAccessKeyMetaList,
  toBindingPage,
  toIssuedKeyOnce,
  toSystemDetailFromPayload,
  toSystemPage,
  type AccessKeyMeta,
  type BindingPage,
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

// ---------------------------------------------------------------------------
// 绑定族（AD03，GI-09..GI-13 + GI-14 delta 候选）
// ---------------------------------------------------------------------------

function requireBindingScope(systemId: EntityId, externalOrganizationId: string): { systemId: EntityId; externalOrganizationId: string } {
  const id = requireSystemId(systemId)
  const ext = typeof externalOrganizationId === 'string' ? externalOrganizationId.trim() : ''
  if (ext.length === 0) throw new Error('缺少必填 ID：external_organization_id')
  return { systemId: id, externalOrganizationId: ext }
}

/**
 * GI-09 绑定列表。system_id / organization_id **二选一必填**（防全表扫）；
 * 两者皆空即抛错（不发半截请求）。
 */
export async function listBindings(
  params: { systemId?: EntityId; organizationId?: EntityId; state?: string; page?: number; size?: number } = {}
): Promise<BindingPage> {
  const systemId = typeof params.systemId === 'string' ? params.systemId.trim() : ''
  const organizationId = typeof params.organizationId === 'string' ? params.organizationId.trim() : ''
  if (systemId.length === 0 && organizationId.length === 0) {
    throw new Error('缺少必填查询条件：system_id / organization_id 二选一')
  }
  const size = clampPageSize(params.size ?? DEFAULT_PAGE_SIZE)
  const response = await client.get<ApiResponse<unknown>>(
    ENDPOINTS.bindings({
      systemId: systemId.length > 0 ? systemId : undefined,
      organizationId: organizationId.length > 0 ? organizationId : undefined,
      state: params.state,
      page: clampPage(params.page ?? 1),
      size,
    })
  )
  const payload = requireApiPayload(response.data, 'GET admin integration bindings')
  guardRead(payload, 'GET admin integration bindings')
  return toBindingPage(payload, size)
}

export type CreateBindingInput = {
  systemId: EntityId
  externalOrganizationId: string
  /** 目标平台组织（可选；GI-14 delta 候选参数，INT01 拍板） */
  organizationId?: EntityId
}

/**
 * GI-14★（delta 候选）：Admin 侧发起绑定。
 *
 * ⚠️ v0.9 合同 §A **无本端点**——绑定行的正规发起通道是第三方系统持 ibs_ 密钥
 * 经内部 INT-51（pending 行落库）；Admin 面只承载确认（GI-10）。
 * 本函数按 RUN 卡 AD03「发起绑定入口」要求先行落地，后端未实现时
 * 404/501 → aggregationUnavailable 诚实失败，不伪造数据。
 */
export async function createBinding(
  input: CreateBindingInput,
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'create_integration_binding')
  const scope = requireBindingScope(input.systemId, input.externalOrganizationId)
  const body: Record<string, unknown> = { external_organization_id: scope.externalOrganizationId }
  const organizationId = typeof input.organizationId === 'string' ? input.organizationId.trim() : ''
  if (organizationId.length > 0) body.organization_id = organizationId
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.createBinding(),
    body,
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin create integration binding')
  guardRead(payload, 'POST admin create integration binding')
}

export type ConfirmBindingInput = {
  /** 目标平台组织 TSID（确认时原子落库） */
  organizationId: EntityId
  /** 可信 Owner/管理员 user TSID（ADR-03：确认仅发生在 adm 会话鉴权下） */
  ownerUserId: EntityId
  expectedVersion: number
}

/** GI-10 Owner/管理员确认激活（pending → confirmed；CAS 必填）。 */
export async function confirmBinding(
  systemId: EntityId,
  externalOrganizationId: string,
  input: ConfirmBindingInput,
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'confirm_integration_binding')
  const scope = requireBindingScope(systemId, externalOrganizationId)
  // ADR-03 影响条款：confirmed_owner_user_id 任何内部 HMAC 端点不得暴露或触发；
  // 该字段只进 adm 聚合端点（本函数），不进任何读面展示（读面由 guardRead 熔断兜底）。
  const organizationId = typeof input.organizationId === 'string' ? input.organizationId.trim() : ''
  const ownerUserId = typeof input.ownerUserId === 'string' ? input.ownerUserId.trim() : ''
  if (!/^[1-9][0-9]{0,18}$/.test(organizationId)) throw new Error('organization_id 须为纯数字 TSID')
  if (!/^[1-9][0-9]{0,18}$/.test(ownerUserId)) throw new Error('owner_user_id 须为纯数字 TSID')
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.confirmBinding(scope.systemId, scope.externalOrganizationId),
    {
      organization_id: organizationId,
      owner_user_id: ownerUserId,
      expected_version: input.expectedVersion,
    },
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin confirm integration binding')
  guardRead(payload, 'POST admin confirm integration binding')
}

/** GI-11 绑定启停（CAS 必填；pending 行禁用非法 → 前端先行 fail-closed）。 */
export async function setBindingEnabled(
  systemId: EntityId,
  externalOrganizationId: string,
  binding: { bindingState: 'pending' | 'confirmed' | 'disabled' | 'revoked' | 'unknown' },
  input: { enabled: boolean; expectedVersion: number },
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'set_integration_binding_enabled')
  assertBindingActionAllowed(binding, input.enabled ? 'enable' : 'disable')
  const scope = requireBindingScope(systemId, externalOrganizationId)
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.bindingEnable(scope.systemId, scope.externalOrganizationId),
    { enabled: input.enabled, expected_version: input.expectedVersion },
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin integration binding enable')
  guardRead(payload, 'POST admin integration binding enable')
}

/** GI-12 授权有效期设置（CAS 必填；null=取消期限）。 */
export async function setBindingExpires(
  systemId: EntityId,
  externalOrganizationId: string,
  binding: { bindingState: 'pending' | 'confirmed' | 'disabled' | 'revoked' | 'unknown' },
  input: { authorizationExpiresAt: string | null; expectedVersion: number },
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'set_integration_binding_expires')
  assertBindingActionAllowed(binding, 'expires')
  const scope = requireBindingScope(systemId, externalOrganizationId)
  const expiresAt = input.authorizationExpiresAt
  if (expiresAt !== null && expiresAt !== '' && Number.isNaN(Date.parse(expiresAt))) {
    throw new Error('authorization_expires_at 须为可解析的 RFC3339 时间（或 null）')
  }
  const response = await client.post<ApiResponse<unknown>>(
    ENDPOINTS.bindingExpires(scope.systemId, scope.externalOrganizationId),
    {
      authorization_expires_at: expiresAt === '' ? null : expiresAt,
      expected_version: input.expectedVersion,
    },
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'POST admin integration binding expires')
  guardRead(payload, 'POST admin integration binding expires')
}

/**
 * GI-13 解绑（软解绑=revoked+enabled=false；对 pending 行即「拒绝」）。
 * 不物理删行（保审计连续性）；投影数据/消息 origin 行零改写。
 */
export async function unbindBinding(
  systemId: EntityId,
  externalOrganizationId: string,
  binding: { bindingState: 'pending' | 'confirmed' | 'disabled' | 'revoked' | 'unknown' },
  options: MutateOptions
): Promise<void> {
  assertWriteAllowed(options.permissions, 'unbind_integration_binding')
  assertBindingActionAllowed(binding, 'unbind')
  const scope = requireBindingScope(systemId, externalOrganizationId)
  const response = await client.delete<ApiResponse<unknown>>(
    ENDPOINTS.unbindBinding(scope.systemId, scope.externalOrganizationId),
    { headers: writeHeaders(options) }
  )
  const payload = requireApiPayload(response.data, 'DELETE admin integration binding')
  guardRead(payload, 'DELETE admin integration binding')
}
