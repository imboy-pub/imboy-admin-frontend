import { describe, expect, it } from 'bun:test'
import { md5 } from 'js-md5'
import {
  guardWebhookRead,
  isReplayableDelivery,
  requireWebhookId,
  toWebhookDeliveryPage,
  toWebhookSecretOnce,
  toWebhookView,
  webhookCreateBody,
  webhookVersion,
} from './webhookPureFunctions'

const WEBHOOK = '1942412345678901234'
const SYSTEM = '1942412345678901235'
const ORGANIZATION = '9223372036854775807'
const NO_FINGERPRINTS = new Set<string>()
const SECRET = 'whsec_' + 'A'.repeat(43)
const TS = '2026-12-03T17:10:00+08:00'

// INT03 对照：冻结实现行形（backend find_by_id_tx 扁平行，events=PG 数组字面量文本，
// status=整数 1|0，软删列在行；无 system 包裹/source_kind）
const webhook = {
  id: WEBHOOK,
  organization_id: ORGANIZATION,
  integration_system_id: SYSTEM,
  url: 'https://example.invalid/webhook?region=cn',
  events: '{"file.confirmed"}',
  status: 1,
  endpoint_generation: 1,
  last_rotated_at: null,
  deleted_at: null,
  created_at: TS,
  updated_at: TS,
  configuration_version: 2,
  system_display_name: '来源系统',
}

const delivery = {
  delivery_id: WEBHOOK,
  event_type: 'file.confirmed',
  status: 'dead',
  attempt_count: 3,
  next_retry_at: null,
  webhook_host: 'example.invalid',
  endpoint_generation: 1,
  created_at: TS,
  source: { kind: 'integration_system', id: SYSTEM, display: '来源系统' },
  replay_of: null,
}

describe('Webhook 配置与投递投影', () => {
  it('验证来源域及配置版本，并完整保留 64 位 ID（INT03 冻结行形）', () => {
    const view = toWebhookView(webhook)
    expect(view.id).toBe(WEBHOOK)
    expect(view.organizationId).toBe(ORGANIZATION)
    expect(view.systemId).toBe(SYSTEM)
    expect(view.version).toBe(2)
    expect(view.status).toBe('enabled')
    expect([...view.events]).toEqual(['file.confirmed'])
    expect(view.systemDisplayName).toBe('来源系统')
    expect(() => toWebhookView({ ...webhook, integration_system_id: null })).toThrow()
    expect(() => toWebhookView({ ...webhook, configuration_version: null })).toThrow()
    expect(() => toWebhookView({ ...webhook, status: 2 })).toThrow()
    expect(() => toWebhookView({ ...webhook, events: '{"not.in.whitelist"}' })).toThrow()
    expect(() => requireWebhookId(Number.MAX_SAFE_INTEGER + 1)).toThrow()
    expect(() => webhookVersion(0)).toThrow()
  })

  it('投递页仅消费签发游标，并拒绝缺失下一页游标的中间页', () => {
    const projection = toWebhookDeliveryPage({
      items: [delivery], has_more: true, next_cursor: 'signed-cursor',
    })
    expect(projection.items[0]?.id).toBe(WEBHOOK)
    expect(projection.items[0]?.sourceId).toBe(SYSTEM)
    expect(projection.nextCursor).toBe('signed-cursor')
    expect(() => toWebhookDeliveryPage({ items: [delivery], has_more: true, next_cursor: null })).toThrow()
    expect(() => toWebhookDeliveryPage({ items: [delivery], has_more: false, next_cursor: 'unexpected' })).toThrow()
    expect(isReplayableDelivery('success')).toBe(true)
    expect(isReplayableDelivery('dead')).toBe(true)
    expect(isReplayableDelivery('pending')).toBe(false)
    expect(isReplayableDelivery('retry')).toBe(false)
  })

  it('读面熔断敏感字段、正文、回显明文或签名地址', () => {
    expect(() => guardWebhookRead({ items: [delivery] }, NO_FINGERPRINTS)).not.toThrow()
    const failures = [
      { items: [{ ...delivery, payload: { example: true } }] },
      { items: [{ ...delivery, signing_secret_enc: 'ciphertext' }] },
      { items: [{ ...delivery, verify_token_enc: 'ciphertext' }] },
      { items: [{ ...delivery, shortcut: { label: SECRET } }] },
      { items: [{ ...delivery, secret_once: {} }] },
    ]
    for (const input of failures) expect(() => guardWebhookRead(input, NO_FINGERPRINTS)).toThrow()
    expect(() => toWebhookView({ ...webhook, url: 'https://example.invalid/cb?X-Amz-Signature=sample' })).toThrow()
  })
})

describe('Webhook 签名密钥与请求输入', () => {
  const issued = {
    webhook,
    secret_once: { webhook_id: WEBHOOK, mode: 'issue', secret: SECRET, generated_at: TS },
  }

  it('只允许写响应的准确一次性外壳，拒绝错误域、错误对象和重复签发明文', () => {
    expect(toWebhookSecretOnce(issued, 'issue', NO_FINGERPRINTS).secret).toBe(SECRET)
    expect(() => toWebhookSecretOnce(issued, 'rotate', NO_FINGERPRINTS)).toThrow()
    expect(() => toWebhookSecretOnce(issued, 'issue', new Set([md5(SECRET)]))).toThrow()
    expect(() => toWebhookSecretOnce({ ...issued, more: SECRET }, 'issue', NO_FINGERPRINTS)).toThrow()
    for (const change of [{ webhook_id: SYSTEM }, { secret: 'not-a-signing-secret' }, { generated_at: 'unknown' }]) {
      expect(() => toWebhookSecretOnce({ ...issued, secret_once: { ...issued.secret_once, ...change } }, 'issue', NO_FINGERPRINTS)).toThrow()
    }
  })

  it('创建请求只发送组织、HTTPS 地址和显式订阅事件', () => {
    const input = { organizationId: ORGANIZATION, url: webhook.url, events: ['file.confirmed'] } as const
    expect(webhookCreateBody(input)).toEqual({
      organization_id: ORGANIZATION, url: webhook.url, events: ['file.confirmed'],
    })
    expect(() => webhookCreateBody({ ...input, url: 'http://example.invalid' })).toThrow()
    expect(() => webhookCreateBody({ ...input, url: 'https://name:pass@example.invalid' })).toThrow()
    expect(() => webhookCreateBody({ ...input, events: [] })).toThrow()
  })
})
