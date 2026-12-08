import client from '@/services/api/client'
import { requireApiPayload } from '@/services/api/responseAdapter'
import { ApiResponse, PaginatedResponse } from '@/types/api'
import type { EntityId } from '@/types/common'

export interface Channel {
  id: EntityId
  name: string
  /** 可见性：0=public, 1=private（替代旧 type 字段） */
  visibility: number
  /** 付费属性：0=free, 1=paid */
  access_type: number
  /** 加入策略：0=open, 1=invite, 2=approval, 3=purchase */
  join_policy: number
  owner_id: EntityId
  custom_id: string | null
  description: string | null
  avatar: string | null
  subscriber_count: number
  status: number
  /** 归属维度（双体验 v2.5.2）：personal 个人频道 | workspace 工作区频道 */
  scope?: 'personal' | 'workspace'
  /** 所属工作区 ID（scope=personal 时为 null） */
  workspace_id?: EntityId | null
  created_at: string
  updated_at: string
  price?: number
  currency?: string
  original_price?: number
  subscription_type?: number
  discussion_group_id?: EntityId | null
}

export interface ChannelListParams {
  page?: number
  size?: number
  status?: number
  keyword?: string
  /** 付费属性过滤（0免费 1付费），由后端 /channel/list 服务端分页 */
  access_type?: number
  /**
   * 企业菜单入口（plan §13.1）：仅 UI 状态。服务端强制 scope=workspace
   * + status=1（personal/禁用频道企业入口零可见）+ O/W 过滤重验。
   */
  preset?: 'enterprise'
  /** Organization 服务端过滤（workspace.organization_id 真源解析） */
  organization_id?: EntityId
  /** Workspace 服务端过滤（与 organization_id 同时出现时服务端复核归属） */
  workspace_id?: EntityId
}

interface ChannelSearchParams {
  keyword: string
  limit?: number
}

export interface ChannelUpdateParams {
  name?: string
  status?: number
  custom_id?: string
  description?: string
  avatar?: string
}

export interface ChannelPriceParams {
  price_fen: number
  original_price_fen?: number
  currency?: string
  subscription_type?: number
  description?: string
}

export interface ChannelMessage {
  id: EntityId
  channel_id: EntityId
  author_id: EntityId
  author_name: string | null
  content: string
  msg_type: string
  is_pinned: boolean
  is_essence?: boolean
  payload?: { tags?: string[]; [key: string]: unknown }
  view_count: number
  created_at: string
  updated_at: string | null
}

interface DiscussionBinding { discussion_group_id: EntityId | null }
interface DiscussionCandidate { id: EntityId; title: string }

export async function getDiscussionBinding(channelId: EntityId): Promise<DiscussionBinding> {
  const response = await client.get(`/channel/${channelId}/discussion`)
  return requireApiPayload(response.data, '/channel/:id/discussion')
}

export async function setDiscussionBinding(channelId: EntityId, groupId: EntityId | null): Promise<DiscussionBinding> {
  const response = await client.put(`/channel/${channelId}/discussion`, { discussion_group_id: groupId })
  return requireApiPayload(response.data, '/channel/:id/discussion')
}

export async function getDiscussionCandidates(channelId: EntityId, page = 1, size = 10): Promise<PaginatedResponse<DiscussionCandidate>> {
  const response = await client.get(`/channel/${channelId}/discussion/candidates`, { params: { page, size } })
  return requireApiPayload(response.data, '/channel/:id/discussion/candidates')
}

export async function setChannelMessageEssence(channelId: EntityId, messageId: EntityId, isEssence: boolean): Promise<void> {
  await client.put(`/channel/${channelId}/message/${messageId}/essence`, { is_essence: isEssence })
}

/** Live authoritative policy only. Missing/unknown profiles and flags deny entry. */
export async function getMicroCommunityEnabled(): Promise<boolean> {
  const response = await client.get('/admin/config/policy')
  const policy = requireApiPayload<{ profile?: string; features?: Record<string, boolean> }>(response.data, '/admin/config/policy')
  return ['standard', 'audited', 'overseas_baseline', 'community', 'enterprise'].includes(policy.profile ?? '') && policy.features?.channel === true
}

interface ChannelMessageListParams {
  page?: number
  size?: number
}

export interface ChannelGovernanceListParams {
  page?: number
  size?: number
}

interface ChannelUserSummary {
  id: EntityId
  account?: string
  nickname?: string
  avatar?: string
  status?: number
}

export interface ChannelSubscriber {
  id: EntityId
  channel_id: EntityId
  user_id: EntityId
  is_pinned: boolean
  unread_count: number
  last_read_at: string | null
  subscribed_at: string
  user?: ChannelUserSummary
}

export interface ChannelAdmin {
  id: EntityId
  channel_id: EntityId
  user_id: EntityId
  role: number
  created_at: string
  user?: ChannelUserSummary
}

