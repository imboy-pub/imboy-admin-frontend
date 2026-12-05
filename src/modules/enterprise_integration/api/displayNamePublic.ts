/**
 * System 发送者展示名受控配置 HTTP 服务层（GI-15；BE08 已接线）。
 *
 * 纪律（镜像 claimPublic.ts / public.ts）：
 *  1. `SYSTEM_DISPLAY_BACKEND_WIRED` 为回滚开关（当前 true）：置 false 时
 *     **显式拒绝**一切请求（读写均无网络副作用），面板诚实失败，不伪造数据；
 *  2. **写面 fail-closed 双闸**：缺 `enterprise_business:write` 即在发请求前
 *     抛错；请求体过 `assertNoSenderIdentityFields`（R1-b-A 五别名熔断）后
 *     才发出，且只含 `display_name` + `expected_version` 两个合同字段；
 *  3. 读/写响应过 secret/payload 熔断守卫（本域无 secret 签发，无需指纹
 *     回显比对，但禁键守卫照走——合同 §D-3/D-4 对齐）；
 *  4. 幂等键与集成写面同口径（Idempotency-Key 头，复用 newIdempotencyKey）。
 */
import client from '@/services/api/client'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { ApiResponse } from '@/types/api'
import type { EntityId } from '@/types/common'
import { assertNoPayloadFields, assertNoSecretFields } from './guards'
import { DISPLAY_NAME_ENDPOINTS, SYSTEM_DISPLAY_BACKEND_WIRED } from './displayNameContracts'
import {
  assertDisplayNameChangeAllowed,
  assertNoSenderIdentityFields,
  displayNameRequestBody,
  toDisplayNameMutationResult,
  type DisplayNameMutationResult,
} from './displayNamePureFunctions'
import { assertWriteAllowed, validateSystemDisplayName, type SystemDetail } from './pureFunctions'
import { newIdempotencyKey, type MutateOptions } from './public'

export { newIdempotencyKey }

function requireWired(): void {
  if (!SYSTEM_DISPLAY_BACKEND_WIRED) throw new Error('系统显示名治理面未接线')
}

/** 读/写响应熔断：secret/payload 禁键（本域无 secret 签发，无指纹回显比对需求）。 */
function readPayload(response: { data: ApiResponse<unknown> }, context: string): unknown {
  const payload = requireApiPayload(response.data, context)
  assertNoSecretFields(payload, context)
  assertNoPayloadFields(payload, context)
  return payload
}

function requireSystemId(systemId: EntityId): EntityId {
  const id = typeof systemId === 'string' ? systemId.trim() : ''
  if (id.length === 0) throw new Error('缺少必填 ID：system_id')
  return id
}

export type UpdateDisplayNameInput = {
  /** 新展示名（1..256；validateSystemDisplayName 先行校验） */
  displayName: string
  /** CAS 乐观锁版本（必填；缺/错 → 后端 409 `version_conflict`） */
  expectedVersion: number
}

/**
 * GI-15 修改系统展示名（BE08 §D v0.9 provisional；CAS 必填）。
 *
 * 写面闸序（顺序即防线）：RBAC → 接线 → 展示名校验 → CAS 动作门
 * （unknown/archived/无变化 fail-closed）→ 唯一形状构造 → 五别名熔断。
 * 成功响应仅 `{ ok: true, configuration_version }`（新 CAS 版本，供刷新）。
 */
export async function updateSystemDisplayName(
  systemId: EntityId,
  system: Pick<SystemDetail, 'status' | 'displayName'>,
  input: UpdateDisplayNameInput,
  options: MutateOptions
): Promise<DisplayNameMutationResult> {
  assertWriteAllowed(options.permissions, 'change_integration_system_display_name')
  requireWired()
  const validationError = validateSystemDisplayName(input.displayName)
  if (validationError !== null) throw new Error(validationError)
  assertDisplayNameChangeAllowed(system, input.displayName)
  const body = displayNameRequestBody(input)
  assertNoSenderIdentityFields(body, 'POST admin integration system display-name')
  const id = requireSystemId(systemId)
  const key = typeof options.idempotencyKey === 'string' ? options.idempotencyKey.trim() : ''
  const response = await client.post<ApiResponse<unknown>>(
    DISPLAY_NAME_ENDPOINTS.updateDisplayName(id),
    body,
    { headers: key.length > 0 ? { 'Idempotency-Key': key } : {} }
  )
  const payload = readPayload(response, 'POST admin integration system display-name')
  return toDisplayNameMutationResult(payload, 'POST admin integration system display-name')
}
