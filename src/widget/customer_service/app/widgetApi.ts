import { fetchS3DownloadWithRemint, parseS3DownloadGrant, S3DownloadError, parseUploadSession } from '@/lib/attachmentUploadJournal'
import type { EntityId } from '../../../types/common'
import { canonicalReadId } from './visitorRead'
/**
 * CSW-01R / CSD-FE-01：Widget HTTP 客户端（轻量 fetch，独立于 Admin axios 实例）。
 *
 * 逐键对齐合同 v1 S3/S5：
 * - 全部相对同源路径 `/api/v1/cs/widget/*`（iframe 与 API 同源，无跨域请求）；
 * - organization/workspace 由服务端按 public_widget_id 反查派生——客户端请求面
 *   绝不申报 org/workspace（服务端派生键提供即 400）；
 * - installation_id 只来自 bootstrap 成功响应体（内存持有，不入 storage/URL/log）；
 * - 凭证只走 `x-cs-visit-token` 头；URL 查询串出现任何 token 形状直接抛错
 *   （后端对查询串凭证键一律 400，客户端提前拦住）；
 * - `credentials: 'omit'`：绝不携带/依赖 Cookie；
 * - 信封 {code,msg,payload}，payload 缺失 fail-closed。
 */
import {
  buildAssetContentPath,
  buildAssetMessageBody,
  buildBootstrapBody,
  buildConfirmBody,
  buildCreateSessionBody,
  buildDiscoverPath,
  buildMessagesPath,
  buildPresignBody,
  buildRatingBody,
  buildScopeQuery,
  buildWalMessagesPath,
  isValidExpectedVersion,
  isValidRatingScore,
  toBootstrapResult,
  toCreatedSession,
  toHistoryDiscover,
  toMessageList,
  toAssetConfirmResult,
  toSessionList,
  toWalHistoryPage,
  toWidgetMessage,
  WIDGET_API_BASE,
  WAL_HISTORY_PAGE_LIMIT,
  type BootstrapResult,
  type AssetConfirmResult,
  type HistoryDiscover,
  type RequestScope,
  type WalHistoryPage,
  type WalPageRequest,
  type WidgetMessage,
  type WidgetSession,
} from './contract'

type FetchLike = (_input: string, _init?: RequestInit) => Promise<Response>

/** 后端错误信封可机读字段：`msg` = 错误标签（如 cs_history_recovery_required），
 * `payload` = 附加数据（如 reclaimed_through_seq）；非 JSON 错误体两者皆 null。 */
export type WidgetApiErrorDetail = { code: string | null; payload: unknown }

export class WidgetApiError extends Error {
  readonly status: number
  readonly code: string | null
  readonly payload: unknown
  constructor(message: string, status: number, detail: WidgetApiErrorDetail = { code: null, payload: null }) {
    super(message)
    this.name = 'WidgetApiError'
    this.status = status
    this.code = detail.code
    this.payload = detail.payload
  }
}

async function readErrorDetail(response: Response): Promise<WidgetApiErrorDetail> {
  try {
    const body = (await response.json()) as { msg?: unknown; payload?: unknown }
    return { code: typeof body?.msg === 'string' ? body.msg : null, payload: body?.payload ?? null }
  } catch {
    return { code: null, payload: null }
  }
}

/** 查询串凭证禁令：任何 token 形状进入 URL 直接拒绝（与后端 400 语义对齐）。 */
export function assertNoTokenInUrl(url: string): void {
  if (/token/i.test(url)) {
    throw new WidgetApiError('visit token 不允许出现在 URL 查询串（合同 400）', 400)
  }
}

// Current server maps validation failures to 422 before commit; other failures remain unknown.
export function isDefiniteMessageRefusal(error: unknown): boolean {
  return error instanceof WidgetApiError && error.status === 422
}

function buildHeaders(visitToken: string | null, json: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (json) headers['Content-Type'] = 'application/json'
  if (visitToken !== null) headers['x-cs-visit-token'] = visitToken
  return headers
}

export class WidgetApiClient {
  private readonly fetchImpl: FetchLike
  private visitToken: string | null = null
  private credentialEpoch = 0
  private bootstrapRequest: AbortController | null = null

