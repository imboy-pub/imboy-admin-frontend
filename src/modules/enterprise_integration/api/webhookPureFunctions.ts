import { md5 } from 'js-md5'
import type { EntityId } from '@/types/common'
import { isSensitiveKey } from './contracts'
import { classifyIntegrationFailure } from './pureFunctions'
import { assertNoPayloadFields, assertNoSecretFields, collectStringValues } from './guards'
import {
  DELIVERY_STATUSES,
  WEBHOOK_EVENTS,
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

/**
 * GI-17 列表（INT03 对照修正：backend 返回**裸数组**扁平行，无 {items,total}；
 * 软删行（deleted_at 非 null）不渲染；total 不可得 → 合成 items.length，
 * 后端为 offset 分页无计数——翻页呈现以此为准（诚实降级，登记于 INT03 收据）。
 * 亦兼容 {items,total} 记录形（前向兼容 INT01 冻结后可能的封装）。
 */
export function toWebhookPage(raw: unknown) {
  if (Array.isArray(raw)) {
    const items = raw
      .filter((row) => !(row !== null && typeof row === 'object' && (row as Payload).deleted_at !== null && (row as Payload).deleted_at !== undefined))
      .map(toWebhookView)
    return { items, total: items.length }
  }
  const page = requireRecord(raw)
  const items = expectArray(page.items).map(toWebhookView)
  return { items, total: expectInteger(page.total) }
}

/**
 * events 归一（INT03 对照修正）：冻结行携带文本串——JSON 串（创建/轮换腿，
 * jsone:encode）或 PG 数组字面量（列表/详情腿，::text）；数组直通。
 */
export function toWebhookEvents(raw: unknown): readonly WebhookEvent[] {
  if (Array.isArray(raw)) return raw.map((event) => expectMember(event, WEBHOOK_EVENTS))
  const text = expectString(raw)
  if (text.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return fail()
    }
    if (!Array.isArray(parsed)) return fail()
    return parsed.map((event) => expectMember(event, WEBHOOK_EVENTS))
  }
  return text
    .replace(/^\{/, '')
    .replace(/\}$/, '')
    .split(',')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0)
    .map((event) => expectMember(event, WEBHOOK_EVENTS))
}

/** status 归一（INT03 对照修正）：冻结行=整数 1|0；字符串形式前向兼容。 */
export function toWebhookStatus(raw: unknown): WebhookStatus {
  if (raw === 1 || raw === 'enabled') return 'enabled'
  if (raw === 0 || raw === 'disabled') return 'disabled'
  return fail()
}

/**
 * 冻结行投影（INT03 对照修正：backend 扁平行——`integration_system_id` +
 * `system_display_name`，无 `system` 包裹、无 `source_kind`；必选核心键 8，
 * 可选行键（列表/详情）按在即取；软删行在 toWebhookPage 过滤）。
 */
export function toWebhookView(raw: unknown): WebhookView {
  if (Array.isArray(raw)) return fail()
  const row = requireRecord(raw)
  for (const key of ['id', 'organization_id', 'integration_system_id', 'url', 'events', 'status', 'endpoint_generation', 'configuration_version'] as const) {
    if (!(key in row)) fail()
  }
  return {
    id: requireWebhookId(row.id),
    systemId: requireWebhookId(row.integration_system_id),
    systemDisplayName: row.system_display_name === undefined ? '' : expectString(row.system_display_name),
    organizationId: requireWebhookId(row.organization_id),
    url: requireEndpointUrl(expectString(row.url)),
    events: toWebhookEvents(row.events),
    status: toWebhookStatus(row.status),
    endpointGeneration: expectInteger(row.endpoint_generation, 0),
    lastRotatedAt: row.last_rotated_at === undefined || row.last_rotated_at === null ? null : expectString(row.last_rotated_at),
    createdAt: row.created_at === undefined ? '' : expectString(row.created_at),
    updatedAt: row.updated_at === undefined ? '' : expectString(row.updated_at),
    version: expectInteger(row.configuration_version, 1),
  }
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
