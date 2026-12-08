/**
 * Unit tests for channel order operations (G-A01, retro 2026-12-08):
 *   - CHANNEL_ORDER_STATUS_MAP: per-value alignment with the backend authority
 *     (imboy/src/repo/channel_order_repo.erl:37-42)
 *     0 pending / 1 paid / 2 refunded / 3 cancelled / 4 expired / 5 refunding
 *   - isRefundableChannelOrderStatus: paid(1) and refunding(5) are refundable
 *   - listChannelOrders: GET /channel/:id/orders with page/size params
 *   - refundChannelOrder: POST /channel/order/refund {order_no, refund_reason}
 *   - TSID contract: order ids travel as EntityId strings (safeParseBigIntJson)
 */
import { afterEach, describe, expect, it } from 'bun:test'
import client from '@/services/api/client'
import { safeParseBigIntJson } from '@/lib/safeParseBigIntJson'
import {
  CHANNEL_ORDER_STATUS_MAP,
  REFUNDABLE_CHANNEL_ORDER_STATUSES,
  isRefundableChannelOrderStatus,
  listChannelOrders,
  refundChannelOrder,
} from './public'

type AnyFn = (..._args: unknown[]) => unknown
type MutableClient = { get: AnyFn; post: AnyFn }
const mutableClient = client as unknown as MutableClient
const origGet = mutableClient.get
const origPost = mutableClient.post

afterEach(() => {
  mutableClient.get = origGet
  mutableClient.post = origPost
})

// ---------------------------------------------------------------------------
// statusMap — per-value alignment with channel_order_repo.erl authority
// ---------------------------------------------------------------------------

describe('CHANNEL_ORDER_STATUS_MAP', () => {
  it('maps 0 → pending (待支付)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[0]).toEqual({ key: 'pending', label: '待支付' })
  })

  it('maps 1 → paid (已支付)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[1]).toEqual({ key: 'paid', label: '已支付' })
  })

  it('maps 2 → refunded (已退款)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[2]).toEqual({ key: 'refunded', label: '已退款' })
  })

  it('maps 3 → cancelled (已取消)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[3]).toEqual({ key: 'cancelled', label: '已取消' })
  })

  it('maps 4 → expired (已过期)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[4]).toEqual({ key: 'expired', label: '已过期' })
  })

  it('maps 5 → refunding (退款中) — P3 顺手项不得缺失', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[5]).toEqual({ key: 'refunding', label: '退款中' })
  })

  it('covers exactly the six authoritative statuses with no extras', () => {
    expect(Object.keys(CHANNEL_ORDER_STATUS_MAP).sort()).toEqual(['0', '1', '2', '3', '4', '5'])
  })

  it('returns undefined label for unknown status (badge falls back to raw value)', () => {
    expect(CHANNEL_ORDER_STATUS_MAP[99]).toBeUndefined()
  })
})

describe('isRefundableChannelOrderStatus', () => {
  it('marks paid (1) as refundable', () => {
    expect(isRefundableChannelOrderStatus(1)).toBe(true)
  })

  it('marks refunding (5) as refundable', () => {
    expect(isRefundableChannelOrderStatus(5)).toBe(true)
  })

  it('rejects pending (0), refunded (2), cancelled (3), expired (4)', () => {
    expect(isRefundableChannelOrderStatus(0)).toBe(false)
    expect(isRefundableChannelOrderStatus(2)).toBe(false)
    expect(isRefundableChannelOrderStatus(3)).toBe(false)
    expect(isRefundableChannelOrderStatus(4)).toBe(false)
  })

  it('rejects out-of-range statuses', () => {
    expect(isRefundableChannelOrderStatus(-1)).toBe(false)
    expect(isRefundableChannelOrderStatus(6)).toBe(false)
  })

  it('REFUNDABLE_CHANNEL_ORDER_STATUSES lists exactly [1, 5]', () => {
    expect(REFUNDABLE_CHANNEL_ORDER_STATUSES).toEqual([1, 5])
  })
})

// ---------------------------------------------------------------------------
// listChannelOrders — GET /channel/:id/orders
// ---------------------------------------------------------------------------