  constructor(fetchImpl: FetchLike = (...args) => fetch(...args)) {
    this.fetchImpl = fetchImpl
  }

  invalidateCredential(): void {
    this.credentialEpoch += 1
    this.bootstrapRequest?.abort()
    this.bootstrapRequest = null
    this.visitToken = null
  }

  currentToken(): string | null {
    return this.visitToken
  }

  private async requestJson(path: string, init: RequestInit | null): Promise<unknown> {
    assertNoTokenInUrl(path)
    const method = init?.method ?? 'GET'
    const response = await this.fetchImpl(path, {
      ...init,
      method,
      headers: buildHeaders(this.visitToken, method !== 'GET'),
      credentials: 'omit',
    })
    if (!response.ok) {
      throw new WidgetApiError(
        `Widget API ${method} ${path} 失败（HTTP ${response.status}）`,
        response.status,
        await readErrorDetail(response)
      )
    }
    const envelope = (await response.json()) as { code?: number; payload?: unknown }
    if (typeof envelope.code !== 'number' || envelope.code !== 0 || envelope.payload === undefined) {
      throw new WidgetApiError(`Widget API ${method} ${path} 返回非法信封`, response.status)
    }
    return envelope.payload
  }

  /**
   * POST /bootstrap（合同 v1 S3：只报 public_widget_id + subject_id；Origin 头
   * 由浏览器自动携带，服务端按 allowlist 校验）。响应 `installation_id` 为后续
   * 动作唯一作用域（内存持有）；响应 `secret` 即 visit token。
   */
  async bootstrap(body: {
    publicWidgetId: string
    subjectId: string
    subjectKey: string
  }): Promise<BootstrapResult> {
    this.invalidateCredential()
    const epoch = this.credentialEpoch
    const request = new AbortController()
    this.bootstrapRequest = request
    const payload = await this.requestJson(`${WIDGET_API_BASE}/bootstrap`, {
      method: 'POST',
      body: JSON.stringify(buildBootstrapBody(body)),
      signal: request.signal,
    })
    if (epoch !== this.credentialEpoch || request.signal.aborted) throw new DOMException('Stale bootstrap', 'AbortError')
    const result = toBootstrapResult(payload)
    if (result === null) throw new WidgetApiError('bootstrap 响应形状非法', 502)
    this.bootstrapRequest = null
    this.visitToken = result.visitToken
    return result
  }

  /** POST /sessions（installation_id = bootstrap 响应派生值）。 */
  async createSession(scope: RequestScope): Promise<WidgetSession> {
    const payload = await this.requestJson(`${WIDGET_API_BASE}/sessions`, {
      method: 'POST',
      body: JSON.stringify(buildCreateSessionBody(scope)),
    })
    const session = toCreatedSession(payload)
    if (session === null) throw new WidgetApiError('创建会话响应形状非法', 502)
    return session
  }

  /** GET /sessions（查询串 installation_id；installation 作用域会话列表）。 */
  async listSessions(scope: RequestScope): Promise<WidgetSession[]> {
    const payload = await this.requestJson(
      `${WIDGET_API_BASE}/sessions${buildScopeQuery(scope)}`,
      null
    )
    return toSessionList(payload)
  }

  /** GET /sessions/:id/messages（widget_history_after：after_id 键集；载荷=裸数组）。 */
  async listMessages(sessionId: string, scope: RequestScope, afterId?: string | null): Promise<WidgetMessage[]> {
    const payload = await this.requestJson(buildMessagesPath(sessionId, scope, afterId ?? null), null)
    return toMessageList(payload)
  }

  /** PG30 门禁②：GET …/messages?history_mode=discover（历史路由协商：
   * wal → 游标 = after_seq；canonical → 游标 = after_id）。 */
  async discoverHistory(sessionId: string, scope: RequestScope): Promise<HistoryDiscover> {
    const payload = await this.requestJson(buildDiscoverPath(sessionId, scope), null)
    const discover = toHistoryDiscover(payload)
    if (discover === null) throw new WidgetApiError('历史路由发现响应形状非法', 502)
    return discover
  }

