/**
 * Admin 第三方系统集成治理面 — 冻结合同（路径 / 权限 / 生命周期 / 密钥）。
 *
 * 合同版本：**v0.9 provisional**（RUN IMBOY_APP_DECOUPLING_20261203_RUN01，
 * ADR-000-09：PREP-07 草案 be01-contract-draft.md §A + SD-01 修订）。
 * 正式冻结在 INT01；届时如有 delta 走 INT03 调和（本文件 ENDPOINTS 是
 * GI-01..GI-13 逐字映射，冻结后逐条复核路径字符串）。
 *
 * 硬边界（镜像 enterprise_apps/api/contracts.ts:4-7）：
 * Admin 是 **Human/Admin 会话**（adm cookie），**不得**调用内部 HMAC 面
 * （ib_int_/ibs_ 凭证域专属）。本文件的 BASE 挂在 `client.ts` 的
 * `BASE_URL = '/api/adm'` 之下，最终形如 `/api/adm/enterprise/integration/...`，
 * 与内部凭证域前缀在字符串层面就不相交（凭证对治理面必须 401/403）。
 *
 * ⚠️ 后端状态：GI-01..GI-13 端点**尚未实现**（BE01/BE02 待落地）。
 * `INTEGRATION_BACKEND_WIRED = false` 期间一切 404/501 归类为
 * `aggregationUnavailable`，页面诚实失败，不伪造任何数据。
 */
import { coerceEntityId } from '@/lib/entityId'
import type { EntityId } from '@/types/common'

/** 挂在 client BASE_URL('/api/adm') 之下的治理面前缀（合同 §A 平台级，无 org 段）。 */
export const ENTERPRISE_INTEGRATION_BASE = '/enterprise/integration'

/** 读取权限码：沿用 enterprise_business:read（不新设权限码，E-11 建议）。 */
export const READ_PERMISSION = 'enterprise_business:read'
/** 写入权限码：沿用 enterprise_business:write（仅 role_id=1 super_admin 持有）。 */
export const WRITE_PERMISSION = 'enterprise_business:write'

/**
 * ⚠️ 后端聚合面接线状态开关（BE01 接线完成后改为 true）。
 *
 * `false`（**当前状态**）：`/api/adm/enterprise/integration/*`（GI-01..GI-13）
 * 尚未在后端注册，404 / 501 归类为 `aggregationUnavailable`，页面显示
 * 「聚合面未接线」的诚实失败。
 * `true`：BE01 已注册 GI 路由族，404 归类为 `notFound`（资源不存在）。
 *
 * 该开关只影响**错误文案分类**，不影响任何请求路径与权限判定。
 */
export const INTEGRATION_BACKEND_WIRED = false

/**
 * 系统生命周期（合同 §0：与 enterprise_apps APPLICATION_STATUSES 同表）。
 */
export const SYSTEM_STATUSES = ['draft', 'active', 'disabled', 'archived'] as const
export type SystemStatus = (typeof SYSTEM_STATUSES)[number]

export const SYSTEM_STATUS_LABELS: Record<SystemStatus, string> = {
  draft: '草稿',
  active: '启用',
  disabled: '停用',
  archived: '归档',
}

/** 允许的生命周期迁移（单向；与 Application 同表，archived 为终态）。 */
export const SYSTEM_STATUS_TRANSITIONS: Record<SystemStatus, readonly SystemStatus[]> = {
  draft: ['active', 'archived'],
  active: ['disabled', 'archived'],
  disabled: ['active', 'archived'],
  archived: [],
}

/** 接入密钥状态（合同 §0：active/revoked/expired，expired 可由 expires_at 推导）。 */
export const ACCESS_KEY_STATUSES = ['active', 'revoked', 'expired'] as const
export type AccessKeyStatus = (typeof ACCESS_KEY_STATUSES)[number]

/**
 * 接入密钥元数据白名单（合同 §A.1 GI-05：键集 = CREDENTIAL_SAFE_KEYS 逐字，
 * **无 secret、无 digest、无 secret_sha256**——digest 在禁表）。
 */
export const ACCESS_KEY_SAFE_KEYS = [
  'id',
  'credential_prefix',
  'status',
  'created_at',
  'expires_at',
  'last_used_at',
  'revoked_at',
  'version',
] as const

/**
 * 系统读面投影白名单（合同 §A.1 GI-01 列表 / GI-03 详情）。
 * 系统是平台级实体（org 归属在绑定层），无 organization_id 键。
 */
export const SYSTEM_SAFE_KEYS = [
  'id',
  'name',
  'display_name',
  'status',
  'key_count',
  'binding_count',
  'configuration_version',
  'created_at',
  'updated_at',
] as const

/** 危险的“敏感键”熔断正则（与 enterprise_apps 同口径，本模块自持一份）。 */
export const SENSITIVE_KEY_PATTERN =
  /(secret|cipher|hmac|digest|password|passwd|authorization|cookie|api_key|private_key|signing_key)/i

