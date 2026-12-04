/**
 * Owner 认领治理面（策略 A / ADR-000-13 + ADR-000-14 F-4）— 草案合同。
 *
 * 合同版本：**BE17 v0.9 → INT01 FROZEN 编号**（int01-frozen.md F-11：GI-24 认领 /
 * GI-25 变更 / GI-26 转移 转正式冻结号；GI-27/28★ 仍未获编号）。⚠️ 后端实现
 * 状态（INT03 对照）：adm_enterprise_integration_handler 无 organizations/
 * claim 分发动作——BE17 认领面未实现，本域保持 OWNER_CLAIM_BACKEND_WIRED=false
 * 诚实未接线（INT03 登记：实现归属=BE17 后续）。
 *
 * 产品语义（PRD §3.13 / ADR-000-13 属主 8 条）：
 *  - 企业所有权（owner claim）与来源绑定（source binding）是**两个独立关系**；
 *  - 认领证据 v0.9 口径（F-4）：**来源目录同步数据中的 owner 标记**——
 *    `claimant 可映射到来源目录版本中被标记为 owner 的 external 身份`；
 *    无标记 → **fail-closed 拒绝**；
 *  - **防抢占（D-5/D-8，强制）**：本面不提供「任意管理员直接改写 Owner」的
 *    自由表单；认领/变更/转移一律**证据驱动**（请求体只携带目录证据 +
 *    审计原因，**禁止裸 owner_id 输入**——结构层面由 `assertNoBareOwnerRewrite`
 *    熔断兜底）；全部动作留审计（operator、时间、前后 owner、证据类型）。
 *
 * ⚠️ 后端状态：BE17 未接线。`OWNER_CLAIM_BACKEND_WIRED = false` 期间一切
 * 404/501 归类为 `aggregationUnavailable`，页面诚实失败，不伪造任何数据。
 * 与 INT01/INT03 的差异点登记见 RESULTS/G3DISPATCH/ad09-contract-delta.md。
 */
import { ENTERPRISE_INTEGRATION_BASE } from './contracts'
import type { EntityId } from '@/types/common'

/** BE17 接线开关（接线下不真实发请求；先例=INTEGRATION_BACKEND_WIRED/WEBHOOK_BACKEND_WIRED）。 */
export const OWNER_CLAIM_BACKEND_WIRED = false

/**
 * Owner 认领状态（ADR-000-13 D-1 / ADR-000-14 F-1：存量企业全部 claimed，
 * 首同步自动创建的企业为 pending_claim）。
 */
export const OWNER_CLAIM_STATUSES = ['pending_claim', 'claimed'] as const
export type OwnerClaimStatus = (typeof OWNER_CLAIM_STATUSES)[number]

export const OWNER_CLAIM_STATUS_LABELS: Record<OwnerClaimStatus, string> = {
  pending_claim: '待认领',
  claimed: '已认领',
}

/**
 * 企业读面投影白名单（GI-27★ 草案列表行；D-8 管理面可见性）。
 * `directory_owner_marker` 是唯一认领证据来源（v0.9 F-4 口径）；无标记 =
 * fail-closed。不含任何 secret/payload 家族键。
 */
export const OWNER_CLAIM_ORG_SAFE_KEYS = [
  'id',
  'name',
  'display_name',
  'owner_claim_status',
  'owner_id',
  'owner_claim_version',
  'directory_owner_marker',
  'created_at',
  'updated_at',
] as const

/**
 * 目录 Owner 标记（v0.9 证据形态；★证据形态细化留 INT01 候选 E-13）。
 * 只含**来源侧**身份（来源系统 + 外部用户 ID），**不含 IMBoy user id**——
 * claimant 到 external 身份的映射由后端可信身份验证完成，前端不传 owner_id。
 */
export type DirectoryOwnerEvidence = {
  sourceSystemId: string
  externalUserId: string
}

/** 认领审计事件行（GI-28★ 草案；F-4：operator、时间、前后 owner、证据类型）。 */
export const OWNER_CLAIM_EVENT_SAFE_KEYS = [
  'action',
  'operator_id',
  'occurred_at',
  'previous_owner_id',
  'next_owner_id',
  'evidence_type',
] as const

/**
 * **防抢占结构熔断**：认领/变更/转移请求体里绝不允许出现的键（出现即视为
 * 试图裸改写 Owner，前端 fail-loud 拒绝发出）。管理面必须经证据通道，
 * 禁止任何「直接指定 IMBoy user id 为新 Owner」的输入。
 */
export const BARE_OWNER_REWRITE_FORBIDDEN_KEYS = [
  'owner_id',
  'owner_user_id',
  'new_owner_id',
  'target_owner_id',
  'confirmed_owner_user_id',
] as const

/** 变更/转移的审计原因边界（1..512；审计必填，进审计事件）。 */
export const CLAIM_REASON_MAX_LENGTH = 512

/** external 身份字节上限（与 external_organization_id 同口径）。 */
export const DIRECTORY_EXTERNAL_USER_ID_MAX_BYTES = 256

type QueryValue = string | number | undefined

function query(params: Record<string, QueryValue>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  return parts.length > 0 ? `?${parts.join('&')}` : ''
}

function organizationPath(organizationId: EntityId): string {
  const id = typeof organizationId === 'string' ? organizationId.trim() : ''
  if (id.length === 0) throw new Error('缺少必填 ID：organization_id')
  return `${ENTERPRISE_INTEGRATION_BASE}/organizations/${encodeURIComponent(id)}`
}

/**
 * 草案端点表（单测逐条断言字符串，防路径漂移）。
 * GI-24/25/26 号来自 ADR-000-14 F-4；GI-27/28★ 为本卡申请的草案号
 * （INT01 未分配，冲突时以 INT01 冻结为准 → 见 contract delta 文档）。
 */
export const OWNER_CLAIM_ENDPOINTS = {
  /** GI-27★ 草案：企业列表（按 owner_claim_status 过滤；D-8 管理面可见性） */
  organizations: (params: { claimStatus?: OwnerClaimStatus; page?: number; size?: number; q?: string } = {}) =>
    `${ENTERPRISE_INTEGRATION_BASE}/organizations${query({
      owner_claim_status: params.claimStatus,
      page: params.page,
      size: params.size,
      q: params.q,
    })}`,
  /** GI-24 认领（F-4；证据=目录 owner 标记；无标记 fail-closed） */
  claim: (organizationId: EntityId) => `${organizationPath(organizationId)}/claim`,
  /** GI-25 变更（F-4；已认领企业；证据驱动 + 审计原因） */
  ownerChange: (organizationId: EntityId) => `${organizationPath(organizationId)}/owner-change`,
  /** GI-26 转移（F-4；已认领企业；证据驱动 + 审计原因） */
  ownerTransfer: (organizationId: EntityId) => `${organizationPath(organizationId)}/owner-transfer`,
  /** GI-28★ 草案：认领审计事件（F-4：全部认领/变更/转移产生审计事件） */
  events: (organizationId: EntityId) => `${organizationPath(organizationId)}/owner-claim-events`,
} as const