describe('listChannelOrders', () => {
  it('sends GET to /channel/:id/orders with page and size params', async () => {
    let capturedUrl: unknown
    let capturedConfig: unknown
    mutableClient.get = async (url: unknown, config: unknown) => {
      capturedUrl = url
      capturedConfig = config
      return {
        data: { code: 0, msg: 'ok', payload: { items: [], page: 2, size: 10, total: 0 } },
      }
    }

    await listChannelOrders('8', { page: 2, size: 10 })

    expect(capturedUrl).toBe('/channel/8/orders')
    expect(capturedConfig).toEqual({ params: { page: 2, size: 10 } })
  })

  it('defaults to page=1 size=10', async () => {
    let capturedConfig: unknown
    mutableClient.get = async (_url: unknown, config: unknown) => {
      capturedConfig = config
      return {
        data: { code: 0, msg: 'ok', payload: { items: [], page: 1, size: 10, total: 0 } },
      }
    }

    await listChannelOrders('8')

    expect(capturedConfig).toEqual({ params: { page: 1, size: 10 } })
  })

  it('returns the typed paginated payload (items/page/size/total)', async () => {
    mutableClient.get = async () => ({
      data: {
        code: 0,
        msg: 'ok',
        payload: {
          items: [
            {
              id: '106791271148029953',
              channel_id: '8',
              user_id: '106791271148029952',
              order_no: 'CO20261208001',
              amount: 9.9,
              currency: 'CNY',
              status: 1,
            },
          ],
          page: 1,
          size: 10,
          total: 1,
        },
      },
    })

    const payload = await listChannelOrders('8')
    expect(payload.items).toHaveLength(1)
    expect(payload.items[0]?.order_no).toBe('CO20261208001')
    expect(payload.items[0]?.status).toBe(1)
    expect(payload.total).toBe(1)
    expect(payload.page).toBe(1)
    expect(payload.size).toBe(10)
  })

  it('preserves TSID ids as EntityId strings (client runs safeParseBigIntJson)', async () => {
    mutableClient.get = async () => ({
      data: {
        code: 0,
        msg: 'ok',
        payload: {
          items: [{ id: '106791271148029953', user_id: '106791271148029952', status: 5 }],
          page: 1,
          size: 10,
          total: 1,
        },
      },
    })

    const payload = await listChannelOrders('8')
    expect(typeof payload.items[0]?.id).toBe('string')
    expect(payload.items[0]?.id).toBe('106791271148029953')
  })
})

// ---------------------------------------------------------------------------
// refundChannelOrder — POST /channel/order/refund
// ---------------------------------------------------------------------------

describe('refundChannelOrder', () => {
  it('sends POST to /channel/order/refund with order_no and refund_reason', async () => {
    let capturedUrl: unknown
    let capturedBody: unknown
    mutableClient.post = async (url: unknown, body: unknown) => {
      capturedUrl = url
      capturedBody = body
      return { data: { code: 0, msg: 'ok', payload: { order_no: 'CO20261208001' } } }
    }

    const result = await refundChannelOrder('CO20261208001', '运营代客退款')

    expect(capturedUrl).toBe('/channel/order/refund')
    expect(capturedBody).toEqual({ order_no: 'CO20261208001', refund_reason: '运营代客退款' })
    expect(result.order_no).toBe('CO20261208001')
  })

  it('surfaces the backend business error envelope to the caller', async () => {
    mutableClient.post = async () => ({
      data: { code: 1, msg: '订单状态不允许退款', msg_en: 'not refundable', payload: null },
    })

    // client response interceptor rejects non-zero codes with ApiError; the api
    // layer must not swallow it so the UI toast can render the backend message.
    let rejected: unknown
    try {
      await refundChannelOrder('CO-BAD', 'reason')
    } catch (err) {
      rejected = err
    }
    expect(rejected).toBeDefined()
    expect((rejected as { msg?: string }).msg).toBe('订单状态不允许退款')
  })
})

// ---------------------------------------------------------------------------
// TSID contract — raw backend text → safeParseBigIntJson → string ids
// ---------------------------------------------------------------------------

describe('channel order TSID contract', () => {
  it('safeParseBigIntJson keeps 19-digit order ids lossless as strings', () => {
    // 后端 orders payload 未做 tsid_keys_to_bin 归一，id 以 JSON integer 下发；
    // api client transformResponse 全局 safeParseBigIntJson 在解析层兜精度。
    const raw =
      '{"code":0,"msg":"ok","payload":{"items":[{"id":106791271148029953,"channel_id":8,"user_id":106791271148029952,"order_no":"CO1","status":1}],"page":1,"size":10,"total":1}}'
    const parsed = safeParseBigIntJson(raw) as {
      payload: { items: Array<{ id: unknown; user_id: unknown }> }
    }
    expect(parsed.payload.items[0]?.id).toBe('106791271148029953')
    expect(parsed.payload.items[0]?.user_id).toBe('106791271148029952')
  })

  it('leaves small safe integers (status, page) as numbers', () => {
    const raw = '{"code":0,"msg":"ok","payload":{"status":1,"page":1,"size":10,"total":0}}'
    const parsed = safeParseBigIntJson(raw) as { payload: { status: unknown; page: unknown } }
    expect(parsed.payload.status).toBe(1)
    expect(parsed.payload.page).toBe(1)
  })
})
