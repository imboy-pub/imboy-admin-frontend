/**
 * Admin 第三方系统集成治理面 — 冻结合同（路径 / 权限 / 生命周期 / 密钥）。
 *
 * 合同版本：**v0.9 provisional → INT01 FROZEN**（int01-frozen.md：GI-01..13
 * 后端已实现；INT03 对照矩阵见 RESULTS/INT03/receipt.md——GI-14★ 未采纳
 * （绑定发起=INT-51 internal 自服务，backend bindings 分发 GET-only）。
 * 接线状态：AD08 真实栈联验六腿绿后已翻 true（292040e，四常量同批翻转）。
 *
 * 硬边界（镜像 enterprise_apps/api/contracts.ts:4-7）：
 * Admin 是 **Human/Admin 会话**（adm cookie），**不得**调用内部 HMAC 面
 * （ib_int_/ibs_ 凭证域专属）。本文件的 BASE 挂在 `client.ts` 的
 * `BASE_URL = '/api/adm'` 之下，最终形如 `/api/adm/enterprise/integration/...`，
 * 与内部凭证域前缀在字符串层面就不相交（凭证对治理面必须 401/403）。
 *
 * 后端状态：GI-01..GI-13 端点均已实现（BE01/BE02 等已落地），AD08 真实栈
 * 联验后 `INTEGRATION_BACKEND_WIRED = true`。该常量保留为**回滚开关**：
 * 置回 false 时一切 404/501 归类为 `aggregationUnavailable`，页面诚实失败，
 * 不伪造任何数据（线上排障用，非常态路径）。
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
export const INTEGRATION_BACKEND_WIRED = true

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

/**
 * 绑定状态机（合同 §A.1 GI-03：binding_state ∈ pending|confirmed|disabled|revoked）。
 * pending→confirmed（GI-10 确认激活）→disabled（GI-11 停用）→active 复用 confirmed；
 * revoked（GI-13 软解绑）为终态（重绑语义 = 开放问题 E-13，INT01 拍板）。
 */
export const BINDING_STATES = ['pending', 'confirmed', 'disabled', 'revoked'] as const
export type BindingState = (typeof BINDING_STATES)[number]

export const BINDING_STATE_LABELS: Record<BindingState, string> = {
  pending: '待确认',
  confirmed: '已确认（启用中）',
  disabled: '已停用',
  revoked: '已解绑',
}

/** 绑定行读面投影白名单（合同 §A.1 GI-09 列表 / GI-03 详情 bindings[]）。 */
export const BINDING_SAFE_KEYS = [
  'system_id',
  'external_organization_id',
  'organization_id',
  'org_display_name',
  'binding_state',
  'enabled',
  'confirmed_owner_user_id',
  'confirmed_at',
  'authorization_expires_at',
  'requested_at',
  'configuration_version',
] as const

/**
 * 绑定族审计 diff 允许字段（合同 §D-10：绑定族字段扩展进 diff 表）。
 * 与 App 域 AUDIT_DIFF_FIELDS（status/expires_at/credential_status/credential_prefix）分域自持。
 */
export const BINDING_AUDIT_DIFF_FIELDS = [
  'enabled',
  'authorization_expires_at',
  'binding_state',
] as const

/** 危险的“敏感键”熔断正则（与 enterprise_apps 同口径，本模块自持一份）。 */
export const SENSITIVE_KEY_PATTERN =
  /(secret|cipher|hmac|digest|password|passwd|authorization|cookie|api_key|private_key|signing_key)/i

/**
 * 合同白名单内的合法例外键：`authorization_expires_at` 是 GI-12 授权有效期
 * 元数据（非凭据头），命中正则词根 authorization 属同形误报；显式豁免并登记。
 */
export const SENSITIVE_PATTERN_EXEMPT_KEYS = ['authorization_expires_at'] as const

/** 熔断正则的单一判定口（含显式豁免表）；投影与测试统一走本函数。 */
export function isSensitiveKey(key: string): boolean {
  if ((SENSITIVE_PATTERN_EXEMPT_KEYS as readonly string[]).includes(key)) return false
  return SENSITIVE_KEY_PATTERN.test(key)
}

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

