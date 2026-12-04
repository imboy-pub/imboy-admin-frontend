/**
 * Owner 认领治理面 HTTP 服务层（GI-24/25/26 + GI-27/28★ 草案；BE17 已接线）。
 *
 * 纪律（镜像 public.ts / webhookPublic.ts）：
 *  1. `OWNER_CLAIM_BACKEND_WIRED` 为回滚开关（当前 true）：置 false 时**显式
 *     拒绝**一切请求（读写均无网络副作用），页面诚实失败，不伪造数据；
 *  2. **写面 fail-closed 双闸**：缺 `enterprise_business:write` 即在发请求前
 *     抛错；请求体过 `assertNoBareOwnerRewrite`（裸 owner_id 改写熔断）后才发出；
 *  3. 读面过 secret/payload 熔断守卫（本域无 secret 签发，无需指纹回显比对，
 *     但禁键守卫照走——合同 §D-3/D-4 对齐）；
 *  4. 幂等键与集成写面同口径（Idempotency-Key 头，复用 newIdempotencyKey）。
 */
import client from '@/services/api/client'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { ApiResponse } from '@/types/api'
import type { EntityId } from '@/types/common'
import { clampPage, clampPageSize, DEFAULT_PAGE_SIZE } from './contracts'
import { assertNoPayloadFields, assertNoSecretFields } from './guards'
import { assertWriteAllowed } from './pureFunctions'
import {
  OWNER_CLAIM_BACKEND_WIRED,
  OWNER_CLAIM_ENDPOINTS,
  type OwnerClaimStatus,
} from './claimContracts'
import {
  assertNoBareOwnerRewrite,
  assertOwnerClaimActionAllowed,
  claimRequestBody,
  ownerMutationRequestBody,
  requireOrganizationId,
  toOwnerClaimEventList,
  toOwnerClaimOrgPage,
  validateClaimReason,
  validateDirectoryOwnerEvidence,
  type OwnerClaimAction,
  type OwnerClaimEventView,
  type OwnerClaimOrgPage,
} from './claimPureFunctions'
import { newIdempotencyKey, type MutateOptions } from './public'

export { newIdempotencyKey }

function requireWired(): void {
  if (!OWNER_CLAIM_BACKEND_WIRED) throw new Error('Owner 认领治理面未接线')
}

/** 读面熔断：secret/payload 禁键（本域无 secret 签发，无指纹回显比对需求）。 */
function readPayload(response: { data: ApiResponse<unknown> }, context: string): unknown {
  const payload = requireApiPayload(response.data, context)
  assertNoSecretFields(payload, context)
  assertNoPayloadFields(payload, context)
  return payload
}

// ---------------------------------------------------------------------------
// 读面（GI-27★ 列表 / GI-28★ 审计事件）
// ---------------------------------------------------------------------------

/** GI-27★ 草案：企业列表（owner_claim_status 过滤，默认待认领；D-8 可见性）。 */
export async function listOwnerClaimOrganizations(
  params: { claimStatus?: OwnerClaimStatus; page?: number; size?: number; q?: string } = {}
): Promise<OwnerClaimOrgPage> {
  requireWired()
  const size = clampPageSize(params.size ?? DEFAULT_PAGE_SIZE)
  const response = await client.get<ApiResponse<unknown>>(
    OWNER_CLAIM_ENDPOINTS.organizations({
      claimStatus: params.claimStatus,
      page: clampPage(params.page ?? 1),
      size,
      q: params.q,
    })
  )
  return toOwnerClaimOrgPage(readPayload(response, 'GET admin owner-claim organizations'), size)
}

/** GI-28★ 草案：某企业的 Owner 认领/变更/转移审计事件（F-4 审计可见）。 */
export async function listOwnerClaimEvents(organizationId: EntityId): Promise<OwnerClaimEventView[]> {
  requireWired()
  const id = requireOrganizationId(organizationId)
  const response = await client.get<ApiResponse<unknown>>(OWNER_CLAIM_ENDPOINTS.events(id))
  return toOwnerClaimEventList(readPayload(response, 'GET admin owner-claim events'))
}

