/**
 * Owner 认领治理面纯函数层（无 IO，可单测；镜像 pureFunctions.ts 三类职责）。
 *
 *  1. **白名单投影** —— GI-27★ 列表行 / GI-28★ 审计事件行逐键钉死；
 *  2. **语义判定（防抢占核心）** —— 证据门（无目录 Owner 标记 → fail-closed）、
 *     动作合法性分域（pending_claim 只可认领 / claimed 只可变更转移）、
 *     **裸 owner_id 改写熔断**（请求体禁键表，fail-loud）；
 *  3. **请求体构造** —— 唯一合法形状 = 证据（+ 审计原因），**没有 owner_id 字段**。
 */
import { coerceEntityId } from '@/lib/entityId'
import type { EntityId } from '@/types/common'
import {
  BARE_OWNER_REWRITE_FORBIDDEN_KEYS,
  CLAIM_REASON_MAX_LENGTH,
  DIRECTORY_EXTERNAL_USER_ID_MAX_BYTES,
  OWNER_CLAIM_EVENT_SAFE_KEYS,
  OWNER_CLAIM_ORG_SAFE_KEYS,
  OWNER_CLAIM_STATUSES,
  OWNER_CLAIM_STATUS_LABELS,
  type DirectoryOwnerEvidence,
  type OwnerClaimStatus,
} from './claimContracts'
import { isSensitiveKey } from './contracts'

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

function toInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed)) return parsed
  }
  return fallback
}

function pickAllowed(raw: Record<string, unknown>, allowKeys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of allowKeys) {
    if (isSensitiveKey(key)) continue
    if (key in raw) out[key] = raw[key]
  }
  return out
}

function toOwnerClaimStatus(value: unknown): Unknownable<OwnerClaimStatus> {
  const raw = toStr(value)
  return (OWNER_CLAIM_STATUSES as readonly string[]).includes(raw) ? (raw as OwnerClaimStatus) : 'unknown'
}

export function ownerClaimStatusLabel(status: Unknownable<OwnerClaimStatus>): string {
  if (status === 'unknown') return '未知状态（fail-safe）'
  return OWNER_CLAIM_STATUS_LABELS[status]
}

/** 目录 Owner 标记投影（★形态细化留 INT01 E-13；两侧皆非空才算证据）。 */
export function toDirectoryOwnerEvidence(raw: unknown): DirectoryOwnerEvidence | null {
  if (!isPlainRecord(raw)) return null
  const sourceSystemId = toStr(raw.source_system_id).trim()
  const externalUserId = toStr(raw.external_user_id).trim()
  if (sourceSystemId.length === 0 || externalUserId.length === 0) return null
  return { sourceSystemId, externalUserId }
}

/** GI-27★ 企业行视图（白名单投影；ownerId 在待认领企业上为 null）。 */
export type OwnerClaimOrgView = {
  id: EntityId
  name: string
  displayName: string
  ownerClaimStatus: Unknownable<OwnerClaimStatus>
  ownerId: EntityId | null
  ownerClaimVersion: number
  directoryOwnerMarker: DirectoryOwnerEvidence | null
  createdAt: string
  updatedAt: string
}

export function toOwnerClaimOrgView(raw: unknown): OwnerClaimOrgView | null {
  if (!isPlainRecord(raw)) return null
  const id = toId(raw.id)
  if (id === null) return null
  const safe = pickAllowed(raw, OWNER_CLAIM_ORG_SAFE_KEYS)
  return {
    id,
    name: toStr(safe.name),
    displayName: toStr(safe.display_name),
    ownerClaimStatus: toOwnerClaimStatus(safe.owner_claim_status),
    ownerId: toId(safe.owner_id),
    ownerClaimVersion: toInt(safe.owner_claim_version, 1),
    directoryOwnerMarker: toDirectoryOwnerEvidence(safe.directory_owner_marker),
    createdAt: toStr(safe.created_at),
    updatedAt: toStr(safe.updated_at),
  }
}

export type OwnerClaimOrgPage = {
  items: OwnerClaimOrgView[]
  total: number
  page: number
  size: number
}

export function toOwnerClaimOrgPage(raw: unknown, fallbackSize: number): OwnerClaimOrgPage {
  const record = isPlainRecord(raw) ? raw : {}
  const rawItems = Array.isArray(record.items) ? record.items : []
  const items = rawItems
    .map((item) => toOwnerClaimOrgView(item))
    .filter((item): item is OwnerClaimOrgView => item !== null)
  return {
    items,
    total: toInt(record.total, items.length),
    page: toInt(record.page, 1),
    size: toInt(record.size, fallbackSize),
  }
}

/** GI-28★ 审计事件行视图（F-4：operator、时间、前后 owner、证据类型）。 */
export type OwnerClaimEventView = {
  action: string
  operatorId: EntityId | null
  occurredAt: string
  previousOwnerId: EntityId | null
  nextOwnerId: EntityId | null
  evidenceType: string
}

export function toOwnerClaimEventView(raw: unknown): OwnerClaimEventView | null {
  if (!isPlainRecord(raw)) return null
  const action = toStr(raw.action)
  if (action.length === 0) return null
  const safe = pickAllowed(raw, OWNER_CLAIM_EVENT_SAFE_KEYS)
  return {
    action,
    operatorId: toId(safe.operator_id),
    occurredAt: toStr(safe.occurred_at),
    previousOwnerId: toId(safe.previous_owner_id),
    nextOwnerId: toId(safe.next_owner_id),
    evidenceType: toStr(safe.evidence_type),
  }
}

