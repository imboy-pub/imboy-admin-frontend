/**
 * SEAT-01：Seat 域独立 fetch API client（绝不复用 Admin axios client/store）。
 *
 * A01 认证域隔离（客户端侧硬约束）：
 * - 只允许 `/api/v1/seat/cs/*` 与 QR 登录合同路径（`/api/v1/passport/qr_login/*`）；
 *   任何 `/api/adm` 或其他路径在发请求前直接抛错（物理不落线）；
 * - `credentials: 'omit'`：绝不携带 Admin Cookie；Seat 凭证只走
 *   `Authorization: Bearer`（QR create/status/subscribe/cancel 是免登录合同面，
 *   不附 JWT）。
 *
 * A03 token 卫生：
 * - JWT 只进 Authorization 头，永不进 URL；一次性 QR session_token 仅允许
 *   按 status/subscribe 合同进入查询串（路径 allowlist 强制），日志/错误消息
 *   一律经 redactSeatUrl 脱敏。
 *
 * TSID（A05）：响应一律经 parseSeatJson 精度保护解析。
 */
import { classifySeatError, seatInvalidResponse, seatNetworkError, SeatApiError } from './errors'
import {
  assertS3UploadTarget,
  parseUploadDescriptor,
  fetchS3DownloadWithRemint,
  S3DownloadError,
  type SeatUploadSessionDescriptor,
  type S3DownloadGrant,
} from '@/lib/attachmentUploadJournal'
import { isRecord, nonEmptyString, parseSeatJson } from './tsid'

export const SEAT_API_BASE = '/api/v1'

/** Seat 域允许的路径前缀：客服坐席面 + QR 登录免登录合同面。
 * SEAT-02 增补 `/api/v1/enterprise/conversations/`：坐席消息历史合同路径族
 * （cs_actions conversation_messages GET：auth_context=cs_seat + conversation.read，
 * 与访客/治理面无关）；
 * DF-9 增补 `/api/v1/enterprise/organizations/`：坐席发送消息的企业真源写路径族
 * （POST /enterprise/organizations/:org/conversations/:id/messages，
 * eb_tenant_handler conversation_messages；职能白名单 sales|customer_service）。
 * 均走前缀精确 allowlist，`/api/adm` 等一律拒绝（A01 不变）。 */
const SEAT_PATH_PREFIXES = [
  '/api/v1/seat/cs/',
  '/api/v1/passport/qr_login/',
  '/api/v1/seat/enterprise/conversations/',
  '/api/v1/seat/enterprise/organizations/',
] as const

/** 一次性 QR session_token 唯一允许进查询串的合同路径（status/subscribe）。 */
export const QR_SESSION_TOKEN_QUERY_PATHS = [
  '/api/v1/passport/qr_login/status',
  '/api/v1/passport/qr_login/subscribe',
] as const

const TOKEN_LIKE_QUERY_KEYS = [
  'session_token',
  'token',
  'access_token',
  'refresh_token',
  'visit_token',
  'jwt',
] as const

export type SeatFetchLike = (_input: string, _init?: RequestInit) => Promise<Response>

/**
 * 日志/错误消息脱敏：把查询串中的 token 类键值替换为 `***`。
 * 键名保留（排障需要），值永不出现。
 */
export function redactSeatUrl(url: string): string {
  return url.replace(/((?:^|[?&])(?:session_token|token|access_token|refresh_token|visit_token|jwt)=)[^&]*/gi, '$1***')
}

function assertRelativeApexPath(path: string): void {
  if (!path.startsWith('/')) {
    throw new SeatApiError('validation', 'seat api path must be relative to same origin')
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) {
    throw new SeatApiError('validation', 'seat api path must not be an absolute URL')
  }
}

/**
 * A01 域隔离门：路径必须落在 Seat 域前缀内；`/api/adm` 等一律拒绝。
 * 独立导出以便测试与 SeatAuthGuard 复用。
 */
export function assertSeatApiPath(path: string): void {
  assertRelativeApexPath(path)
  const allowed = SEAT_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))
  if (!allowed) {
    throw new SeatApiError('validation', `seat api path outside seat domain: ${redactSeatUrl(path)}`)
  }
}

/**
 * A03 查询串凭证门：token 类键只允许 session_token 出现在 QR
 * status/subscribe 合同路径上；其余一律抛错（不发请求）。
 */
export function assertSeatQueryContract(path: string, query: Record<string, string>): void {
  for (const key of Object.keys(query)) {
    if (!(TOKEN_LIKE_QUERY_KEYS as readonly string[]).includes(key)) continue
    const allowlisted =
      key === 'session_token' && (QR_SESSION_TOKEN_QUERY_PATHS as readonly string[]).includes(path)
    if (!allowlisted) {
      throw new SeatApiError('validation', `credential-like query key is not allowed: ${key}`)
    }
  }
}

type SeatRequestOptions = {
  method?: 'GET' | 'POST' | 'PUT'
  /** 值会被 encodeURIComponent；凭证键受 assertSeatQueryContract 管制。 */
  query?: Record<string, string>
  body?: unknown
  signal?: AbortSignal
}

