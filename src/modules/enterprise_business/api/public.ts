/**
 * 企业业务平台只读 API（CS-03）——只调 `/api/adm/enterprise-business/*`。
 *
 * 契约真源：EB 平台面动作表（`eb_enterprise_actions.erl` platform 段）：
 *   GET /api/adm/enterprise-business/organizations/:org_id/identities                (enterprise_business:read)
 *   GET /api/adm/enterprise-business/organizations/:org_id/contacts                  (enterprise_business:read)
 *   GET /api/adm/enterprise-business/organizations/:org_id/contacts/:id              (enterprise_business:read)
 *   GET /api/adm/enterprise-business/organizations/:org_id/conversations/:id/messages (enterprise_business:read)
 *   GET /api/adm/enterprise-business/organizations/:org_id/assets/:id/content         (enterprise_business:read；需 actor_user_id)
 *
 * 纪律：
 * - `workspace_id` 必填（GET 查询串），缺失后端 422；
 * - TSID 全程 string；`limit`/`after_id` 为键集分页参数；
 * - 附件内容走 **V3 下载直连**（B01 §1/§3）：同源 mint 端点出 60s 授权载荷
 *   `{url, expires_at, method}`，浏览器直连 S3（credentials 'omit'、
 *   redirect 'error'、零业务凭据）；不展示任何存储 URL/object key；
 * - 严禁接入 `/api/v1`（CS-03-A01）。
 */
import { requireApiPayload } from '@/services/api/responseAdapter'
import client from '@/services/api/client'
import { fetchS3DownloadWithRemint, parseS3DownloadGrant, type S3DownloadGrant } from '@/lib/attachmentUploadJournal'
import type { ApiResponse } from '@/types/api'
import type { EntityId } from '@/types/common'
import {
  assertEbScope,
  buildOffboardingDetailQuery,
  buildOffboardingListQuery,
  toEbContact,
  toEbContactList,
  toEbIdentityList,
  toEbMessageList,
  toEbOffboardingCaseDetail,
  toEbOffboardingCaseListPage,
  parseOffboardingItemsStatusFilter,
  type EbContact,
  type EbMessage,
  type EbIdentity,
  type EbOffboardingCaseDetail,
  type EbOffboardingCaseListPage,
  type EbOffboardingItemsStatusFilter,
  type EbOffboardingStatusFilter,
  type EbScopeParams,
} from './pureFunctions'

const EB_ORGS_BASE = '/enterprise-business/organizations'

function requireNonEmptyId(value: EntityId, label: string): EntityId {
  const id = typeof value === 'string' ? value.trim() : ''
  if (id.length === 0) {
    throw new Error(`缺少必填 ID：${label}`)
  }
  return id
}

type ListQuery = {
  workspace_id: EntityId
  after_id?: EntityId
  limit?: number
}

function buildListQuery(
  scope: EbScopeParams,
  afterId?: EntityId,
  limit?: number
): ListQuery {
  const query: ListQuery = { workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id') }
  if (afterId && afterId.trim().length > 0) query.after_id = afterId.trim()
  if (typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0) query.limit = limit
  return query
}

/** GET 业务身份列表（键集分页：after_id 严格 id > 游标）。 */
export async function getEbIdentities(
  scope: EbScopeParams,
  afterId?: EntityId,
  limit?: number
): Promise<EbIdentity[]> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const response = await client.get<ApiResponse<unknown[]>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/identities`,
    { params: buildListQuery(scope, afterId, limit) }
  )
  return toEbIdentityList(requireApiPayload(response.data, 'GET eb identities'))
}

/** GET 企业客户列表（键集分页）。 */
export async function getEbContacts(
  scope: EbScopeParams,
  afterId?: EntityId,
  limit?: number
): Promise<EbContact[]> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const response = await client.get<ApiResponse<unknown[]>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/contacts`,
    { params: buildListQuery(scope, afterId, limit) }
  )
  return toEbContactList(requireApiPayload(response.data, 'GET eb contacts'))
}