export function toOwnerClaimEventList(raw: unknown): OwnerClaimEventView[] {
  const rawItems = Array.isArray(raw) ? raw : []
  return rawItems
    .map((item) => toOwnerClaimEventView(item))
    .filter((item): item is OwnerClaimEventView => item !== null)
}

// ---------------------------------------------------------------------------
// 2. 语义判定（防抢占核心，全部 fail-closed）
// ---------------------------------------------------------------------------

export type OwnerClaimAction = 'claim' | 'change' | 'transfer'

/**
 * 证据门：认领/变更/转移都必须有目录 Owner 标记（v0.9 F-4 口径）。
 *  - `ready`          —— 标记在，证据通道可用；
 *  - `missingMarker`  —— 无标记 → 一律拒绝（fail-closed）；
 *  - `unknownStatus`  —— 认领状态不可识别 → 拒绝（fail-closed）。
 */
export function claimEvidenceState(org: Pick<OwnerClaimOrgView, 'ownerClaimStatus' | 'directoryOwnerMarker'>):
  'ready' | 'missingMarker' | 'unknownStatus' {
  if (org.ownerClaimStatus === 'unknown') return 'unknownStatus'
  return org.directoryOwnerMarker === null ? 'missingMarker' : 'ready'
}

/**
 * 动作合法性纯判定（fail-closed；后端 BE17 仍为最终裁决）：
 *  - claim：仅 pending_claim 可认领（已认领不可重复认领）；且证据必须就绪；
 *  - change/transfer：仅 claimed 可操作（待认领须先走认领）；且证据必须就绪。
 * 与 GI-24/25/26 一一对应。
 */
export function assertOwnerClaimActionAllowed(
  org: Pick<OwnerClaimOrgView, 'ownerClaimStatus' | 'directoryOwnerMarker'>,
  action: OwnerClaimAction
): void {
  const evidence = claimEvidenceState(org)
  if (evidence === 'unknownStatus') {
    throw new Error('企业认领状态不可识别，拒绝操作（fail-closed）')
  }
  if (evidence === 'missingMarker') {
    throw new Error('来源目录无 Owner 标记：无认领证据，拒绝操作（fail-closed）')
  }
  if (action === 'claim') {
    if (org.ownerClaimStatus !== 'pending_claim') {
      throw new Error('仅待认领（pending_claim）企业可执行 Owner 认领')
    }
    return
  }
  if (org.ownerClaimStatus !== 'claimed') {
    throw new Error('仅已认领（claimed）企业可执行 Owner 变更/转移；待认领企业须先认领')
  }
}

/**
 * **防抢占结构熔断**（D-5/D-8 强制）：请求体出现任何裸 Owner 键 → fail-loud。
 * 管理面永远经证据通道；该守卫同时是「未来改动不会悄悄引入裸改写」的闸门。
 */
export function assertNoBareOwnerRewrite(body: unknown, context: string): void {
  if (!isPlainRecord(body)) return
  const hits = BARE_OWNER_REWRITE_FORBIDDEN_KEYS.filter((key) => key in body)
  if (hits.length > 0) {
    throw new Error(`请求体含禁止的裸 Owner 改写字段：${hits.join(', ')} (${context})`)
  }
}

// ---------------------------------------------------------------------------
// 3. 校验 + 请求体构造（唯一合法形状 = 证据 [+ 审计原因]，无 owner_id 字段）
// ---------------------------------------------------------------------------

export function validateDirectoryOwnerEvidence(evidence: DirectoryOwnerEvidence): string | null {
  const sourceSystemId = typeof evidence.sourceSystemId === 'string' ? evidence.sourceSystemId.trim() : ''
  const externalUserId = typeof evidence.externalUserId === 'string' ? evidence.externalUserId.trim() : ''
  if (sourceSystemId.length === 0) return '认领证据缺少 source_system_id（来源系统）'
  if (externalUserId.length === 0) return '认领证据缺少 external_user_id（目录 Owner 标记的外部身份）'
  if (new TextEncoder().encode(externalUserId).length > DIRECTORY_EXTERNAL_USER_ID_MAX_BYTES) {
    return `external_user_id 最长 ${DIRECTORY_EXTERNAL_USER_ID_MAX_BYTES} 字节`
  }
  return null
}

/** 变更/转移的审计原因（1..512；进审计事件，必填）。 */
export function validateClaimReason(reason: string): string | null {
  const text = typeof reason === 'string' ? reason.trim() : ''
  if (text.length === 0) return '请填写操作原因（审计必填）'
  if (text.length > CLAIM_REASON_MAX_LENGTH) {
    return `操作原因最长 ${CLAIM_REASON_MAX_LENGTH} 字符`
  }
  return null
}

function evidenceBody(evidence: DirectoryOwnerEvidence): Record<string, unknown> {
  return {
    source_system_id: evidence.sourceSystemId.trim(),
    external_user_id: evidence.externalUserId.trim(),
  }
}

/** GI-24 认领请求体：`{ evidence: { source_system_id, external_user_id } }`。 */
export function claimRequestBody(input: { evidence: DirectoryOwnerEvidence }): Record<string, unknown> {
  return { evidence: evidenceBody(input.evidence) }
}

/** GI-25/26 变更/转移请求体：`{ evidence, reason }`（原因审计必填）。 */
export function ownerMutationRequestBody(input: { evidence: DirectoryOwnerEvidence; reason: string }): Record<string, unknown> {
  return { evidence: evidenceBody(input.evidence), reason: input.reason.trim() }
}

export function requireOrganizationId(organizationId: EntityId): EntityId {
  const id = typeof organizationId === 'string' ? organizationId.trim() : ''
  if (id.length === 0) throw new Error('缺少必填 ID：organization_id')
  return id
}
