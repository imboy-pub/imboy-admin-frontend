import type { EntityId } from '@/types/common'
import { ENTERPRISE_INTEGRATION_BASE } from './contracts'

// BE11 GI-16..21/23 = INT01 FROZEN（backend adm_enterprise_integration_handler
// 已实现并对照：GI-20 启停=POST 条目本体、GI-21 软删 CAS=expected_version 走
// query、GI-17 列表=裸数组行、行投影=扁平键+整数 status+events 文本串）。
// GI-22（投递列表）端点实现归 BE15-c1（int01-frozen §④）——AD08 真实栈联验
// 六腿绿后本域已翻 true（292040e）；置回 false 时诚实失败（回滚开关）。
export const WEBHOOK_BACKEND_WIRED = true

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

/**
 * 冻结行投影白名单（INT03 对照修正：backend list_by_system_tx/find_by_id_tx
 * 返回扁平行，键集逐字对照 repo SQL；`signing_secret_enc` 列存在但绝不出站，
 * 本白名单反向钉死其不在读面）。
 */
export const WEBHOOK_CONFIG_SAFE_KEYS = [
  'id',
  'organization_id',
  'integration_system_id',
  'url',
  'events',
  'status',
  'endpoint_generation',
  'configuration_version',
  'last_rotated_at',
  'deleted_at',
  'created_at',
  'updated_at',
  'system_display_name',
  'system_name',
  'system_status',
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
  // GI-20 启停（INT03 对照修正：backend=POST 条目本体 {status, expected_version}，
  // 无 /status 子路径——漂移修正，真源=adm_enterprise_integration_handler）
  status: webhookItemPath,
  remove: webhookItemPath, // GI-21 软删（expected_version 走 query 参数）
  deliveries: () => `${ENTERPRISE_INTEGRATION_BASE}/webhook-deliveries`, // GI-22（端点实现归 BE15-c1）
  replay: (deliveryId: EntityId) => `${ENTERPRISE_INTEGRATION_BASE}/webhook-deliveries/${encodeURIComponent(deliveryId)}/replay`, // GI-23
} as const