/** GET 企业客户详情（同行投影；展示层过滤 profile_cipher 等敏感字段）。 */
export async function getEbContactDetail(
  scope: EbScopeParams,
  contactId: EntityId
): Promise<EbContact | null> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const id = requireNonEmptyId(contactId, 'contact_id')
  const response = await client.get<ApiResponse<unknown>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/contacts/${encodeURIComponent(id)}`,
    { params: { workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id') } }
  )
  return toEbContact(requireApiPayload(response.data, 'GET eb contact detail'))
}

/** GET 会话企业消息（游标 after_id；密文字段由展示层过滤）。 */
export async function getEbConversationMessages(
  scope: EbScopeParams,
  conversationId: EntityId,
  afterId?: EntityId,
  limit?: number
): Promise<EbMessage[]> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const id = requireNonEmptyId(conversationId, 'conversation_id')
  const response = await client.get<ApiResponse<unknown[]>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/conversations/${encodeURIComponent(id)}/messages`,
    { params: buildListQuery(scope, afterId, limit) }
  )
  return toEbMessageList(requireApiPayload(response.data, 'GET eb conversation messages'))
}

export type EbAssetContent = {
  blob: Blob
  contentType: string
  sizeBytes: number
  sha256Header: string | null
  /** 下载授权窗到期（unix 秒；B01 §1 合同新增键，后端未下发 → null）。 */
  expiresAt: number | null
}

/**
 * GET 附件内容（V3 下载直连，B01 冻结 §1/§3 + GAP-1 重签）：
 * ① 同源 mint 端点（session cookie 鉴权）→ 授权载荷
 *    `{url: <S3 presigned GET>, expires_at, method: 'GET'}` + 既有有界 metadata；
 * ② 浏览器直连 S3：credentials 'omit'、redirect 'error'、零业务凭据
 *    （Admin Cookie 绝不发往对象存储）；S3 任意 4xx（Garage 过期=400）→
 *    重 mint 后重试一次，仍失败才冒泡；
 * ③ 返回内存 blob 与元数据（不解析、不展示 object key / 存储地址，CS-03-A05）。
 *
 * - `actor_user_id` 是后端 ACL 的必填判据（本 Org 的 Owner/Admin 责任人）；
 * - 同源代理 Blob 回退已退役：载荷缺 url 即 fail-closed 错误（无静默回退）；
 * - mint 失败按 envelope 解析 msg（revoked/expired/forbidden 语义透传）。
 */
export async function fetchEbAssetContent(
  scope: EbScopeParams,
  assetId: EntityId,
  actorUserId: EntityId
): Promise<EbAssetContent> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const id = requireNonEmptyId(assetId, 'asset_id')
  const actor = requireNonEmptyId(actorUserId, 'actor_user_id')
  const params = new URLSearchParams({
    workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id'),
    actor_user_id: actor,
  })
  const url = `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/assets/${encodeURIComponent(id)}/content?${params.toString()}`
  let mintPayload: unknown = null
  const mint = async (): Promise<S3DownloadGrant> => {
    try {
      const response = await client.get<ApiResponse<unknown>>(url)
      mintPayload = requireApiPayload(response.data, 'GET eb asset content')
      return parseS3DownloadGrant(mintPayload)
    } catch (err) {
      // mint 端点失败：envelope 可能是 JSON 对象（axios 已解析）或 Blob 旧形态，
      // 解析出稳定 msg 再抛出（revoked/expired/forbidden 语义由后端码位承载）。
      const data = (err as { response?: { data?: unknown } } | null)?.response?.data
      if (data instanceof Blob) {
        const msg = await readBlobErrorMessage(data)
        if (msg) {
          // lib 目标为 ES2020（无 Error cause 选项），以属性赋值附挂原始错误
          const wrapped = new Error(msg) as Error & { cause: unknown }
          wrapped.cause = err
          throw wrapped
        }
      }
      throw err
    }
  }
  const s3Response = await fetchS3DownloadWithRemint(mint)
  const grant = parseS3DownloadGrant(mintPayload)
  const meta = typeof mintPayload === 'object' && mintPayload !== null ? (mintPayload as Record<string, unknown>) : {}
  const declaredContentType = typeof meta.content_type === 'string' ? meta.content_type : null
  const declaredSha256 = typeof meta.sha256 === 'string' ? meta.sha256 : null
  const blob = await s3Response.blob()
  return {
    blob,
    contentType: s3Response.headers.get('content-type') ?? declaredContentType ?? 'application/octet-stream',
    sizeBytes: blob.size,
    sha256Header: declaredSha256,
    expiresAt: grant.expiresAt,
  }
}