  /** PG30 门禁②：GET …/messages?after_seq=…（WAL 分区序号分页；recover =
   * 已回收窗口改读 PG 权威投影）。页形状非法整页拒收（502）。 */
  async listMessagesBySeq(
    sessionId: string,
    scope: RequestScope,
    page: WalPageRequest
  ): Promise<WalHistoryPage> {
    const payload = await this.requestJson(
      buildWalMessagesPath(sessionId, scope, { ...page, limit: page.limit ?? WAL_HISTORY_PAGE_LIMIT }),
      null
    )
    const parsed = toWalHistoryPage(payload)
    if (parsed === null) throw new WidgetApiError('WAL 历史页响应形状非法', 502)
    return parsed
  }

  async confirmMessageReads(sessionId: EntityId, scope: RequestScope, messageIds: EntityId[], signal?: AbortSignal): Promise<void> {
    if (!canonicalReadId(sessionId) || !canonicalReadId(scope.installationId)
      || !Array.isArray(messageIds) || messageIds.length < 1 || messageIds.length > 200
      || !messageIds.every(canonicalReadId)) throw new WidgetApiError('阅读确认请求形状非法', 400)
    const ids = [...new Set(messageIds)]
    const payload = await this.requestJson(`${WIDGET_API_BASE}/sessions/${sessionId}/messages`, {
      method: 'PATCH', signal,
      body: JSON.stringify({ installation_id: scope.installationId, message_ids: ids }),
    }) as { session_id?: unknown; highest_confirmed_id?: unknown; receipts?: unknown }
    if (payload === null || typeof payload !== 'object' || payload.session_id !== sessionId
      || !canonicalReadId(payload.highest_confirmed_id) || !Array.isArray(payload.receipts)
      || payload.receipts.length !== ids.length) throw new WidgetApiError('阅读确认响应形状非法', 502)
    const returned = new Set<EntityId>()
    for (const value of payload.receipts) {
      const receipt = value as { message_id?: unknown; read_at?: unknown }
      if (receipt === null || !canonicalReadId(receipt.message_id) || !ids.includes(receipt.message_id)
        || returned.has(receipt.message_id) || typeof receipt.read_at !== 'string'
        || !/^\d{4}-\d{2}-\d{2}T/.test(receipt.read_at) || !Number.isFinite(Date.parse(receipt.read_at))) {
        throw new WidgetApiError('阅读确认收据形状非法', 502)
      }
      returned.add(receipt.message_id)
    }
  }

  /** POST /sessions/:id/messages（widget_visitor_message：client_msg_id 幂等；
   * assetIds 非空时按 §3.7 附 asset_ids（confirmed asset 与消息同事务绑定）。 */
  async sendMessage(
    sessionId: string,
    scope: RequestScope,
    clientMsgId: string,
    body: string,
    assetIds: string[] = []
  ): Promise<WidgetMessage> {
    const payload = await this.requestJson(
      `${WIDGET_API_BASE}/sessions/${encodeURIComponent(sessionId)}/messages`,
      { method: 'POST', body: JSON.stringify(buildAssetMessageBody(scope, clientMsgId, body, assetIds)) }
    )
    const message = toWidgetMessage(payload)
    if (message === null) throw new WidgetApiError('发送消息响应形状非法', 502)
    return message
  }

  // -------------------------------------------------------------------------
  // FE-W01：附件面（presign → 裸 PUT → confirm → 消息 asset_ids；下载走 S3 direct GET + 失效重签）
  // -------------------------------------------------------------------------

  /** POST /sessions/:id/assets/presign（operation=status|renew）：V3-C04 direct
   * 会话以 object_key 寻址（client_upload_id 只是登记幂等键）。 */
  async recoverAttachment(sessionId: string, scope: RequestScope, objectKey: string, operation: 'status' | 'renew') {
    return parseUploadSession(await this.requestJson(
      `${WIDGET_API_BASE}/sessions/${encodeURIComponent(sessionId)}/assets/presign`,
      { method: 'POST', body: JSON.stringify({ installation_id: scope.installationId,
        object_key: objectKey, operation }) },
    ))
  }

