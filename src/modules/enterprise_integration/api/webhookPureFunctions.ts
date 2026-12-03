import { md5 } from 'js-md5'
import type { EntityId } from '@/types/common'
import { isSensitiveKey } from './contracts'
import { classifyIntegrationFailure } from './pureFunctions'
import { assertNoPayloadFields, assertNoSecretFields, collectStringValues } from './guards'
import {
  DELIVERY_STATUSES,
  WEBHOOK_CONFIG_SAFE_KEYS,
  WEBHOOK_EVENTS,
  WEBHOOK_STATUSES,
  type DeliveryStatus,
  type WebhookEvent,
  type WebhookSourceKind,
  type WebhookStatus,
} from './webhookContracts'

export type WebhookView = {
  id: EntityId
  systemId: EntityId
  systemDisplayName: string
  organizationId: EntityId
  url: string
  events: readonly WebhookEvent[]
  status: WebhookStatus
  endpointGeneration: number
  lastRotatedAt: string | null
  createdAt: string
  updatedAt: string
  version: number
}

export type WebhookDelivery = {
  id: EntityId
  eventType: string
  status: DeliveryStatus
  attemptCount: number
  nextRetryAt: string | null
  host: string
  endpointGeneration: number
  createdAt: string
  sourceKind: WebhookSourceKind
  sourceId: EntityId
  sourceDisplay: string
  replayOf: EntityId | null
}

const WEBHOOK_SECRET_PREFIX = 'whsec_'
const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9_-]{43}$/
type Payload = Record<string, unknown>

function fail(): never {
  throw new Error('Webhook 响应不符合合同')
}

export function requireRecord(value: unknown): Payload {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail()
  return value as Payload
}

function expectString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) fail()
  return value
}

export function requireWebhookId(value: unknown): EntityId {
  // client 将大整数转为字符串。只接受仍可无损转换的小整数。
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) return value
  return fail()
}

function expectInteger(value: unknown, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) fail()
  return value
}

function expectMember<T extends string>(value: unknown, allowed: readonly T[]): T {
  const match = allowed.find((entry) => entry === value)
  if (match === undefined) fail()
  return match
}

function expectArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) fail()
  return value
}

function nullable<T>(value: unknown, parse: (_input: unknown) => T): T | null {
  return value === null ? null : parse(value)
}

function exactKeys(value: Payload, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || !keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))) fail()
}

function assertNoSensitiveKeys(raw: unknown, depth = 0): void {
  if (raw === null || typeof raw !== 'object') return
  if (depth > 12) fail()
  for (const [key, value] of Object.entries(raw)) {
    if (isSensitiveKey(key) || /signature|verify_token_enc/i.test(key)) fail()
    assertNoSensitiveKeys(value, depth + 1)
  }
}

export function guardWebhookRead(payload: unknown, fingerprints: ReadonlySet<string>): void {
  assertNoSecretFields(payload, 'Webhook')
  assertNoPayloadFields(payload, 'Webhook')
  assertNoSensitiveKeys(payload)
  for (const value of collectStringValues(payload)) {
    if (value.includes(WEBHOOK_SECRET_PREFIX) || fingerprints.has(md5(value))) fail()
  }
}

export function toWebhookView(raw: unknown): WebhookView {
  const webhook = requireRecord(raw)
  exactKeys(webhook, WEBHOOK_CONFIG_SAFE_KEYS)
  if (webhook.source_kind !== 'integration_system') fail()
  const system = requireRecord(webhook.system)
  exactKeys(system, ['id', 'name', 'display_name'])
  return {
    id: requireWebhookId(webhook.id),
    systemId: requireWebhookId(system.id),
    systemDisplayName: expectString(system.display_name),
    organizationId: requireWebhookId(webhook.organization_id),
    url: requireEndpointUrl(expectString(webhook.url)),
    events: expectArray(webhook.events).map((event) => expectMember(event, WEBHOOK_EVENTS)),
    status: expectMember(webhook.status, WEBHOOK_STATUSES),
    endpointGeneration: expectInteger(webhook.endpoint_generation, 1),
    lastRotatedAt: nullable(webhook.last_rotated_at, expectString),
    createdAt: expectString(webhook.created_at),
    updatedAt: expectString(webhook.updated_at),
    version: expectInteger(webhook.configuration_version, 1),
  }
}

