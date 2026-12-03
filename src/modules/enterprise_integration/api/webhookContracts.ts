import type { EntityId } from '@/types/common'
import { ENTERPRISE_INTEGRATION_BASE } from './contracts'

// BE11 v0.9（INT01 待冻结）。完成真实链验证后再启用。
export const WEBHOOK_BACKEND_WIRED = false

export const WEBHOOK_EVENTS = [
  'message.enterprise.accepted',
  'message.enterprise.failed',
  'message.enterprise.delivered',
  'message.enterprise.read',
  'group.member.changed',
  'user.mapping.changed',
  'cs.session.changed',
  'file.confirmed',
] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export const WEBHOOK_STATUSES = ['enabled', 'disabled'] as const
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number]
export const DELIVERY_STATUSES = ['success', 'retry', 'dead', 'pending'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]
export type WebhookSourceKind = 'application' | 'integration_system'

export const WEBHOOK_CONFIG_SAFE_KEYS = [
  'id',
  'system',
  'organization_id',
  'source_kind',
  'url',
  'events',
  'status',
  'endpoint_generation',
  'last_rotated_at',
  'created_at',
  'updated_at',
  'configuration_version',
] as const

export const WEBHOOK_REPLAY_ROLE: EntityId = '1'

function webhooksPath(systemId: EntityId): string {
  return `${ENTERPRISE_INTEGRATION_BASE}/systems/${encodeURIComponent(systemId)}/webhooks`
}

function webhookItemPath(systemId: EntityId, webhookId: EntityId): string {
  return `${webhooksPath(systemId)}/${encodeURIComponent(webhookId)}`
}

export const WEBHOOK_ENDPOINTS = {
  create: webhooksPath, // GI-16
  list: webhooksPath, // GI-17
  detail: webhookItemPath, // GI-18
  rotate: (systemId: EntityId, webhookId: EntityId) => `${webhookItemPath(systemId, webhookId)}/rotate`, // GI-19
  status: (systemId: EntityId, webhookId: EntityId) => `${webhookItemPath(systemId, webhookId)}/status`, // GI-20
  remove: webhookItemPath, // GI-21
  deliveries: () => `${ENTERPRISE_INTEGRATION_BASE}/webhook-deliveries`, // GI-22
  replay: (deliveryId: EntityId) => `${ENTERPRISE_INTEGRATION_BASE}/webhook-deliveries/${encodeURIComponent(deliveryId)}/replay`, // GI-23
} as const
