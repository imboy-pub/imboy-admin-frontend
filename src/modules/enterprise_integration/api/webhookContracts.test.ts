import { describe, expect, it, spyOn } from 'bun:test'
import client from '@/services/api/client'
import { auditActionLabel, WRITE_PERMISSION } from './contracts'
import { WEBHOOK_BACKEND_WIRED, WEBHOOK_CONFIG_SAFE_KEYS, WEBHOOK_ENDPOINTS } from './webhookContracts'
import {
  createWebhook,
  deleteWebhook,
  getWebhookDetail,
  listWebhookDeliveries,
  listWebhooks,
  replayWebhookDelivery,
  rotateWebhookKey,
  setWebhookStatus,
} from './webhookPublic'

const SYSTEM = '1942412345678901234'
const WEBHOOK = '1942412345678901235'

describe('BE11 v0.9 Admin Webhook 合同', () => {
  it('GI-16..23 全部在现有 Admin 客户端的治理域下（INT03 对照：GI-20=POST 条目本体）', () => {
    const systems = `/enterprise/integration/systems/${SYSTEM}/webhooks`
    const item = `${systems}/${WEBHOOK}`
    const deliveries = '/enterprise/integration/webhook-deliveries'

    expect(WEBHOOK_ENDPOINTS.create(SYSTEM)).toBe(systems)
    expect(WEBHOOK_ENDPOINTS.list(SYSTEM)).toBe(systems)
    expect(WEBHOOK_ENDPOINTS.detail(SYSTEM, WEBHOOK)).toBe(item)
    expect(WEBHOOK_ENDPOINTS.rotate(SYSTEM, WEBHOOK)).toBe(`${item}/rotate`)
    // INT03 漂移修正：GI-20 启停=POST 条目本体 {status, expected_version}
    // （backend adm_enterprise_integration_handler webhook_config_item_action POST）
    expect(WEBHOOK_ENDPOINTS.status(SYSTEM, WEBHOOK)).toBe(item)
    expect(WEBHOOK_ENDPOINTS.remove(SYSTEM, WEBHOOK)).toBe(item)
    expect(WEBHOOK_ENDPOINTS.deliveries()).toBe(deliveries)
    expect(WEBHOOK_ENDPOINTS.replay(WEBHOOK)).toBe(`${deliveries}/${WEBHOOK}/replay`)
  })

  it('订阅详情投影键与冻结实现行逐字一致（INT03 对照修正：扁平行 + JOIN 系统列）', () => {
    expect([...WEBHOOK_CONFIG_SAFE_KEYS].sort()).toEqual([
      'configuration_version',
      'created_at',
      'deleted_at',
      'endpoint_generation',
      'events',
      'id',
      'integration_system_id',
      'last_rotated_at',
      'organization_id',
      'status',
      'system_display_name',
      'system_name',
      'system_status',
      'updated_at',
      'url',
    ])
  })

  it('五类 Webhook 审计动作进入已有集成审计名称表', () => {
    expect(auditActionLabel('integration_webhook_config_created')).toBe('创建 Webhook 订阅')
    expect(auditActionLabel('integration_webhook_key_rotated')).toBe('轮换 Webhook 签名密钥')
    expect(auditActionLabel('integration_webhook_status_changed')).toBe('变更 Webhook 订阅状态')
    expect(auditActionLabel('integration_webhook_config_deleted')).toBe('删除 Webhook 订阅')
    expect(auditActionLabel('integration_webhook_replay_issued')).toBe('重放 Webhook 投递')
  })

  it('后端未接线时全部 Webhook 请求显式拒绝，读写均无网络副作用', async () => {
    expect(WEBHOOK_BACKEND_WIRED).toBe(false)
    const get = spyOn(client, 'get')
    const post = spyOn(client, 'post')
    const remove = spyOn(client, 'delete')
    const writer = { permissions: [WRITE_PERMISSION], idempotencyKey: 'ad04-fixture-request' }
    try {
      const results = await Promise.allSettled([
        listWebhooks(SYSTEM, { page: 1, size: 10 }),
        getWebhookDetail(SYSTEM, WEBHOOK),
        listWebhookDeliveries({ cursor: null, size: 10 }),
        createWebhook(SYSTEM, {
          organizationId: SYSTEM,
          url: 'https://example.invalid/webhook',
          events: ['file.confirmed'],
        }, writer),
        rotateWebhookKey(SYSTEM, WEBHOOK, writer),
        setWebhookStatus(SYSTEM, WEBHOOK, 'disabled', 1, writer),
        deleteWebhook(SYSTEM, WEBHOOK, 1, writer),
        replayWebhookDelivery(WEBHOOK, writer),
      ])
      for (const result of results) {
        expect(result.status).toBe('rejected')
        if (result.status === 'rejected') expect(result.reason.message).toBe('Webhook 聚合面未接线')
      }
      expect(get).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
    } finally {
      get.mockRestore()
      post.mockRestore()
      remove.mockRestore()
    }
  })
})