interface ChannelStats {
  channel_id: EntityId
  subscriber_count: number
  total_messages: number
  total_views: number
  total_reactions: number
}

type RawChannel = Channel & {
  creator_uid?: EntityId
}

function normalizeChannel(item: RawChannel): Channel {
  return {
    ...item,
    owner_id: item.owner_id ?? item.creator_uid ?? 0,
  }
}

/**
 * 获取频道列表
 * @deprecated Prefer `getChannelListPayload` to consume typed payload directly.
 */
async function getChannelList(
  params: ChannelListParams = { page: 1, size: 10 }
): Promise<ApiResponse<PaginatedResponse<Channel>>> {
  const response = await client.get('/channel/list', { params })
  return response.data
}

export async function getChannelListPayload(
  params: ChannelListParams = { page: 1, size: 10 }
): Promise<PaginatedResponse<Channel>> {
  const payload = requireApiPayload(await getChannelList(params), '/channel/list')
  const items = Array.isArray(payload.items)
    ? payload.items.map((item) => normalizeChannel(item as RawChannel))
    : []
  return { ...payload, items }
}

/**
 * 获取频道详情
 * @deprecated Prefer `getChannelDetailPayload` to consume typed payload directly.
 */
async function getChannelDetail(channelId: EntityId): Promise<ApiResponse<Channel>> {
  const response = await client.get(`/channel/detail/${channelId}`)
  return response.data
}

export async function getChannelDetailPayload(channelId: EntityId): Promise<Channel> {
  const payload = requireApiPayload(await getChannelDetail(channelId), '/channel/detail')
  return normalizeChannel(payload as RawChannel)
}

/**
 * 搜索频道
 * @deprecated Prefer `searchChannelsPayload` to consume typed payload directly.
 */
async function searchChannels(
  params: ChannelSearchParams
): Promise<ApiResponse<PaginatedResponse<Channel>>> {
  const response = await client.get('/channel/search', { params })
  return response.data
}

export async function searchChannelsPayload(
  params: ChannelSearchParams
): Promise<PaginatedResponse<Channel>> {
  const payload = requireApiPayload(await searchChannels(params), '/channel/search')
  const items = Array.isArray(payload.items)
    ? payload.items.map((item) => normalizeChannel(item as RawChannel))
    : []
  return { ...payload, items }
}

export async function updateChannel(
  channelId: EntityId,
  data: ChannelUpdateParams
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.put(`/channel/detail/${channelId}`, data)
  return response.data
}

export async function deleteChannel(id: EntityId): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.delete('/channel/delete', {
    data: { id },
  })
  return response.data
}

async function getChannelMessages(
  channelId: EntityId,
  params: ChannelMessageListParams = { page: 1, size: 10 }
): Promise<ApiResponse<PaginatedResponse<ChannelMessage>>> {
  const response = await client.get(`/channel/${channelId}/messages`, { params })
  return response.data
}

export async function getChannelMessagesPayload(
  channelId: EntityId,
  params: ChannelMessageListParams = { page: 1, size: 10 }
): Promise<PaginatedResponse<ChannelMessage>> {
  return requireApiPayload(
    await getChannelMessages(channelId, params),
    '/channel/:id/messages'
  )
}

export async function pinChannelMessage(
  channelId: EntityId,
  messageId: EntityId,
  pinned: boolean
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.put(
    `/channel/${channelId}/message/${messageId}/pin`,
    { pinned }
  )
  return response.data
}

export async function deleteChannelMessage(
  channelId: EntityId,
  messageId: EntityId
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.delete(
    `/channel/${channelId}/message/${messageId}/delete`
  )
  return response.data
}

async function getChannelSubscribers(
  channelId: EntityId,
  params: ChannelGovernanceListParams = { page: 1, size: 10 }
): Promise<ApiResponse<PaginatedResponse<ChannelSubscriber>>> {
  const response = await client.get(`/channel/${channelId}/subscribers`, { params })
  return response.data
}

export async function getChannelSubscribersPayload(
  channelId: EntityId,
  params: ChannelGovernanceListParams = { page: 1, size: 10 }
): Promise<PaginatedResponse<ChannelSubscriber>> {
  return requireApiPayload(
    await getChannelSubscribers(channelId, params),
    '/channel/:id/subscribers'
  )
}

export async function removeChannelSubscriber(
  channelId: EntityId,
  userId: EntityId
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.delete(`/channel/${channelId}/subscriber/${userId}`)
  return response.data
}

async function getChannelAdmins(
  channelId: EntityId,
  params: ChannelGovernanceListParams = { page: 1, size: 10 }
): Promise<ApiResponse<PaginatedResponse<ChannelAdmin>>> {
  const response = await client.get(`/channel/${channelId}/admins`, { params })
  return response.data
}

