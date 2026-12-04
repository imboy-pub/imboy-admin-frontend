import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import client from '@/services/api/client'
import { WRITE_PERMISSION } from './contracts'
import { clearAllSecrets, dismissOnce, readOnce } from './secretOnetime'
import * as contracts from './webhookContracts'

// 本文件单独通过 bun --isolate 加载。仅模拟接线状态和 HTTP 返回，避免真实请求。
mock.module('./webhookContracts', () => ({ ...contracts, WEBHOOK_BACKEND_WIRED: true }))
const {
  createWebhook, deleteWebhook, getWebhookDetail, listWebhookDeliveries, listWebhooks,
  replayWebhookDelivery, rotateWebhookKey, setWebhookStatus,
} = await import('./webhookPublic')

const SYSTEM = '1942412345678901234'
const WEBHOOK = '1942412345678901235'
const ORG = '1942412345678901236'
const WRITER = { permissions: [WRITE_PERMISSION], idempotencyKey: 'ad04-fixture-request' }
const TS = '2026-12-03T17:10:00+08:00'
// INT03 对照：冻结实现行形（backend insert_tx 返回 8 键 Created 行）
const createdRow = {
  id: WEBHOOK,
  organization_id: ORG,
  integration_system_id: SYSTEM,
  url: 'https://example.invalid/webhook',
  events: JSON.stringify(['file.confirmed']),
  status: 1,
  endpoint_generation: 0,
  configuration_version: 4,
}
// 冻结实现行形（backend list_by_system_tx/find_by_id_tx 扁平行）
const webhook = {
  ...createdRow,
  endpoint_generation: 1,
  last_rotated_at: null,
  deleted_at: null,
  created_at: TS,
  updated_at: TS,
  system_display_name: '来源系统',
}
const createInput = { organizationId: ORG, url: webhook.url, events: ['file.confirmed'] } as const

function reply(payload: unknown) {
  return { data: { code: 0, msg: 'ok', payload } }
}

function secretReply(mode: 'issue' | 'rotate', secret: string, row: Record<string, unknown> = createdRow) {
  return reply({
    webhook: row,
    secret_once: { webhook_id: WEBHOOK, mode, secret, generated_at: TS },
  })
}

afterEach(() => {
  mock.restore()
  clearAllSecrets()
})

describe('Webhook Admin 客户端接线模拟', () => {
  it('创建和轮换的密钥仅流向共用内存仓，窗口销毁后不可再读', async () => {
    const secret = 'whsec_' + 'A'.repeat(43)
    const rotated = 'whsec_' + 'B'.repeat(43)
    const post = spyOn(client, 'post')
      .mockResolvedValueOnce(secretReply('issue', secret))
      .mockResolvedValueOnce(secretReply('rotate', rotated))
    const issued = await createWebhook(SYSTEM, createInput, WRITER)

    expect(post.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.create(SYSTEM),
      { organization_id: ORG, url: webhook.url, events: ['file.confirmed'] },
      { headers: { 'Idempotency-Key': WRITER.idempotencyKey } },
    ])
    expect(JSON.stringify(issued)).not.toContain(secret)
    expect(readOnce(issued.credentialId)?.secret).toBe(secret)
    dismissOnce(issued.credentialId)
    expect(readOnce(issued.credentialId)).toBeNull()

    const next = await rotateWebhookKey(SYSTEM, WEBHOOK, WRITER)
    expect(post.mock.calls[1]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.rotate(SYSTEM, WEBHOOK), undefined,
      { headers: { 'Idempotency-Key': WRITER.idempotencyKey } },
    ])
    expect(next.windowId).toBeGreaterThan(issued.windowId)
    expect(readOnce(next.credentialId)?.secret).toBe(rotated)

    const get = spyOn(client, 'get').mockResolvedValue(reply({ ...webhook, integration_system_id: ORG }))
    await expect(getWebhookDetail(SYSTEM, WEBHOOK)).rejects.toThrow('所属系统不匹配')
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('接入点使用 Admin scope，拒绝跨系统响应和无写权限变更', async () => {
    const get = spyOn(client, 'get')
      .mockResolvedValueOnce(reply([webhook]))
      .mockResolvedValueOnce(reply({ ...webhook, integration_system_id: ORG }))
    const post = spyOn(client, 'post').mockResolvedValue(reply({ ok: true, configuration_version: 5 }))
    const remove = spyOn(client, 'delete').mockResolvedValue(reply({ ok: true }))

    expect((await listWebhooks(SYSTEM, { page: 1, size: 10 })).items[0]?.organizationId).toBe(ORG)
    expect(get.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.list(SYSTEM), { params: { page: 1, size: 10, status: undefined } },
    ])
    await expect(getWebhookDetail(SYSTEM, WEBHOOK)).rejects.toThrow('所属系统不匹配')
    await expect(replayWebhookDelivery(WEBHOOK, { ...WRITER, permissions: [] })).rejects.toThrow('缺少')
    expect(post).not.toHaveBeenCalled()

    await setWebhookStatus(SYSTEM, WEBHOOK, 'disabled', 4, WRITER)
    expect(post.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.status(SYSTEM, WEBHOOK), { status: 'disabled', expected_version: 4 },
    ])
    await deleteWebhook(SYSTEM, WEBHOOK, 5, WRITER)
    expect(remove.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.remove(SYSTEM, WEBHOOK), { params: { expected_version: 5 } },
    ])
  })

  it('拒绝仅持有写权限的普通角色，并且拒绝无幂等键的写操作', async () => {
    const get = spyOn(client, 'get').mockResolvedValue(reply({ role_id: '2', permissions: [WRITE_PERMISSION] }))
    const post = spyOn(client, 'post').mockResolvedValue(reply({ replayed: true }))
    await expect(replayWebhookDelivery(WEBHOOK, WRITER)).rejects.toThrow('重放权限')
    expect(get).toHaveBeenCalledTimes(1)
    await expect(rotateWebhookKey(SYSTEM, WEBHOOK, { ...WRITER, idempotencyKey: '' })).rejects.toThrow('缺少 Webhook 幂等键')
    expect(post).not.toHaveBeenCalled()
  })

  it('投递分页使用签名游标，重放使用幂等头和显式确认', async () => {
    const get = spyOn(client, 'get')
      .mockResolvedValueOnce(reply({ items: [], has_more: false, next_cursor: null }))
      .mockResolvedValue(reply({ role_id: '1', permissions: [WRITE_PERMISSION] }))
    const post = spyOn(client, 'post')
      .mockResolvedValueOnce(reply({ replayed: true }))
      .mockResolvedValueOnce(reply({ replayed: false }))

    await listWebhookDeliveries({ sourceKind: 'integration_system', sourceId: SYSTEM, status: 'dead', cursor: 'cursor-page-2', size: 50 })
    expect(get.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.deliveries(),
      { params: {
        source_kind: 'integration_system', source_id: SYSTEM, organization_id: undefined,
        status: 'dead', event_type: undefined, cursor: 'cursor-page-2', page_size: 50,
      } },
    ])
    await replayWebhookDelivery(WEBHOOK, WRITER)
    expect(post.mock.calls[0]).toEqual([
      contracts.WEBHOOK_ENDPOINTS.replay(WEBHOOK), undefined,
      { headers: { 'Idempotency-Key': WRITER.idempotencyKey } },
    ])
    await expect(replayWebhookDelivery(WEBHOOK, WRITER)).rejects.toThrow('未确认')
  })
})
