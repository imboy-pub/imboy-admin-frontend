import { md5 } from 'js-md5'
import client from '@/services/api/client'
import { getMyRbacProfilePayload } from '@/services/api/rbac'
import { requireApiPayload } from '@/services/api/responseAdapter'
import type { ApiResponse } from '@/types/api'
import type { EntityId } from '@/types/common'
import { WRITE_PERMISSION, clampPage, clampPageSize } from './contracts'
import { assertWriteAllowed } from './pureFunctions'
import type { MutateOptions } from './public'
import { armOnce } from './secretOnetime'
import {
  WEBHOOK_BACKEND_WIRED,
  WEBHOOK_ENDPOINTS,
  WEBHOOK_REPLAY_ROLE,
  type DeliveryStatus,
  type WebhookSourceKind,
  type WebhookStatus,
} from './webhookContracts'
import {
  guardWebhookRead,
  requireRecord,
  requireWebhookId,
  toWebhookDeliveryPage,
  toWebhookPage,
  toWebhookSecretOnce,
  toWebhookView,
  webhookCreateBody,
  webhookVersion,
  type WebhookView,
} from './webhookPureFunctions'

const issuedSecretFingerprints = new Set<string>()

function requireWired(): void {
  if (!WEBHOOK_BACKEND_WIRED) throw new Error('Webhook 聚合面未接线')
}

function prepareWrite(options: MutateOptions, action: string): void {
  assertWriteAllowed(options.permissions, action)
  requireWired()
}

type IdempotentWebhookOptions = MutateOptions & { idempotencyKey: string }

function idempotencyHeaders(options: IdempotentWebhookOptions) {
  const id = options.idempotencyKey.trim()
  if (id.length === 0) throw new Error('缺少 Webhook 幂等键')
  return { headers: { 'Idempotency-Key': id } }
}

function readPayload(response: ApiResponse<unknown>, context: string): unknown {
  const payload = requireApiPayload(response, context)
  guardWebhookRead(payload, issuedSecretFingerprints)
  return payload
}

function armSigningSecret(
  response: ApiResponse<unknown>,
  mode: 'issue' | 'rotate',
  systemId: EntityId,
  expected: { webhookId?: EntityId; organizationId?: EntityId },
) {
  const payload = requireApiPayload(response, 'Webhook 一次性签名密钥')
  const { webhook, secret } = toWebhookSecretOnce(payload, mode, issuedSecretFingerprints)
  assertWebhookScope(webhook, systemId, expected.webhookId)
  if (expected.organizationId !== undefined && webhook.organizationId !== expected.organizationId) {
    throw new Error('Webhook 响应所属企业不匹配')
  }
  const credentialId = `webhook:${webhook.id}`
  issuedSecretFingerprints.add(md5(secret))
  const windowId = armOnce({ credentialId, credentialPrefix: 'whsec_', secret, mode })
  return { credentialId, windowId }
}

function assertWebhookScope(webhook: WebhookView, systemId: EntityId, webhookId?: EntityId): void {
  if (webhook.systemId !== systemId || (webhookId !== undefined && webhook.id !== webhookId)) {
    throw new Error('Webhook 响应所属系统不匹配')
  }
}

export async function createWebhook(
  systemId: EntityId,
  input: Parameters<typeof webhookCreateBody>[0],
  options: IdempotentWebhookOptions,
) {
  prepareWrite(options, 'create_integration_webhook')
  const system = requireWebhookId(systemId)
  const response = await client.post<ApiResponse<unknown>>(
    WEBHOOK_ENDPOINTS.create(system), webhookCreateBody(input), idempotencyHeaders(options),
  )
  return armSigningSecret(response.data, 'issue', system, { organizationId: input.organizationId })
}

export async function listWebhooks(
  systemId: EntityId,
  input: { page: number; size: number; status?: WebhookStatus },
) {
  requireWired()
  const system = requireWebhookId(systemId)
  const response = await client.get<ApiResponse<unknown>>(WEBHOOK_ENDPOINTS.list(system), {
    params: { page: clampPage(input.page), size: clampPageSize(input.size), status: input.status },
  })
  const page = toWebhookPage(readPayload(response.data, 'Webhook 订阅列表'))
  page.items.forEach((item) => assertWebhookScope(item, system))
  return page
}

export async function getWebhookDetail(systemId: EntityId, webhookId: EntityId) {
  requireWired()
  const system = requireWebhookId(systemId)
  const id = requireWebhookId(webhookId)
  const response = await client.get<ApiResponse<unknown>>(WEBHOOK_ENDPOINTS.detail(system, id))
  const webhook = toWebhookView(readPayload(response.data, 'Webhook 订阅详情'))
  assertWebhookScope(webhook, system, id)
  return webhook
}