export async function getChannelAdminsPayload(
  channelId: EntityId,
  params: ChannelGovernanceListParams = { page: 1, size: 10 }
): Promise<PaginatedResponse<ChannelAdmin>> {
  return requireApiPayload(
    await getChannelAdmins(channelId, params),
    '/channel/:id/admins'
  )
}

export async function updateChannelAdminRole(
  channelId: EntityId,
  userId: EntityId,
  role: number
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.put(`/channel/${channelId}/admin/${userId}/role`, { role })
  return response.data
}

export async function removeChannelAdmin(
  channelId: EntityId,
  userId: EntityId
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.delete(`/channel/${channelId}/admin/${userId}`)
  return response.data
}

async function getChannelStats(channelId: EntityId): Promise<ApiResponse<ChannelStats>> {
  const response = await client.get(`/channel/${channelId}/stats`)
  return response.data
}

export async function getChannelStatsPayload(channelId: EntityId): Promise<ChannelStats> {
  return requireApiPayload(
    await getChannelStats(channelId),
    '/channel/:id/stats'
  )
}

export async function setChannelPrice(
  channelId: EntityId,
  data: ChannelPriceParams
): Promise<ApiResponse<Record<string, never>>> {
  const response = await client.put(`/channel/${channelId}/price`, data)
  return response.data
}

// ---------------------------------------------------------------------------
// 频道订单运营（G-A01，retro 2026-12-08）
// 端点权威：imboy/src/adm/adm_channel_handler.erl（orders / refund_order）
// 状态映射权威：imboy/src/repo/channel_order_repo.erl:37-42
//   0 pending / 1 paid / 2 refunded / 3 cancelled / 4 expired / 5 refunding
// ---------------------------------------------------------------------------

export type ChannelOrderStatusKey =
  | 'pending'
  | 'paid'
  | 'refunded'
  | 'cancelled'
  | 'expired'
  | 'refunding'

/** 订单状态徽标映射：逐值对齐 channel_order_repo 权威宏。 */
export const CHANNEL_ORDER_STATUS_MAP: Record<number, { key: ChannelOrderStatusKey; label: string }> = {
  0: { key: 'pending', label: '待支付' },
  1: { key: 'paid', label: '已支付' },
  2: { key: 'refunded', label: '已退款' },
  3: { key: 'cancelled', label: '已取消' },
  4: { key: 'expired', label: '已过期' },
  5: { key: 'refunding', label: '退款中' },
}

/** 运营端可发起退款的订单状态：已支付(1) 与 退款中(5)。 */
export const REFUNDABLE_CHANNEL_ORDER_STATUSES: readonly number[] = [1, 5]

export function isRefundableChannelOrderStatus(status: number): boolean {
  return REFUNDABLE_CHANNEL_ORDER_STATUSES.includes(status)
}

export interface ChannelOrderUser {
  id: EntityId
  account?: string
  nickname?: string
  avatar?: string
  status?: number
}

export interface ChannelOrder {
  id: EntityId
  channel_id: EntityId
  user_id: EntityId
  order_no: string
  /** 金额单位为元（channel_logic_order.erl：网关侧才转分），展示禁走 fenToYuan */
  amount: number
  currency: string
  status: number
  payment_method: string | null
  payment_no: string | null
  payment_at: string | null
  subscription_start_at: string | null
  subscription_end_at: string | null
  expires_at: string | null
  refund_reason: string | null
  refund_at: string | null
  created_at: string
  updated_at: string | null
  /** 服务端 enrich_payload_users 附加（user_id → user） */
  user?: ChannelOrderUser
}

export interface ChannelOrderListParams {
  page?: number
  size?: number
}

/**
 * 频道订单列表（管理端，需 channels:read）。
 * GET /channel/:id/orders — 后端 orders payload 未做 tsid_keys_to_bin 归一，
 * TSID 精度由 api client 全局 transformResponse（safeParseBigIntJson）兜底，
 * id/user_id 等 TSID 字段在类型上以 EntityId（string）消费。
 */
export async function listChannelOrders(
  channelId: EntityId,
  params: ChannelOrderListParams = { page: 1, size: 10 }
): Promise<PaginatedResponse<ChannelOrder>> {
  const response = await client.get(`/channel/${channelId}/orders`, { params })
  return requireApiPayload(response.data, '/channel/:id/orders')
}

/**
 * 管理端代发退款（POST /channel/order/refund，RBAC channel_order_refund）。
 * 后端必填校验：order_no 与 refund_reason 任一为空返回 400。
 */
export async function refundChannelOrder(
  orderNo: string,
  refundReason: string
): Promise<{ order_no: string }> {
  const response = await client.post('/channel/order/refund', {
    order_no: orderNo,
    refund_reason: refundReason,
  })
  return requireApiPayload(response.data, '/channel/order/refund')
}