export function toWebhookPage(raw: unknown) {
  const page = requireRecord(raw)
  return { items: expectArray(page.items).map(toWebhookView), total: expectInteger(page.total) }
}

function toDelivery(raw: unknown): WebhookDelivery {
  const row = requireRecord(raw)
  const source = requireRecord(row.source)
  return {
    id: requireWebhookId(row.delivery_id),
    eventType: expectString(row.event_type),
    status: expectMember(row.status, DELIVERY_STATUSES),
    attemptCount: expectInteger(row.attempt_count),
    nextRetryAt: nullable(row.next_retry_at, expectString),
    host: expectString(row.webhook_host),
    endpointGeneration: expectInteger(row.endpoint_generation, 1),
    createdAt: expectString(row.created_at),
    sourceKind: expectMember(source.kind, ['application', 'integration_system']),
    sourceId: requireWebhookId(source.id),
    sourceDisplay: expectString(source.display),
    replayOf: nullable(row.replay_of, requireWebhookId),
  }
}

export function toWebhookDeliveryPage(raw: unknown) {
  const page = requireRecord(raw)
  const nextCursor = nullable(page.next_cursor, expectString)
  if (page.has_more !== (nextCursor !== null)) fail()
  return { items: expectArray(page.items).map(toDelivery), nextCursor }
}

export function toWebhookSecretOnce(raw: unknown, mode: 'issue' | 'rotate', fingerprints: ReadonlySet<string>) {
  const response = requireRecord(raw)
  exactKeys(response, ['webhook', 'secret_once'])
  const once = requireRecord(response.secret_once)
  exactKeys(once, ['webhook_id', 'mode', 'secret', 'generated_at'])
  guardWebhookRead(response.webhook, fingerprints)
  const webhook = toWebhookView(response.webhook)
  const id = requireWebhookId(once.webhook_id)
  const secret = expectString(once.secret)
  if (id !== webhook.id || once.mode !== mode || !WEBHOOK_SECRET_PATTERN.test(secret)) fail()
  if (!Number.isFinite(Date.parse(expectString(once.generated_at))) || fingerprints.has(md5(secret))) fail()
  return { webhook, secret, mode }
}

export function webhookVersion(input: number): number {
  return expectInteger(input, 1)
}

function requireEndpointUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('请输入有效的 HTTPS 地址')
  }
  const signedUrl = [...url.searchParams.keys()].some((key) => isSensitiveKey(key) || /signature/i.test(key))
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || signedUrl) {
    throw new Error('请输入不含凭据的 HTTPS 地址')
  }
  return value.trim()
}

export function webhookCreateBody(input: {
  organizationId: EntityId
  url: string
  events: readonly WebhookEvent[]
}) {
  const events = [...new Set(input.events)].map((event) => expectMember(event, WEBHOOK_EVENTS))
  if (events.length === 0) throw new Error('请选择至少一个订阅事件')
  return { organization_id: requireWebhookId(input.organizationId), url: requireEndpointUrl(input.url), events }
}

export function isReplayableDelivery(status: DeliveryStatus): boolean {
  return status === 'success' || status === 'dead'
}

/** 缺失 HTTP 响应及 5xx 均无法证明请求未入库，重发应沿用同一个幂等键。 */
export function isAmbiguousWebhookFailure(error: unknown): boolean {
  const kind = classifyIntegrationFailure(error)
  return kind === 'network' || kind === 'serverError' ||
    (typeof error === 'object' && error !== null && 'code' in error && error.code === -1)
}
