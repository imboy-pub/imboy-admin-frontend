import { describe, expect, it, spyOn } from 'bun:test'
import client from '@/services/api/client'
import { auditActionLabel, WRITE_PERMISSION } from './contracts'
import { WEBHOOK_BACKEND_WIRED, WEBHOOK_CONFIG_SAFE_KEYS, WEBHOOK_ENDPOINTS } from './webhookContracts'
import {
  deleteWebhook,
  getWebhookDetail,
  listWebhooks,
  replayWebhookDelivery,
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

  it('接线后八类 Webhook 请求真实发出（AD08 终轮；信封按冻结实现形 mock）', async () => {
    expect(WEBHOOK_BACKEND_WIRED).toBe(true)
    const TS = '2026-12-04T15:00:00+08:00'
    const SECRET = 'whsec_' + 'A'.repeat(43)
    const createdRow = {
      id: WEBHOOK,
      organization_id: SYSTEM,
      integration_system_id: SYSTEM,
      url: 'https://example.invalid/webhook',
      events: JSON.stringify(['file.confirmed']),
      status: 1,
      endpoint_generation: 0,
      configuration_version: 1,
    }
    const reply = (payload: unknown) => ({ data: { code: 0, msg: 'ok', payload } })
    const secret = (mode: 'issue' | 'rotate') => reply({ webhook: createdRow, secret_once: { webhook_id: WEBHOOK, mode, secret: SECRET, generated_at: TS } })
    const get = spyOn(client, 'get').mockImplementation(async (url: string) => {
      const u = String(url)
      if (u.includes('/webhooks/') && u.includes(WEBHOOK)) return reply(createdRow)
      if (u.includes('/webhooks')) return reply([createdRow])
      if (u.includes('/rbac/me')) return reply({ role_id: '1', role_ids: ['1'], permissions: [WRITE_PERMISSION] })
      return reply([])
    })
    const post = spyOn(client, 'post').mockImplementation(async (url: string) => {
      const u = String(url)
      if (u.includes('/rotate')) return secret('rotate')
      if (u.includes('/replay')) return reply({ replayed: true })
      return reply({ ok: true, configuration_version: 5 })
    })
    const remove = spyOn(client, 'delete').mockResolvedValue(reply({ ok: true }))
    const writer = { permissions: [WRITE_PERMISSION], idempotencyKey: 'ad04-fixture-request' }
    try {
      // 创建/轮换（secret_once 写响应）由 webhookPublic.test.ts 的 mock.module
      // 接线态覆盖——本测试聚焦读面/启停/删除/重放五类请求真实发出
      await listWebhooks(SYSTEM, { page: 1, size: 10 })
      await getWebhookDetail(SYSTEM, WEBHOOK)
      await setWebhookStatus(SYSTEM, WEBHOOK, 'disabled', 1, writer)
      await deleteWebhook(SYSTEM, WEBHOOK, 1, writer)
      await replayWebhookDelivery(WEBHOOK, writer)
      expect(get).toHaveBeenCalled()
      expect(post).toHaveBeenCalled()
      expect(remove).toHaveBeenCalled()
    } finally {
      get.mockRestore()
      post.mockRestore()
      remove.mockRestore()
    }
  })
})