/** V3-C04 direct：上传 grant——服务端 presign/renew 权威下发（S3-only：
 * api_byte/同源鉴权正文通道已退役）。只发 grant.headers 签名头；
 * Authorization/Cookie/Seat Bearer 绝不出 Seat 域到对象存储（请求捕获可证）。 */
type SeatUploadDescriptor = SeatUploadSessionDescriptor

/** CS-WEB-02：裸 PUT 上传选项（grant 权威下发的 url + 签名头）。 */
type SeatUploadPutOptions = {
  signal?: AbortSignal
  grant: SeatUploadDescriptor
}

/**
 * 平台响应信封 {code, msg, payload}（elib_response 约定）：
 * code===0 成功；非 0 按码位分类（HTTP 状态作 fallback）。
 */

function buildQuery(path: string, query: Record<string, string> | undefined): string {
  if (!query) return path
  const parts = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
  return parts.length > 0 ? `${path}?${parts.join('&')}` : path
}

function unwrapEnvelope(raw: unknown, httpStatus: number): unknown {
  if (!isRecord(raw)) {
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429 || httpStatus === 503) throw classifySeatError(httpStatus, null, `seat http error ${httpStatus}`)
    throw seatInvalidResponse('seat response is not a JSON object')
  }
  const code = typeof raw.code === 'number' ? raw.code : httpStatus
  const msg = nonEmptyString(raw.msg) ? raw.msg : `seat api error ${code}`
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429 || httpStatus === 503) throw classifySeatError(httpStatus, code, msg)
  if (raw.code === 0) {
    // 载荷允许对象或数组（elib_response:success/2 → map() | list()；列表端点
    // 如消息历史是裸数组载荷）。缺失/标量仍然 fail-closed。
    if (!isRecord(raw.payload) && !Array.isArray(raw.payload)) {
      throw seatInvalidResponse('seat response payload is missing or malformed')
    }
    return raw.payload
  }
  throw classifySeatError(httpStatus, code, msg)
}

export class SeatApiClient {
  private readonly baseUrl: string
  private readonly getToken: () => string | null
  private readonly fetchImpl: SeatFetchLike

  constructor(options: { baseUrl?: string; getToken?: () => string | null; fetchImpl?: SeatFetchLike } = {}) {
    this.baseUrl = options.baseUrl ?? SEAT_API_BASE
    this.getToken = options.getToken ?? (() => null)
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  }