/**
 * 响应体里**绝不允许**出现的键（出现即视为后端契约违约，前端熔断并报错）。
 * 精确键表（不含子串命中）——`secret_once` 外壳键不在表内，天然放行
 * （合同 §0.1 守卫兼容性注意）；明文只允许存在于 secret_once.credential 值内。
 */
export const SECRET_FORBIDDEN_KEYS = [
  'secret',
  'secret_digest',
  'secret_hash',
  'credential_secret',
  'credential_hash',
  'token_digest',
  'token_hash',
  'sha256_digest',
  'signing_key',
  'private_key',
] as const

/** 治理面响应里**绝不允许**出现的正文键。 */
export const PAYLOAD_FORBIDDEN_KEYS = [
  'payload',
  'request_body',
  'response_body',
  'body',
  'body_cipher',
  'content',
  'raw_body',
] as const

/** 审计动作码 → 中文（后端 action 字面量集合 §A.2.3，Admin 只展示；AD03 扩绑定族）。 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  integration_system_created: '创建接入系统',
  integration_key_issued: '签发接入密钥',
  integration_key_rotated: '轮换接入密钥',
  integration_key_revoked: '撤销接入密钥',
  integration_system_status_changed: '系统生命周期变更',
}

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action
}

/**
 * 系统机器名形态（合同 §A.1 GI-02：`^[a-z0-9][a-z0-9_-]*$`，1..128）。
 * 前端先校验一层；最终以后端为准。
 */
export const SYSTEM_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/
export const SYSTEM_NAME_MAX_LENGTH = 128
export const SYSTEM_DISPLAY_NAME_MAX_LENGTH = 256

/** 系统域凭证前缀（合同 §0 / E-1 冻结建议：ibs_）。 */
export const INTEGRATION_CREDENTIAL_PREFIX = 'ibs_'

type QueryValue = string | number | undefined

function query(params: Record<string, QueryValue>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  return parts.length > 0 ? `?${parts.join('&')}` : ''
}

function requirePathId(value: EntityId, label: string): string {
  const id = coerceEntityId(value, '')
  if (id.length === 0) {
    throw new Error(`缺少必填 ID：${label}`)
  }
  return encodeURIComponent(id)
}

function systemPath(systemId?: EntityId): string {
  const base = `${ENTERPRISE_INTEGRATION_BASE}/systems`
  if (systemId === undefined) return base
  return `${base}/${requirePathId(systemId, 'system_id')}`
}

function keyPath(systemId: EntityId, keyId?: EntityId): string {
  const base = `${systemPath(systemId)}/keys`
  if (keyId === undefined) return base
  return `${base}/${requirePathId(keyId, 'key_id')}`
}

/**
 * 冻结合同表 v0.9：GI-01..GI-08（系统与接入密钥；be01-contract-draft.md §A.0）。
 * 单测逐条断言字符串，防止路径漂移。GI-09..GI-13（绑定族）由 AD03 追加。
 */
export const ENDPOINTS = {
  /** GI-01 系统列表 */
  systems: (params: { page?: number; size?: number; status?: string; q?: string } = {}) =>
    `${systemPath()}${query({ page: params.page, size: params.size, status: params.status, q: params.q })}`,
  /** GI-02 创建系统（含首密钥签发，唯一携带 secret 的响应之一） */
  createSystem: () => systemPath(),
  /** GI-03 系统详情 */
  systemDetail: (systemId: EntityId) => systemPath(systemId),
  /** GI-04 生命周期迁移（CAS 必填） */
  systemStatus: (systemId: EntityId) => `${systemPath(systemId)}/status`,

  /** GI-05 密钥元数据列表（无 secret / 无 digest） */
  keys: (systemId: EntityId) => keyPath(systemId),
  /** GI-06 追加签发密钥（唯一携带 secret 的响应之一） */
  issueKey: (systemId: EntityId) => keyPath(systemId),
  /** GI-07 轮换密钥（唯一携带 secret 的响应之一） */
  rotateKey: (systemId: EntityId, keyId: EntityId) => `${keyPath(systemId, keyId)}/rotate`,
  /** GI-08 撤销密钥 */
  revokeKey: (systemId: EntityId, keyId: EntityId) => keyPath(systemId, keyId),
} as const

/** 分页边界（合同 §0：page 默认 1 / size 默认 10、上限 100）。 */
export const DEFAULT_PAGE_SIZE = 10
export const MAX_PAGE_SIZE = 100

export function clampPageSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PAGE_SIZE
  const size = Math.trunc(value)
  if (size < 1) return DEFAULT_PAGE_SIZE
  return size > MAX_PAGE_SIZE ? MAX_PAGE_SIZE : size
}

export function clampPage(value: number): number {
  if (!Number.isFinite(value)) return 1
  const page = Math.trunc(value)
  return page < 1 ? 1 : page
}