  /** POST /sessions/:id/assets/presign（operation=register）：dv1 descriptor
   * {object_key, attempt_id, upload{s3_put,url,required_headers,expires_in}}；
   * 响应无 asset_id/upload_ref（bind active 后才落资产行）。 */
  async registerAttachment(sessionId: string, scope: RequestScope,
    file: { mime: string; sizeBytes: number; objectHash: string; clientUploadId: string }) {
    return parseUploadSession(await this.requestJson(
      `${WIDGET_API_BASE}/sessions/${encodeURIComponent(sessionId)}/assets/presign`,
      { method: 'POST', body: JSON.stringify({ ...buildPresignBody(scope, file),
        client_upload_id: file.clientUploadId, operation: 'register' }) },
    ))
  }

  /** POST /sessions/:id/assets/confirm（V3-C04 direct：object_key + attempt_id?）。
   * finalize→Worker 校验→bind active 后响应 public_asset_view（asset_id）；
   * CONFIRMED 重放幂等回读同一行（响应丢失恢复）。异常原样抛出
   * （WidgetApiError.status 透传）。 */
  async confirmAttachment(
    sessionId: string,
    scope: RequestScope,
    objectKey: string,
    attemptId: number | null
  ): Promise<AssetConfirmResult> {
    const payload = await this.requestJson(
      `${WIDGET_API_BASE}/sessions/${encodeURIComponent(sessionId)}/assets/confirm`,
      { method: 'POST', body: JSON.stringify(buildConfirmBody(scope, objectKey, attemptId)) }
    )
    return toAssetConfirmResult(payload)
  }

  /** GET /sessions/:id/assets/:asset_id/content（V3 下载直连 + GAP-1 重签，
   * B01 §1/§3 + B4 Garage 实桶证据）：
   * ① 同源 mint（visit token 只走 header）→ 60s 授权载荷 {url, expires_at,
   *    method:'GET'}（fail-closed 投影，载荷缺 url 即错误——同源代理 Blob
   *    回退已退役，无静默回退）；
   * ② S3 presigned GET 直连：credentials 'omit'、redirect 'error'、零业务
   *    凭据（visit token 绝不发往对象存储），返回存储 Response（二进制流
   *    由调用方消费）；S3 任意 4xx（Garage 过期=400 "Date is too old"）→
   *    重 mint 后重试一次，仍失败才冒泡。
   * URL/签名串不进任何错误消息或存储。 */
  async fetchAssetContent(sessionId: string, assetId: string, scope: RequestScope): Promise<Response> {
    const path = buildAssetContentPath(sessionId, assetId, scope)
    assertNoTokenInUrl(path)
    let response: Response
    try {
      response = await fetchS3DownloadWithRemint(
        async () => parseS3DownloadGrant(await this.requestJson(path, null)),
        { fetchImpl: this.fetchImpl },
      )
    } catch (error) {
      // mint 信封错误（HTTP status/信封码）原样冒泡，不降级为 502。
      if (error instanceof WidgetApiError) throw error
      if (error instanceof S3DownloadError) {
        if (error.reason === 'expired' || error.reason === 'forbidden') {
          throw new WidgetApiError('附件授权已失效或被撤回，请刷新后重试', 403)
        }
        if (error.reason === 'http' && error.status === 404) {
          throw new WidgetApiError('附件不存在或已删除', 404)
        }
        throw new WidgetApiError(error.message, 502)
      }
      throw new WidgetApiError('附件存储连接失败', 502)
    }
    if (response.headers.get('content-type')?.includes('application/json')) {
      throw new WidgetApiError('附件内容返回错误信封', 502)
    }
    return response
  }

  /** POST /sessions/:id/rating（widget_rate：rating 1..5 + expected_version CAS）。 */
  async submitRating(sessionId: string, scope: RequestScope, rating: number, expectedVersion: number): Promise<void> {
    if (!isValidRatingScore(rating)) {
      throw new WidgetApiError('评分必须是 1..5 的整数', 422)
    }
    if (!isValidExpectedVersion(expectedVersion)) {
      throw new WidgetApiError('缺少有效的 expected_version（评分 CAS）', 422)
    }
    await this.requestJson(`${WIDGET_API_BASE}/sessions/${encodeURIComponent(sessionId)}/rating`, {
      method: 'POST',
      body: JSON.stringify(buildRatingBody(scope, rating, expectedVersion)),
    })
  }
}