// ---------------------------------------------------------------------------
// 写面（GI-24 认领 / GI-25 变更 / GI-26 转移；证据驱动，禁裸 owner_id）
// ---------------------------------------------------------------------------

type ClaimEvidenceInput = { sourceSystemId: string; externalUserId: string }

/**
 * 写面三闸（顺序即防线）：RBAC → 接线 → 证据门/原因校验 → 裸 Owner 熔断。
 * 返回拼装好的请求（body 只含证据 [+ 原因]，结构上没有 owner_id 字段）。
 */
function prepareClaimWrite(
  organizationId: EntityId,
  org: Parameters<typeof assertOwnerClaimActionAllowed>[0],
  action: OwnerClaimAction,
  options: MutateOptions,
  evidence: ClaimEvidenceInput,
  reason?: string
): { id: EntityId; body: Record<string, unknown>; headers: Record<string, string> } {
  assertWriteAllowed(options.permissions, `${action}_organization_owner`)
  requireWired()
  assertOwnerClaimActionAllowed(org, action)
  const evidenceError = validateDirectoryOwnerEvidence(evidence)
  if (evidenceError !== null) throw new Error(evidenceError)
  let body: Record<string, unknown>
  if (reason === undefined) {
    body = claimRequestBody({ evidence })
  } else {
    const reasonError = validateClaimReason(reason)
    if (reasonError !== null) throw new Error(reasonError)
    body = ownerMutationRequestBody({ evidence, reason })
  }
  assertNoBareOwnerRewrite(body, `${action} organization owner`)
  const key = typeof options.idempotencyKey === 'string' ? options.idempotencyKey.trim() : ''
  return {
    id: requireOrganizationId(organizationId),
    body,
    headers: key.length > 0 ? { 'Idempotency-Key': key } : {},
  }
}

/** GI-24 认领（pending_claim → claimed；证据=目录 Owner 标记）。 */
export async function claimOrganization(
  organizationId: EntityId,
  org: Parameters<typeof assertOwnerClaimActionAllowed>[0],
  input: { evidence: ClaimEvidenceInput },
  options: MutateOptions
): Promise<void> {
  const prepared = prepareClaimWrite(organizationId, org, 'claim', options, input.evidence)
  const response = await client.post<ApiResponse<unknown>>(
    OWNER_CLAIM_ENDPOINTS.claim(prepared.id), prepared.body, { headers: prepared.headers }
  )
  readPayload(response, 'POST admin claim organization owner')
}

/** GI-25 变更（claimed 域内变更；证据 + 审计原因必填）。 */
export async function changeOrganizationOwner(
  organizationId: EntityId,
  org: Parameters<typeof assertOwnerClaimActionAllowed>[0],
  input: { evidence: ClaimEvidenceInput; reason: string },
  options: MutateOptions
): Promise<void> {
  const prepared = prepareClaimWrite(organizationId, org, 'change', options, input.evidence, input.reason)
  const response = await client.post<ApiResponse<unknown>>(
    OWNER_CLAIM_ENDPOINTS.ownerChange(prepared.id), prepared.body, { headers: prepared.headers }
  )
  readPayload(response, 'POST admin change organization owner')
}

/** GI-26 转移（claimed → 新 Owner；证据 + 审计原因必填；防抢占同闸）。 */
export async function transferOrganizationOwner(
  organizationId: EntityId,
  org: Parameters<typeof assertOwnerClaimActionAllowed>[0],
  input: { evidence: ClaimEvidenceInput; reason: string },
  options: MutateOptions
): Promise<void> {
  const prepared = prepareClaimWrite(organizationId, org, 'transfer', options, input.evidence, input.reason)
  const response = await client.post<ApiResponse<unknown>>(
    OWNER_CLAIM_ENDPOINTS.ownerTransfer(prepared.id), prepared.body, { headers: prepared.headers }
  )
  readPayload(response, 'POST admin transfer organization owner')
}