/** 从 axios blob 响应中读 envelope 错误信息（列表/详情之外的流式错误兜底）。 */
export async function readBlobErrorMessage(blob: Blob): Promise<string | null> {
  try {
    const text = await blob.text()
    const parsed = JSON.parse(text) as { msg?: unknown }
    return typeof parsed.msg === 'string' ? parsed.msg : null
  } catch {
    return null
  }
}

// ===========================================================================
// W2：平台 offboarding cases（冻结合同 W2-ADMIN 段）
//   GET  /enterprise-business/organizations/:org_id/offboarding/cases[/:id]  (read)
//   POST /enterprise-business/organizations/:org_id/offboarding/:id/execute  (write)
// ===========================================================================

export type EbOffboardingListParams = {
  status: EbOffboardingStatusFilter
  afterId?: EntityId | null
  limit?: number
}

/** GET 离岗交接 case 列表（键集分页 + status 过滤；enterprise_business:read）。 */
export async function getEbOffboardingCases(
  scope: EbScopeParams,
  params: EbOffboardingListParams
): Promise<EbOffboardingCaseListPage> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  if (params.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit <= 0)) {
    throw new Error('limit 必须是正整数')
  }
  const response = await client.get<ApiResponse<unknown>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/offboarding/cases`,
    {
      params: {
        // workspace_id 是平台面每条路径的必填参数（缺失后端 422）
        workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id'),
        ...buildOffboardingListQuery({
          status: params.status,
          afterId: params.afterId ?? null,
          limit: params.limit,
        }),
      },
    }
  )
  const payload = requireApiPayload(response.data, 'GET eb offboarding cases')
  return toEbOffboardingCaseListPage(payload, params.limit ?? 50)
}

export type EbOffboardingDetailParams = {
  itemsStatus?: EbOffboardingItemsStatusFilter
}

/** GET 离岗交接 case 详情（含 items 子表；items_status=failed 即失败项查询）。 */
export async function getEbOffboardingCaseDetail(
  scope: EbScopeParams,
  caseId: EntityId,
  itemsStatusOrParams: EbOffboardingItemsStatusFilter | EbOffboardingDetailParams = 'all'
): Promise<EbOffboardingCaseDetail | null> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const id = requireNonEmptyId(caseId, 'case_id')
  const itemsStatus =
    typeof itemsStatusOrParams === 'string' ? itemsStatusOrParams : (itemsStatusOrParams.itemsStatus ?? 'all')
  const response = await client.get<ApiResponse<unknown>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/offboarding/cases/${encodeURIComponent(id)}`,
    {
      params: {
        workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id'),
        ...buildOffboardingDetailQuery(parseOffboardingItemsStatusFilter(itemsStatus)),
      },
    }
  )
  return toEbOffboardingCaseDetail(requireApiPayload(response.data, 'GET eb offboarding case detail'))
}

export type EbOffboardingExecuteParams = {
  expectedVersion: number
  actorUserId: EntityId
}

/**
 * POST 执行/重试交接 case（既有幂等 execute 端点；enterprise_business:write）。
 *
 * 幂等重试语义：仅重放 status=failed 的项（attempt 递增），已成功项不重复执行；
 * body 必须携带 expected_version（乐观锁）与 actor_user_id（审计责任人）。
 */
export async function executeEbOffboardingCase(
  scope: EbScopeParams,
  caseId: EntityId,
  params: EbOffboardingExecuteParams
): Promise<EbOffboardingCaseDetail | null> {
  assertEbScope(scope)
  const organizationId = requireNonEmptyId(scope.organizationId, 'organization_id')
  const id = requireNonEmptyId(caseId, 'case_id')
  const actorUserId = requireNonEmptyId(params.actorUserId, 'actor_user_id')
  if (!Number.isSafeInteger(params.expectedVersion) || params.expectedVersion <= 0) {
    throw new Error('expected_version 必须是正整数')
  }
  const response = await client.post<ApiResponse<unknown>>(
    `${EB_ORGS_BASE}/${encodeURIComponent(organizationId)}/offboarding/${encodeURIComponent(id)}/execute`,
    {
      workspace_id: requireNonEmptyId(scope.workspaceId, 'workspace_id'),
      expected_version: params.expectedVersion,
      actor_user_id: actorUserId,
    }
  )
  return toEbOffboardingCaseDetail(requireApiPayload(response.data, 'POST eb offboarding execute'))
}