/** 审计动作码 → 中文（后端 action 字面量集合 §A.2.3；AD03 扩绑定族；AD05 扩显示名族（BE08 §D 草案码，INT01 终核）；AD09 扩 Owner 认领族——action 码为 BE17 v0.9 草案，INT01 终核）。 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  integration_system_created: '创建接入系统',
  integration_key_issued: '签发接入密钥',
  integration_key_rotated: '轮换接入密钥',
  integration_key_revoked: '撤销接入密钥',
  integration_system_status_changed: '系统生命周期变更',
  integration_system_display_name_changed: '变更系统显示名',
  integration_binding_requested: '绑定请求发起',
  integration_binding_confirmed: '绑定确认激活',
  integration_binding_disabled: '绑定停用',
  integration_binding_enabled: '绑定启用',
  integration_binding_expired_set: '绑定有效期设置',
  integration_binding_revoked: '绑定解绑',
  integration_webhook_config_created: '创建 Webhook 订阅',
  integration_webhook_key_rotated: '轮换 Webhook 签名密钥',
  integration_webhook_status_changed: '变更 Webhook 订阅状态',
  integration_webhook_config_deleted: '删除 Webhook 订阅',
  integration_webhook_replay_issued: '重放 Webhook 投递',
  organization_owner_claimed: 'Owner 认领企业',
  organization_owner_changed: 'Owner 变更',
  organization_owner_transferred: 'Owner 转移',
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
 * 绑定行定位段（合同 §A.0：PK(system, external_org)）。
 * external_organization_id 是**来源侧外部企业 ID**（第三方系统的自有 ID，
 * 有效 UTF-8 ≤256 字节），不是平台 TSID——URL 编码后拼入路径。
 */
export const EXTERNAL_ORGANIZATION_ID_MAX_BYTES = 256

export function validateExternalOrganizationId(value: string): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length === 0) return '请填写 external_organization_id'
  if (new TextEncoder().encode(text).length > EXTERNAL_ORGANIZATION_ID_MAX_BYTES) {
    return `external_organization_id 最长 ${EXTERNAL_ORGANIZATION_ID_MAX_BYTES} 字节`
  }
  return null
}

function bindingItemPath(systemId: EntityId, externalOrganizationId: string): string {
  const sys = requirePathId(systemId, 'system_id')
  const ext = validateExternalOrganizationId(externalOrganizationId)
  if (ext !== null) throw new Error(ext)
  return `${ENTERPRISE_INTEGRATION_BASE}/bindings/${sys}/${encodeURIComponent(externalOrganizationId.trim())}`
}

/**
 * 冻结合同表 v0.9：GI-01..GI-08（系统与接入密钥）+ GI-09..GI-13（绑定族，AD03）
 * （be01-contract-draft.md §A.0）。单测逐条断言字符串，防止路径漂移。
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

  /** GI-09 绑定列表（system_id / organization_id 二选一必填，防全表扫） */
  bindings: (params: { systemId?: EntityId; organizationId?: EntityId; state?: string; page?: number; size?: number } = {}) =>
    `${ENTERPRISE_INTEGRATION_BASE}/bindings${query({
      system_id: params.systemId,
      organization_id: params.organizationId,
      state: params.state,
      page: params.page,
      size: params.size,
    })}`,
  /** GI-14★（INT01 裁决：**未采纳**——绑定发起通道=INT-51 internal 自服务
   * （E-7 冻结），backend bindings 分发仅 GET；本常量保留供诚实失败，
   * INT03 对照登记于 RESULTS/INT03/receipt.md）。 */
  createBinding: () => `${ENTERPRISE_INTEGRATION_BASE}/bindings`,
  /** GI-10 Owner/管理员确认激活（ADR-03：确认仅发生在 adm 会话鉴权下；CAS 必填） */
  confirmBinding: (systemId: EntityId, externalOrganizationId: string) =>
    `${bindingItemPath(systemId, externalOrganizationId)}/confirm`,
  /** GI-11 绑定启停（CAS 必填；pending 行禁用非法） */
  bindingEnable: (systemId: EntityId, externalOrganizationId: string) =>
    `${bindingItemPath(systemId, externalOrganizationId)}/enable`,
  /** GI-12 授权有效期设置（CAS 必填；null=取消期限） */
  bindingExpires: (systemId: EntityId, externalOrganizationId: string) =>
    `${bindingItemPath(systemId, externalOrganizationId)}/expires`,
  /** GI-13 解绑（软解绑=revoked+enabled=false；对 pending 行即「拒绝」） */
  unbindBinding: (systemId: EntityId, externalOrganizationId: string) =>
    bindingItemPath(systemId, externalOrganizationId),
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