  /**
   * 发起 Seat 域 JSON 请求并返回信封 payload（已做 TSID 精度保护）。
   * path 是相对 baseUrl 的路径（如 '/cs/me/seat-contexts'）；域隔离与
   * 查询串凭证 allowlist 都按拼接后的完整路径校验。
   * 抛 SeatApiError（分类见 errors.ts）。
   */
  async request<T = Record<string, unknown>>(path: string, options: SeatRequestOptions = {}): Promise<T> {
    const full = this.baseUrl + (path.startsWith('/cs/') || path.startsWith('/enterprise/') ? '/seat' : '') + path
    assertSeatApiPath(full)
    assertSeatQueryContract(full, options.query ?? {})
    const url = buildQuery(full, options.query)
    const headers: Record<string, string> = { Accept: 'application/json' }
    const token = this.getToken()
    if (token !== null) headers.Authorization = `Bearer ${token}`
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        // A01：Seat 域绝不携带（Admin）Cookie，也不接受 cookie 写入。
        credentials: 'omit',
        signal: options.signal,
      })
    } catch (error: unknown) {
      if (error instanceof SeatApiError) throw error
      throw seatNetworkError(error)
    }

    let raw: unknown
    try {
      raw = parseSeatJson(await response.text())
    } catch (error: unknown) {
      if (error instanceof SeatApiError) throw error
      if (!response.ok) throw classifySeatError(response.status, null, `seat http error ${response.status}`)
      throw seatInvalidResponse('seat response is not valid JSON')
    }
    const payload = unwrapEnvelope(raw, response.status)
    return payload as T
  }

  /**
   * V3 下载直连 + GAP-1 重签（B01 冻结 §1/§3 + B4 Garage 实桶探针证据）：
   * mint 闭包（ Seat 域授权载荷请求）→ S3 presigned GET 直连取回字节；
   * S3 任意 4xx（Garage 过期=400 "Date is too old"，非 AWS 403）→ 重新
   * mint 后重试一次，仍失败才冒泡；5xx/网络失败不重试。
   * 纪律（与 putUploadObject 同款）：
   * - credentials: 'omit'（Seat Bearer/Cookie 绝不出 Seat 域到对象存储）、
   *   redirect: 'error'、零 Authorization/业务头（共享 fetchS3Download 强制）；
   * - expires_at 先到先失效（本地预检，失效同样走重签）；
   * - 错误映射：expired/forbidden → 'forbidden'（复用现行最接近码位），
   *   HTTP 404 → 'not_found'，其余按 reason 分类；message 不含 URL/签名串；
   *   mint 信封 revoked/expired/forbidden 语义码原样冒泡（合同 §1）。
   * 调用方负责 ObjectURL 生命周期（预览/下载后 revoke）。
   */
  async downloadObject(mint: () => Promise<S3DownloadGrant>, signal?: AbortSignal): Promise<Blob> {
    let response: Response
    try {
      response = await fetchS3DownloadWithRemint(mint, { signal, fetchImpl: this.fetchImpl })
    } catch (error: unknown) {
      // mint 闭包抛出的 SeatApiError（信封 revoked/expired/forbidden 语义）
      // 原样冒泡（合同 §1），不降级为 network。
      if (error instanceof SeatApiError) throw error
      if (error instanceof S3DownloadError) throw seatDownloadError(error)
      throw seatNetworkError(error)
    }
    if (response.headers.get('content-type')?.includes('application/json')) {
      throw seatInvalidResponse('seat download returned JSON envelope')
    }
    try {
      return await response.blob()
    } catch (error: unknown) {
      if (error instanceof SeatApiError) throw error
      throw seatNetworkError(error)
    }
  }

  /**
   * CS-WEB-02/V3-C04 direct：裸 PUT 上传通道（grant.url 权威目标）。
   * 纪律（与 widget uploader 同款）：
   * - URL/签名头全部来自服务端 grant 权威下发，调用方传参必须逐字一致
   *   （grant.url !== url 即拒——防错配/降级重定向）；
   * - credentials: 'omit'（Admin Cookie 绝不出域）+ 零 Authorization
   *   （签名已在 required_headers，请求捕获可证无业务凭据发往 S3）；
   * - 非 2xx：优先读 JSON 信封 code（有则按码位分类），否则按 HTTP 状态；
   *   错误 message 不含 URL/响应体（存储引用不进日志）。
   */
  async putUploadObject(url: string, blob: Blob, options: SeatUploadPutOptions): Promise<void> {
    assertUploadTargetUrl(url)
    let grant: SeatUploadDescriptor
    try {
      grant = parseUploadDescriptor(options?.grant)
      assertS3UploadTarget(url)
    } catch (error: unknown) {
      if (error instanceof TypeError) throw error
      throw new SeatApiError('validation', 'seat upload grant or target invalid')
    }
    if (grant.url !== url) {
      // grant.url 是唯一权威目标：调用方传参必须逐字一致（防错配/降级重定向）。
      throw new SeatApiError('validation', 'seat upload target does not match granted url')
    }
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: 'PUT',
        body: blob,
        headers: grant.headers,
        // A01：（Admin）Cookie 绝不出 Seat 域。
        credentials: 'omit',
        redirect: 'error',
        signal: options.signal,
      })
    } catch (error: unknown) {
      if (error instanceof SeatApiError) throw error
      throw seatNetworkError(error)
    }
    if (!response.ok) {
      throw classifySeatError(response.status, await readEnvelopeCode(response), `seat upload http error ${response.status}`)
    }
  }
}

/** 裸 PUT 目标协议门：http(s) 绝对 URL 或同源相对路径；其余一律拒绝（不发请求）。 */
function assertUploadTargetUrl(url: string): void {
  if (url.startsWith('/')) {
    if (url.startsWith('//')) {
      throw new SeatApiError('validation', 'seat upload target must not be protocol-relative')
    }
    return
  }
  if (/^https?:\/\//i.test(url)) return
  throw new SeatApiError('validation', 'seat upload target must be an http(s) URL or a relative path')
}

/** S3 直连下载错误 → Seat 现行最接近码位（复用，不造第三套）：
 * expired/forbidden → forbidden（授权窗过期/ACL 已撤同责）；
 * HTTP 404 → not_found；invalid → invalid_response；network → network；
 * 其余 → server。message 不含 URL/签名串（S3DownloadError 已脱敏）。 */
function seatDownloadError(error: S3DownloadError): SeatApiError {
  const status = error.status
  if (error.reason === 'expired') {
    return new SeatApiError('forbidden', '存储授权窗口已过期，请重新下载', { status: 403, cause: error })
  }
  if (error.reason === 'forbidden') {
    return new SeatApiError('forbidden', error.message, { status: status ?? 403, cause: error })
  }
  if (error.reason === 'http' && status === 404) {
    return new SeatApiError('not_found', '附件不存在或已删除', { status, cause: error })
  }
  if (error.reason === 'network') {
    return seatNetworkError(error)
  }
  if (error.reason === 'invalid') {
    return seatInvalidResponse(error.message)
  }
  return new SeatApiError('server', error.message, { status, cause: error })
}

/** 错误体若携带 {code} 信封则提取码位（解析失败/非对象 → null，不猜）。 */
async function readEnvelopeCode(response: Response): Promise<number | null> {
  try {
    const raw = parseSeatJson(await response.text())
    return isRecord(raw) && typeof raw.code === 'number' ? raw.code : null
  } catch {
    return null
  }
}