export async function rotateWebhookKey(systemId: EntityId, webhookId: EntityId, options: IdempotentWebhookOptions) {
  prepareWrite(options, 'rotate_integration_webhook_key')
  const system = requireWebhookId(systemId)
  const id = requireWebhookId(webhookId)
  const response = await client.post<ApiResponse<unknown>>(
    WEBHOOK_ENDPOINTS.rotate(system, id), undefined, idempotencyHeaders(options),
  )
  return armSigningSecret(response.data, 'rotate', system, { webhookId: id })
}

export async function setWebhookStatus(
  systemId: EntityId,
  webhookId: EntityId,
  status: WebhookStatus,
  expectedVersion: number,
  options: MutateOptions,
) {
  prepareWrite(options, 'change_integration_webhook_status')
  const response = await client.post<ApiResponse<unknown>>(
    WEBHOOK_ENDPOINTS.status(requireWebhookId(systemId), requireWebhookId(webhookId)),
    { status, expected_version: webhookVersion(expectedVersion) },
  )
  const reply = requireRecord(readPayload(response.data, 'Webhook 启停'))
  if (reply.ok !== true || typeof reply.configuration_version !== 'number') {
    throw new Error('Webhook 启停未确认')
  }
  webhookVersion(reply.configuration_version)
}

export async function deleteWebhook(
  systemId: EntityId, webhookId: EntityId, expectedVersion: number, options: MutateOptions,
) {
  prepareWrite(options, 'delete_integration_webhook')
  // INT03 对照修正：GI-21 软删 CAS 的 expected_version 走 **query 参数**
  // （backend webhook_config_item_action DELETE 从 parse_qs 取，缺失即 400）
  const response = await client.delete<ApiResponse<unknown>>(
    WEBHOOK_ENDPOINTS.remove(requireWebhookId(systemId), requireWebhookId(webhookId)),
    { params: { expected_version: webhookVersion(expectedVersion) } },
  )
  if (requireRecord(readPayload(response.data, 'Webhook 删除')).ok !== true) {
    throw new Error('Webhook 删除未确认')
  }
}

export async function listWebhookDeliveries(input: {
  sourceKind?: WebhookSourceKind
  sourceId?: EntityId
  organizationId?: EntityId
  status?: DeliveryStatus
  eventType?: string
  cursor: string | null
  size: number
}) {
  requireWired()
  const sourceId = input.sourceId === undefined ? undefined : requireWebhookId(input.sourceId)
  const response = await client.get<ApiResponse<unknown>>(WEBHOOK_ENDPOINTS.deliveries(), {
    params: {
      source_kind: input.sourceKind,
      source_id: sourceId,
      organization_id: input.organizationId === undefined ? undefined : requireWebhookId(input.organizationId),
      status: input.status,
      event_type: input.eventType,
      cursor: input.cursor ?? undefined,
      page_size: Math.min(50, clampPageSize(input.size)),
    },
  })
  const page = toWebhookDeliveryPage(readPayload(response.data, 'Webhook 投递列表'))
  if (page.nextCursor !== null && page.nextCursor === input.cursor) {
    throw new Error('Webhook 投递游标未推进')
  }
  if (page.items.some((item) =>
    (input.sourceKind !== undefined && item.sourceKind !== input.sourceKind) ||
    (sourceId !== undefined && item.sourceId !== sourceId)
  )) {
    throw new Error('Webhook 投递来源不匹配')
  }
  return page
}

export async function replayWebhookDelivery(deliveryId: EntityId, options: IdempotentWebhookOptions) {
  prepareWrite(options, 'replay_integration_webhook_delivery')
  const headers = idempotencyHeaders(options)
  const profile = await getMyRbacProfilePayload()
  if (!(profile.role_ids ?? [profile.role_id]).includes(WEBHOOK_REPLAY_ROLE) || !profile.permissions.includes(WRITE_PERMISSION)) {
    throw new Error('Webhook 投递重放权限，拒绝执行')
  }
  const response = await client.post<ApiResponse<unknown>>(
    WEBHOOK_ENDPOINTS.replay(requireWebhookId(deliveryId)), undefined, headers,
  )
  const reply = requireRecord(readPayload(response.data, 'Webhook 投递重放'))
  if (reply.replayed !== true) throw new Error('Webhook 投递重放未确认')
}
