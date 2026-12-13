import { installAttachmentLocksShim } from '@/test/attachmentJournalFixture'
installAttachmentLocksShim()
import { uploadJournal } from '@/lib/attachmentUploadJournal'
import { blobSha256Hex, runAttachmentPipeline } from './uploader'
/**
 * FE-W01：Widget 控制器单元测试（宿主 IO 注入）。
 *
 * 覆盖验收点：
 * - FE-W01-A03 consent 拒绝链：拒绝 → 不建会话/不发消息/清 visit 恢复存储；
 * - FE-W01-A05 reload 恢复：同一 installation 短期匿名 subject 复用；
 *   吊销(401/403)/关闭 → 存储清理；
 * - postMessage：source 必须是 parent；首个可信消息锁定 origin，其后异源忽略；
 * - §3.6 SSE：信封消费、event_id 去重、resync.required 清游标全量权威刷新；
 *   visit token 不进 URL、不进存储。
 */
import { beforeEach, describe, expect, it } from 'bun:test'
beforeEach(() => {
  const rows = new Map<string, string>()
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://widget.example' } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => rows.set(key, value),
    removeItem: (key: string) => rows.delete(key),
    get length() { return rows.size }, key: (index: number) => [...rows.keys()][index] ?? null,
  } })
})
import { createWidgetController, type ControllerIo, type StreamHandle } from './controller'
import { WidgetApiClient, WidgetApiError } from './widgetApi'
import { subjectStorageKey, type StorageLike } from './visitStorage'
import type { SseEvent } from './eventStream'

type Recorded = { url: string; method: string; body: unknown; headers: Record<string, string> }

const WIDGET_ID = '72057594037928001'
const SCOPE_KEY = subjectStorageKey({ widgetId: WIDGET_ID })

/** V3 下载直连（B01 §3）：测试用 S3 presigned GET 目标（无 token 形状子串）。 */
const S3_DOWNLOAD_URL = 'https://s3.example.com/imboy/wgt/obj-x?X-Amz-Signature=sig-x'

/** PG30 门禁②：WAL 历史页桩（不变量 has_more === next < through）。 */
function walPage(rows: unknown[], nextAfterSeq: number, throughSeq: number, head: number): Record<string, unknown> {
  return { messages: rows, next_after_seq: nextAfterSeq, through_seq: throughSeq, head, has_more: nextAfterSeq < throughSeq }
}

/** PG30 门禁②：后端错误信封桩（HTTP 非 2xx + {code,msg,payload}）。 */
type FakeError = { status: number; msg: string; payload?: unknown }
const walError = (status: number, msg: string, payload: unknown = {}): FakeError => ({ status, msg, payload })
function isFakeError(value: unknown): value is FakeError {
  return typeof value === 'object' && value !== null && 'status' in value && 'msg' in value
}
const walRow = (id: string, seq: number, body: string): Record<string, unknown> => ({
  id, sender_type: 'business_identity', sender_contact_id: null, sender_business_identity_id: '72057594037928003',
  client_msg_id: null, body, created_at: 1789600000, assets: [], partition_seq: seq,
})

/** CS-WGT-01：历史消息行（含 CSX-01 冻结契约 assets 投影）。 */
const HISTORY_WITH_ASSETS = [
  {
    id: '72057594037927940',
    sender_type: 'business_identity',
    sender_contact_id: null,
    client_msg_id: null,
    body: '请看这张截图',
    created_at: '2026-09-16T00:00:00Z',
    assets: [
      { id: '72057594037928101', mime: 'image/png', size_bytes: 20480, file_name: '截图.png', status: 'active' },
      { id: '72057594037928102', mime: 'application/pdf', size_bytes: 1048576, file_name: '报表.pdf', status: 'active' },
    ],
  },
]

function memoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    dump: () => Object.fromEntries(map.entries()),
  }
}

function makeEnv(
  opts: {
    readForeground?: () => boolean
    consentVersion?: string
    messagesStatus?: number
    sessionsStatus?: string
    history?: unknown[]
    /** PG30 门禁②：history_mode=discover 的协商结果（缺省 canonical）。 */
    historyMode?: 'wal' | 'canonical'
    /** PG30 门禁②：after_seq 分页读的应答（页对象 = 200；FakeError = 错误信封）。 */
    walHistory?: (_params: URLSearchParams) => unknown
    /** PG30 门禁②：canonical 历史函数形（按 after_id 应答；返回 FakeError = 错误信封）。 */
    historyFn?: (_afterId: string | null) => unknown[] | FakeError
    /** PG30 门禁②：按请求注入错误信封（非 null 即 HTTP 错误）。 */
    routeError?: (_request: Recorded) => FakeError | null
    assetContentStatus?: number
    assetContentBody?: string
    responsePayload?: (_request: Recorded) => unknown
  } = {}
) {
  const requests: Recorded[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    let body: unknown = null
    if (typeof init?.body === 'string') body = JSON.parse(init.body)
    const request = { url, method, body, headers: (init?.headers ?? {}) as Record<string, string> }
    requests.push(request)
    let payload: unknown = {}
    let ok = true
    let status = 200
    let errorEnvelope: unknown = null
    if (method === 'POST' && url.includes('/bootstrap')) {
      payload = {
        installation_id: '72057594037928001',
        public_widget_id: WIDGET_ID,
        display_name: 'E2E 商城客服',
        consent_version: opts.consentVersion ?? '',
        branding: { display_name: 'E2E 商城客服', primary_color: '#2563eb' },
        contact_id: '72057594037928002',
        secret: 'visit-token-stub-DO-NOT-PERSIST',
        expires_at: 1789600000000,
        reused: false,
      }
    } else if (method === 'POST' && url.includes('/sessions') && !url.includes('/messages')) {
      payload = { session_id: '72057594037927936', status: 'queued' }
    } else if (method === 'GET' && url.startsWith('https://')) {
      // V3 下载直连第二跳（B01 §3）：S3 presigned GET 原始字节面（非信封）。
      return new Response(opts.assetContentBody ?? 'asset-bytes', {
        status: opts.assetContentStatus ?? 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    } else if (method === 'GET' && url.includes('/assets/') && url.includes('/content')) {
      // V3 下载直连 mint（60s 授权载荷信封；字节由第二跳 S3 GET 返回）。
      status = opts.assetContentStatus ?? 200
      if (status !== 200) {
        return new Response(JSON.stringify({ code: 1540, msg: 'asset_download_refused' }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({
        code: 0,
        msg: 'success',
        payload: { url: S3_DOWNLOAD_URL, expires_at: 1900000000, method: 'GET' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    } else if (method === 'GET' && url.includes('/sessions') && !url.includes('/messages')) {
      payload = [{ id: '72057594037927936', status: opts.sessionsStatus ?? 'active', version: 3 }]
    } else if (method === 'PATCH' && url.includes('/messages')) {
      const ids = (body as { message_ids: string[] }).message_ids
      payload = {session_id:'72057594037927936',highest_confirmed_id:ids[0],receipts:ids.map(id => ({message_id:id,read_at:'2026-10-11T01:00:00Z'}))}
    } else if (method === 'GET' && url.includes('/messages')) {
      if (opts.messagesStatus === 401) {
        ok = false
        status = 401
      } else {
        const params = new URL(url, 'http://localhost').searchParams
        if (params.get('history_mode') === 'discover') {
          const mode = opts.historyMode ?? 'canonical'
          payload = { history_mode: mode, cursor: mode === 'wal' ? 'after_seq' : 'after_id' }
        } else if (params.has('after_seq')) {
          const reply = opts.walHistory?.(params) ?? walPage([], 0, 0, 0)
          if (isFakeError(reply)) {
            ok = false
            status = reply.status
            errorEnvelope = { code: reply.status, msg: reply.msg, payload: reply.payload ?? {} }
          } else payload = reply
        } else if (opts.historyFn !== undefined) {
          const canonical = opts.historyFn(params.get('after_id'))
          if (isFakeError(canonical)) {
            ok = false
            status = canonical.status
            errorEnvelope = { code: canonical.status, msg: canonical.msg, payload: canonical.payload ?? {} }
          } else payload = canonical
        } else payload = opts.history ?? []
      }
    }
    const routed = opts.routeError?.(request) ?? null
    if (routed !== null) {
      ok = false
      status = routed.status
      errorEnvelope = { code: routed.status, msg: routed.msg, payload: routed.payload ?? {} }
    }
    const override = opts.responsePayload?.(request)
    if (override !== undefined) payload = override
    const respond = { ok, status, json: async () => errorEnvelope ?? { code: 0, msg: 'success', payload } }
    return respond as unknown as Response
  }) as typeof fetch
  return { requests, fetchImpl }
}

type Harness = ReturnType<typeof makeHarness>

function makeHarness(
  opts: {
    readForeground?: () => boolean
    consentVersion?: string
    messagesStatus?: number
    history?: unknown[]
    historyMode?: 'wal' | 'canonical'
    walHistory?: (_params: URLSearchParams) => unknown
    historyFn?: (_afterId: string | null) => unknown[] | FakeError
    routeError?: (_request: Recorded) => FakeError | null
    /** PG30 门禁②：WAL 轮询间隔；缺省 0 = 关闭（既有用例不受后台轮询影响）。 */
    historyPollMs?: number
    assetContentStatus?: number
    assetContentBody?: string
    responsePayload?: (_request: Recorded) => unknown
  } = {},
  injectedStorage?: StorageLike
) {
  const env = makeEnv(opts)
  const storage = injectedStorage ?? memoryStorage()
  const posted: Record<string, unknown>[] = []
  const rendered: string[] = []
  const downloads: Array<{ blob: Blob; fileName: string }> = []
  const objectUrls: string[] = []
  const revokedUrls: string[] = []
  const streams: Array<{ path: string; token: () => string; onEvent: (_e: SseEvent) => void; onStatus: (_s: string) => void; onRevoke: () => void }> = []
  /** 可见的坐席消息 id（readVisibility 替身）；refreshReadObservation 按它重新观察。 */
  const visible: string[] = []
  const io: ControllerIo = {
    render: (state) => rendered.push(state.phase),
    stopReadObservation: () => { visible.length = 0 },
    refreshReadObservation: () => { if (visible.length > 0) controller.observeVisibleAgentMessages([...visible]) },
    downloadFile: (blob, fileName) => void downloads.push({ blob, fileName }),
    postToHost: (message) => void posted.push(message),
  }
  let clock = 1_000_000
  let urlSeq = 0
  const streamFactory = (o: (typeof streams)[number]): StreamHandle => {
    streams.push(o)
    return { start: () => undefined, stop: () => undefined }
  }
  const api = new WidgetApiClient(env.fetchImpl)
  const controller = createWidgetController({
    api,
    storage,
    nowMs: () => (clock += 1000),
    newId: (() => {
      let n = 0
      return () => `gen-${(n += 1)}`
    })(),
    fetchImpl: env.fetchImpl,
    readForeground: opts.readForeground,
    historyPollMs: opts.historyPollMs ?? 0,
    createObjectUrl: () => {
      const url = `blob:stub-${(urlSeq += 1)}`
      objectUrls.push(url)
      return url
    },
    revokeObjectUrl: (url) => void revokedUrls.push(url),
    io,
    streamFactory,
  })
  const settle = async (rounds = 6): Promise<void> => {
    for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const hostContext = (origin = 'https://shop.example', sourceIsParent = true): void => {
    controller.handleHostMessage(
      origin,
      sourceIsParent,
      {
        source: 'imboy-cs-widget',
        type: 'host-context',
        widgetId: WIDGET_ID,
        locale: 'zh-CN',
        page: { origin, path: '/products' },
      },
    )
  }
  const envelopeFrame = (eventId: string, type: string, overrides: Record<string, unknown> = {}): SseEvent => ({
    id: eventId,
    event: 'message',
    data: JSON.stringify({
      event_id: eventId,
      type,
      organization_id: '1234567890123456789',
      workspace_id: '1234567890123456788',
      resource_type: 'message',
      resource_id: '72057594037927999',
      resource_version: 1,
      occurred_at: '2026-09-20T08:00:00Z',
      reason: 'created',
      ...overrides,
    }),
  })
  return { controller, api, env, storage, posted, rendered, streams, downloads, objectUrls, revokedUrls, settle, hostContext, envelopeFrame, visible }
}

async function reachConsent(harness: Harness): Promise<void> {
  harness.hostContext()
  await harness.settle()
}

async function reachChat(harness: Harness): Promise<void> {
  await reachConsent(harness)
  harness.controller.acceptConsent()
  await harness.settle()
}

describe('postMessage 校验（source + origin 锁定）', () => {
  it('source 非 parent 的消息一律忽略（不触发 bootstrap）', async () => {
    const h = makeHarness()
    h.hostContext('https://shop.example', false)
    await h.settle()
    expect(h.controller.currentTrustedOrigin()).toBeNull()
    expect(h.env.requests.some((r) => r.url.includes('/bootstrap'))).toBe(false)
  })

  it('首个可信消息锁定 origin；此后异源消息（含 host-context/panel）一律忽略', async () => {
    const h = makeHarness()
    h.hostContext('https://shop.example')
    await h.settle()
    expect(h.controller.currentTrustedOrigin()).toBe('https://shop.example')
    const callsBefore = h.env.requests.length
    // 异源：不触发新 bootstrap，也不改变面板可见性
    h.controller.handleHostMessage('https://evil.example', true, {
      source: 'imboy-cs-widget',
      type: 'host-context',
      widgetId: WIDGET_ID,
      locale: 'zh-CN',
      page: { origin: 'https://evil.example', path: '/' },
    })
    h.controller.handleHostMessage('https://evil.example', true, { source: 'imboy-cs-widget', type: 'panel', open: false })
    await h.settle()
    expect(h.env.requests.length).toBe(callsBefore)
    // 同源 panel：接受（posted 出现 unread 上报）
    h.controller.handleHostMessage('https://shop.example', true, { source: 'imboy-cs-widget', type: 'panel', open: false })
    expect(h.posted.some((m) => m.type === 'unread')).toBe(true)
  })
})

describe('consent 链（FE-W01-A03）', () => {
  it('拒绝链：不建会话、不发消息、visit 恢复存储被清理；拒绝后 sendMessage 无外呼', async () => {
    const h = makeHarness({ consentVersion: 'v1' })
    await reachConsent(h)
    expect(h.controller.currentState().phase).toBe('consent')
    // bootstrap 已发生（服务端已知 contact），但绝无 session/messages
    expect(h.env.requests.some((r) => r.url.includes('/sessions'))).toBe(false)
    h.controller.declineConsent()
    expect(h.controller.currentState().phase).toBe('notice-rejected')
    expect(h.storage.dump()[SCOPE_KEY]).toBeUndefined()
    const callsBefore = h.env.requests.length
    await h.controller.sendMessage('你好')
    await h.controller.sendAttachment(new Blob(['x'], { type: 'text/plain' }))
    await h.settle()
    expect(h.env.requests.length).toBe(callsBefore)
  })

  it('接受链：建会话 → 历史 → SSE 启动；subject 落盘为安装作用域键（不含 token/JWT）', async () => {
    const h = makeHarness({ consentVersion: 'v1' })
    await reachChat(h)
    expect(h.controller.currentState().phase).toBe('chat')
    expect(h.env.requests.some((r) => r.method === 'POST' && r.url.includes('/sessions'))).toBe(true)
    expect(h.streams).toHaveLength(1)
    expect(h.streams[0]?.path).not.toContain('visit-token-stub')
    expect(h.streams[0]?.token()).toBe('visit-token-stub-DO-NOT-PERSIST')
    const dump = h.storage.dump()
    const keys = Object.keys(dump)
    expect(keys).toEqual([SCOPE_KEY])
    expect(JSON.stringify(dump)).not.toContain('visit-token-stub')
    expect(JSON.stringify(dump)).not.toContain('eyJ')
  })
})

describe('reload 恢复与吊销/退出清理（FE-W01-A05）', () => {
  it('同一 installation 重开复用短期 subject（bootstrap body subject_id 一致；正文逐键无 org）', async () => {
    const h = makeHarness()
    await reachChat(h)
    const firstSubject = h.controller.currentSubjectId()
    expect(firstSubject.length).toBeGreaterThan(0)
    // bootstrap 正文逐键 = {public_widget_id, subject_id}：请求面绝不申报 org（合同 S3）
    const firstBootstrap = h.env.requests.find((r) => r.url.includes('/bootstrap'))?.body as Record<string, unknown>
    expect(Object.keys(firstBootstrap).sort()).toEqual(['public_widget_id', 'subject_id'])
    expect(firstBootstrap.public_widget_id).toBe(WIDGET_ID)
    expect(JSON.stringify(firstBootstrap)).not.toContain('organization')

    // 模拟同源 iframe 的 sessionStorage：第二轮控制器共享第一轮存储
    const h2 = makeHarness({}, h.storage)
    h2.hostContext()
    await h2.settle()
    expect(h2.controller.currentState().phase).toBe('chat')
    const bootstrapBody = h2.env.requests.find((r) => r.url.includes('/bootstrap'))?.body as { subject_id: string }
    expect(bootstrapBody.subject_id).toBe(firstSubject)
  })

  it('吊销（历史读面 401）→ visit 恢复存储清理 + error 状态上报', async () => {
    const h = makeHarness({ messagesStatus: 401 })
    h.hostContext()
    await h.settle()
    h.controller.acceptConsent()
    await h.settle()
    expect(h.storage.dump()[SCOPE_KEY]).toBeUndefined()
    expect(h.posted.some((m) => m.type === 'status' && m.state === 'error')).toBe(true)
  })

  it('退出（关闭聊天）→ 存储清理 + close 上报宿主', async () => {
    const h = makeHarness()
    await reachChat(h)
    expect(h.storage.dump()[SCOPE_KEY]).toBeDefined()
    h.controller.closeAndCleanup()
    expect(h.storage.dump()[SCOPE_KEY]).toBeUndefined()
    expect(h.posted.some((m) => m.type === 'close')).toBe(true)
  })
})

describe('§3.6 SSE 消费（去重 / resync / 权威刷新）', () => {
  it('resync.required → 游标清空全量刷新（无 after_id）+ 会话状态权威刷新', async () => {
    const h = makeHarness()
    await reachChat(h)
    const messageCalls = (): number => h.env.requests.filter((r) => r.url.includes('/messages')).length
    const before = messageCalls()
    await h.controller.handleSseFrame(h.envelopeFrame('e1', 'resync.required', { resource_type: 'session', resource_id: null }))
    await h.settle()
    const resyncCalls = h.env.requests.slice(before).filter((r) => r.url.includes('/messages'))
    expect(resyncCalls.length).toBeGreaterThan(0)
    expect(resyncCalls[0]?.url).not.toContain('after_id=')
    expect(h.env.requests.slice(before).some((r) => /\/sessions\?/.test(r.url))).toBe(true)
  })

  it('message.appended 触发权威刷新；重复 event_id 去重不重复刷新', async () => {
    const h = makeHarness()
    await reachChat(h)
    const messageCalls = (): number => h.env.requests.filter((r) => r.url.includes('/messages')).length
    const before = messageCalls()
    await h.controller.handleSseFrame(h.envelopeFrame('e2', 'message.appended'))
    await h.settle()
    expect(messageCalls()).toBe(before + 1)
    await h.controller.handleSseFrame(h.envelopeFrame('e2', 'message.appended'))
    await h.settle()
    expect(messageCalls()).toBe(before + 1)
  })

  it('同一轮询批次的多帧：读窗口用推进前游标，不得跳过中间消息（A03 实证丢帧回归）', async () => {
    const h = makeHarness()
    await reachChat(h)
    const before = h.env.requests.filter((r) => r.url.includes('/messages')).length
    // 服务端一个 poll 批次的两帧在同一同步循环派发：m2(id=…800)、m3(id=…801)。
    // EventStream 的 onEvent 是 fire-and-forget——不 await 前一帧，模拟真实
    // 同批派发；若先推进 lastCursor 再增量读，第一条帧的读窗口（after=m2）
    // 会永久跳过 m2。
    h.controller.handleSseFrame({ id: '72057594037927999', event: 'message', data: JSON.stringify({ id: '72057594037927999' }) })
    h.controller.handleSseFrame({ id: '72057594037928000', event: 'message', data: JSON.stringify({ id: '72057594037928000' }) })
    await h.settle()
    const batch = h.env.requests.slice(before).filter((r) => r.url.includes('/messages'))
    expect(batch.length).toBeGreaterThanOrEqual(2)
    // 每次增量读的 after 都必须小于第一条帧的消息 id——读窗口覆盖全部新消息
    // （无 after_id 的全量读同样满足覆盖语义，跳过）。
    for (const call of batch) {
      const after = new URL(call.url, 'http://localhost').searchParams.get('after_id')
      if (after !== null) expect(BigInt(after) < BigInt('72057594037927999')).toBe(true)
    }
  })

  it('widget 面兼容帧：state(closed) → 评分相位；message 帧触发历史刷新', async () => {
    const h = makeHarness()
    await reachChat(h)
    await h.controller.handleSseFrame({
      id: '72057594037927999',
      event: 'state',
      data: JSON.stringify({ resource: 'cs.session', session_id: '72057594037927936', status: 'closed' }),
    })
    expect(h.controller.currentState().phase).toBe('closed-rating')
    const before = h.env.requests.filter((r) => r.url.includes('/messages')).length
    await h.controller.handleSseFrame({ id: '72057594037928000', event: 'message', data: JSON.stringify({ id: '72057594037928000' }) })
    await h.settle()
    expect(h.env.requests.filter((r) => r.url.includes('/messages')).length).toBe(before + 1)
  })

  it('session.changed 信封 → 会话状态权威刷新（closed 后进入评分相位）', async () => {
    const h = makeHarness({ sessionsStatus: 'closed' })
    await reachChat(h)
    await h.controller.handleSseFrame(h.envelopeFrame('e3', 'session.changed', { resource_type: 'session', resource_id: '72057594037927936' }))
    await h.settle()
    expect(h.controller.currentState().phase).toBe('closed-rating')
  })
})

/** CS-WGT-01：历史附件与图片体验（断链修复——附件不再只活在乐观态）。 */
describe('历史附件投影与授权内容（CS-WGT-01）', () => {
  it('历史消息 assets 进入消息状态；SSE message.appended 重读后附件仍在（id 去重不重复）', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    const messages = h.controller.currentState().messages
    expect(messages).toHaveLength(1)
    const assets = messages[0]?.attachments
    expect(assets).toHaveLength(2)
    expect(assets?.[0]).toMatchObject({ assetId: '72057594037928101', name: '截图.png', mime: 'image/png', sizeBytes: 20480, state: 'linked' })
    expect(assets?.[1]).toMatchObject({ assetId: '72057594037928102', name: '报表.pdf', state: 'linked' })
    // SSE 补偿读（message.appended 触发权威刷新）：同 id 去重，附件仍在。
    await h.controller.handleSseFrame(h.envelopeFrame('e9', 'message.appended'))
    await h.settle()
    const after = h.controller.currentState().messages
    expect(after).toHaveLength(1)
    expect(after[0]?.attachments).toHaveLength(2)
  })

  it('纯文本历史消息（assets=[]）attachments 为空数组；状态 JSON 无 token/secret', async () => {
    const h = makeHarness({
      history: [{ id: '72057594037927941', sender_type: 'contact', sender_contact_id: '72057594037928002', client_msg_id: 'cm-9', body: '你好', created_at: '2026-09-16T00:00:00Z', assets: [] }],
    })
    await reachChat(h)
    const messages = h.controller.currentState().messages
    expect(messages[0]?.attachments).toEqual([])
    expect(JSON.stringify(h.controller.currentState())).not.toContain('visit-token-stub')
  })

  it('图片缩略自动水合：授权代理 GET /assets/:id/content（token 只走头；URL 零凭证）→ blob: URL', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    await h.settle(10)
    const contentCalls = h.env.requests.filter((r) => r.url.includes('/assets/72057594037928101/content'))
    expect(contentCalls.length).toBeGreaterThanOrEqual(1)
    const call = contentCalls[0]
    expect(call?.url).toContain('installation_id=72057594037928001')
    expect(call?.url.startsWith('/api/v1/cs/widget/sessions/72057594037927936/assets/')).toBe(true)
    expect(call?.headers['x-cs-visit-token']).toBe('visit-token-stub-DO-NOT-PERSIST')
    expect(call?.method).toBe('GET')
    const image = h.controller.currentState().messages[0]?.attachments[0]
    expect(image?.thumbnailUrl).toMatch(/^blob:stub-\d+$/)
    expect(image?.content).toBe('ready')
    // 非图片附件不预取（只有图片缩略走自动水合）
    expect(h.env.requests.some((r) => r.url.includes('/assets/72057594037928102/content'))).toBe(false)
    // 任何请求 URL 都不含 token 形状
    for (const request of h.env.requests) expect(/token/i.test(request.url)).toBe(false)
  })

  it('非图片附件下载：openAttachment → 授权 fetch → io.downloadFile 收到 blob+文件名（不经裸 URL）', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    await h.settle(10)
    const message = h.controller.currentState().messages[0]
    await h.controller.openAttachment(message?.key ?? '', '72057594037928102')
    await h.settle(4)
    expect(h.downloads).toHaveLength(1)
    expect(h.downloads[0]?.fileName).toBe('报表.pdf')
    expect(await h.downloads[0]?.blob.text()).toBe('asset-bytes')
    const pdf = h.controller.currentState().messages[0]?.attachments[1]
    expect(pdf?.content).toBe('ready')
    expect(h.env.requests.some((r) => r.url.includes('/assets/72057594037928102/content'))).toBe(true)
  })

  it('图片大图预览：openAttachment（缩略已就绪）→ preview 持 blob: URL；closePreview 清空', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    await h.settle(10)
    const message = h.controller.currentState().messages[0]
    await h.controller.openAttachment(message?.key ?? '', '72057594037928101')
    const preview = h.controller.currentState().preview
    expect(preview).not.toBeNull()
    expect(preview?.objectUrl).toMatch(/^blob:stub-\d+$/)
    expect(preview?.fileName).toBe('截图.png')
    expect(preview?.mime).toBe('image/png')
    h.controller.closePreview()
    expect(h.controller.currentState().preview).toBeNull()
  })

  it('附件内容 404 → content=error（fail-closed 不崩溃、不伪成功）', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS, assetContentStatus: 404 })
    await reachChat(h)
    await h.settle(10)
    const image = h.controller.currentState().messages[0]?.attachments[0]
    expect(image?.content).toBe('error')
    expect(image?.thumbnailUrl).toBeNull()
    expect(h.controller.currentState().phase).toBe('chat')
  })

  it('退出清理：closeAndCleanup 释放全部 blob: URL', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    await h.settle(10)
    expect(h.objectUrls.length).toBeGreaterThanOrEqual(1)
    h.controller.closeAndCleanup()
    expect(h.revokedUrls).toEqual(h.objectUrls)
  })

  it('G3：retryBootstrap 重置消息面前逐个 revoke 既有 blob: URL（teardown 前回收）', async () => {
    const h = makeHarness({ history: HISTORY_WITH_ASSETS })
    await reachChat(h)
    await h.settle(10)
    expect(h.objectUrls.length).toBeGreaterThanOrEqual(1)
    const beforeRetry = [...h.objectUrls]
    h.controller.retryBootstrap()
    await h.settle(10)
    // 重置前已把既有 URL 全量 revoke（时机前移，不再等 teardown）；
    // 重签后自愈产生的新 URL（缩略再水合）不算在内。
    expect(beforeRetry.length).toBeGreaterThanOrEqual(1)
    for (const url of beforeRetry) {
      expect(h.revokedUrls).toContain(url)
    }
  })
})

/** PG30 门禁②：历史路由协商 + WAL 分区序号续传 + 失败不推进游标 + 重连补读。 */
describe('PG30 门禁②：WAL 历史续传与自动恢复', () => {
  const messageRequests = (h: Harness): Recorded[] => h.env.requests.filter((r) => r.url.includes('/messages'))
  const param = (request: Recorded, key: string): string | null => new URL(request.url, 'http://localhost').searchParams.get(key)
  /** canonical 行桩；historyFn 语义 = 返回 after_id 之后的一页。 */
  const canonical = (rows: Record<string, unknown>[]): ((afterId: string | null) => unknown[]) => {
    return (afterId) => (afterId === null ? [...rows] : rows.filter((row) => BigInt(String(row.id)) > BigInt(afterId)))
  }
  const agentRow = (id: string, body: string): Record<string, unknown> => ({
    id, sender_type: 'business_identity', sender_contact_id: null, client_msg_id: null, body,
    created_at: '2026-12-13T12:00:00Z', assets: [],
  })
  const frame = (id: string): SseEvent => ({ id, event: 'message', data: JSON.stringify({ id }) })
  const ids = (h: Harness): Array<string | null> => h.controller.currentState().messages.map((m) => m.id)
  const bodies = (h: Harness): string[] => h.controller.currentState().messages.map((m) => m.body)
  const A = '72057594037927940'
  const B = '72057594037927942'
  const C = '72057594037927943'
  /** WAL 消息 id：按时间序落在 A 与 B 之间（TSID 单调，canonical after_id 游标可续）。 */
  const W = '72057594037927941'

  it('canonical 会话：首次同步先 discover（只带 installation_id + history_mode），之后只按 after_id 增量读', async () => {
    const h = makeHarness({ history: [agentRow(A, '一')] })
    await reachChat(h)
    const calls = messageRequests(h)
    expect(calls.map((r) => param(r, 'history_mode'))).toEqual(['discover', null])
    const discover = new URL(calls[0]!.url, 'http://localhost').searchParams
    expect([...discover.keys()].sort()).toEqual(['history_mode', 'installation_id'])
    const before = calls.length
    await h.controller.handleSseFrame(h.envelopeFrame('w1', 'message.appended'))
    await h.settle()
    expect(messageRequests(h).length).toBe(before + 1)
    expect(param(messageRequests(h).at(-1)!, 'after_id')).toBe(A)
    h.controller.closeAndCleanup()
  })

  it('WAL 会话：discover=wal → after_seq 逐页续传到最新，页成功派发后游标才前进', async () => {
    let page = 0
    const h = makeHarness({
      historyMode: 'wal',
      walHistory: (params) => {
        expect(params.get('limit')).toBe('64')
        page += 1
        if (page === 1) return walPage([walRow(A, 1, '甲'), walRow(B, 2, '乙')], 2, 5, 9)
        return walPage([walRow(C, 3, '丙'), walRow('72057594037927944', 4, '丁'), walRow('72057594037927945', 5, '戊')], 5, 5, 9)
      },
    })
    await reachChat(h)
    expect(messageRequests(h).map((r) => param(r, 'after_seq'))).toEqual([null, '0', '2'])
    expect(messageRequests(h).every((r) => param(r, 'after_id') === null)).toBe(true)
    expect(bodies(h)).toEqual(['甲', '乙', '丙', '丁', '戊'])
    h.controller.closeAndCleanup()
  })

  it('读失败不推进游标（修复项）：读 503 后游标不跳到帧的消息 id，下一帧仍从同一读窗口读回', async () => {
    let down = true
    const rows: Record<string, unknown>[] = [agentRow(A, '一')]
    const h = makeHarness({
      historyFn: canonical(rows),
      routeError: (request) => down && request.url.includes(`after_id=${A}`) ? walError(503, 'cs_journal_unavailable') : null,
    })
    await reachChat(h)
    expect(ids(h)).toEqual([A])
    rows.push(agentRow(B, '二'))
    await h.controller.handleSseFrame(frame('72057594037927999'))
    await h.settle()
    // 读失败：帧 id（…999）不得成为游标。
    down = false
    await h.controller.handleSseFrame(frame('72057594037927999'))
    await h.settle()
    const reads = messageRequests(h).filter((r) => param(r, 'after_id') !== null).map((r) => param(r, 'after_id'))
    expect(reads).toEqual([A, A])
    expect(ids(h)).toEqual([A, B])
    h.controller.closeAndCleanup()
  })

  it('游标只随读回的行推进：帧 id 不得把游标推到未读消息之后（单页截断不丢消息）', async () => {
    const h = makeHarness({ historyFn: canonical([agentRow(A, '一'), agentRow(B, '二')]) })
    await reachChat(h)
    expect(ids(h)).toEqual([A, B])
    // 帧 id = C（历史里尚不存在）；读回空页 → 游标停在 B。
    await h.controller.handleSseFrame(frame(C))
    await h.settle()
    expect(param(messageRequests(h).at(-1)!, 'after_id')).toBe(B)
    h.controller.closeAndCleanup()
  })

  it('WAL 页中途 503：walCursor 停在上一成功页，后续同步从该序号续读（不跳页）', async () => {
    let failSecond = true
    const h = makeHarness({
      historyMode: 'wal',
      walHistory: (params) => {
        if (params.get('after_seq') === '0') return walPage([walRow(A, 1, '甲')], 1, 3, 3)
        if (failSecond) return walError(503, 'cs_journal_unavailable')
        return walPage([walRow(B, 2, '乙'), walRow(C, 3, '丙')], 3, 3, 3)
      },
    })
    await reachChat(h)
    expect(bodies(h)).toEqual(['甲'])
    failSecond = false
    await h.controller.handleSseFrame(h.envelopeFrame('w2', 'message.appended'))
    await h.settle()
    expect(messageRequests(h).map((r) => param(r, 'after_seq'))).toEqual([null, '0', '1', '1'])
    expect(bodies(h)).toEqual(['甲', '乙', '丙'])
    h.controller.closeAndCleanup()
  })

  it('路由切换 canonical → wal：after_id 读被 invalid_param.after_seq 拒 → 重新协商 → 按 after_seq 续读', async () => {
    let mode: 'wal' | 'canonical' = 'canonical'
    const h = makeHarness({
      get historyMode() { return mode },
      historyFn: () => (mode === 'wal' ? walError(400, 'invalid_param.after_seq') : []),
      walHistory: () => walPage([walRow(A, 1, 'WAL 消息')], 1, 1, 1),
    })
    await reachChat(h)
    mode = 'wal'
    const before = messageRequests(h).length
    await h.controller.handleSseFrame(h.envelopeFrame('w3', 'message.appended'))
    await h.settle()
    const tail = messageRequests(h).slice(before)
    expect(tail.map((r) => [param(r, 'after_id') !== null, param(r, 'history_mode'), param(r, 'after_seq')])).toEqual([
      [false, null, null],   // 全量 after_id 读（游标 0）→ 400
      [false, 'discover', null],
      [false, null, '0'],
    ])
    expect(bodies(h)).toEqual(['WAL 消息'])
    h.controller.closeAndCleanup()
  })

  it('路由切换 wal → canonical：after_seq 读被拒 → 重新协商 → 按 after_id（已读最大 id）续读', async () => {
    let mode: 'wal' | 'canonical' = 'wal'
    const h = makeHarness({
      get historyMode() { return mode },
      historyFn: canonical([agentRow(A, '一'), agentRow(B, '二')]),
      walHistory: (params) => (params.get('after_seq') === '0'
        ? walPage([walRow(W, 1, 'WAL 消息')], 1, 1, 1)
        : walError(400, 'invalid_param.after_seq')),
    })
    await reachChat(h)
    expect(bodies(h)).toEqual(['WAL 消息'])
    mode = 'canonical'
    const before = messageRequests(h).length
    await h.controller.handleSseFrame(h.envelopeFrame('w3b', 'message.appended'))
    await h.settle()
    const tail = messageRequests(h).slice(before)
    expect(tail.map((r) => [param(r, 'history_mode'), param(r, 'after_seq'), param(r, 'after_id')])).toEqual([
      [null, '1', null],
      ['discover', null, null],
      [null, null, W],
    ])
    // A 早于 WAL 认领、从未经 canonical 读回属既有语义之外；此处断言：WAL 消息不丢、
    // 其后到达的 B 被续读。
    expect(bodies(h)).toEqual(['WAL 消息', '二'])
    h.controller.closeAndCleanup()
  })

  it('409 cs_history_recovery_required：已回收窗口改读 history_mode=recover（PG 权威投影），补齐后从回收点续读 WAL', async () => {
    const calls: string[] = []
    const h = makeHarness({
      historyMode: 'wal',
      walHistory: (params) => {
        calls.push(`${params.get('history_mode') ?? 'wal'}:${params.get('after_seq')}:${params.get('through_seq')}`)
        if (params.get('history_mode') === 'recover') {
          expect(params.get('after_seq')).toBe('0')
          return {
            messages: [walRow(A, 1, '已落库')],
            tombstones: [{ id: B, partition_seq: 2, status: 'hidden' }],
            next_after_seq: 2, through_seq: 2, has_more: false,
          }
        }
        if (params.get('after_seq') === '0') return walError(409, 'cs_history_recovery_required', { reclaimed_through_seq: '2' })
        return walPage([walRow(C, 3, '仍在 WAL')], 3, 3, 3)
      },
    })
    await reachChat(h)
    expect(calls).toEqual(['wal:0:null', 'recover:0:2', 'wal:2:null'])
    // 墓碑行（已隐藏，从未展示）不得渲染。
    expect(bodies(h)).toEqual(['已落库', '仍在 WAL'])
    h.controller.closeAndCleanup()
  })

  it('recover 窗口未落库（cs_history_recovery_incomplete）：WAL 游标停在回收点之前，不越过缺口', async () => {
    let attempt = 0
    const h = makeHarness({
      historyMode: 'wal',
      walHistory: (params) => {
        if (params.get('history_mode') === 'recover') {
          attempt += 1
          return attempt === 1
            ? walError(409, 'cs_history_recovery_incomplete', { first_unresolved_seq: '1' })
            : { messages: [walRow(A, 1, '已落库')], tombstones: [], next_after_seq: 2, through_seq: 2, has_more: false }
        }
        if (params.get('after_seq') === '0') return walError(409, 'cs_history_recovery_required', { reclaimed_through_seq: '2' })
        return walPage([walRow(C, 3, '仍在 WAL')], 3, 3, 3)
      },
    })
    await reachChat(h)
    expect(bodies(h)).toEqual([])
    await h.controller.handleSseFrame(h.envelopeFrame('w4', 'message.appended'))
    await h.settle()
    expect(bodies(h)).toEqual(['已落库', '仍在 WAL'])
    const afterSeqs = messageRequests(h).filter((r) => param(r, 'history_mode') !== 'discover')
      .map((r) => `${param(r, 'history_mode') ?? 'wal'}:${param(r, 'after_seq')}`)
    expect(afterSeqs).toEqual(['wal:0', 'recover:0', 'wal:0', 'recover:0', 'wal:2'])
    h.controller.closeAndCleanup()
  })

  it('fail-closed：页不变量被破坏 / 行形状非法 / gap_unverified → 整页拒收，游标不动、不渲染半页', async () => {
    const badPages: unknown[] = [
      { ...walPage([walRow(A, 1, '半页')], 1, 3, 3), has_more: false },
      { ...walPage([walRow(A, 1, '越界')], 3, 3, 2) },
      { ...walPage([walRow(A, 1, '倒退')], 4, 3, 9) },
      { ...walPage([{ id: '', sender_type: 'business_identity', body: '无 id' }], 1, 1, 1) },
      walError(409, 'cs_history_gap_unverified'),
    ]
    for (const bad of badPages) {
      let first = true
      const h = makeHarness({
        historyMode: 'wal',
        walHistory: () => {
          if (first) { first = false; return bad }
          return walPage([walRow(C, 1, '重读成功')], 1, 1, 1)
        },
      })
      await reachChat(h)
      expect(h.controller.currentState().phase).toBe('chat')
      expect(bodies(h)).toEqual([])
      await h.controller.handleSseFrame(h.envelopeFrame('w5', 'message.appended'))
      await h.settle()
      expect(messageRequests(h).map((r) => param(r, 'after_seq'))).toEqual([null, '0', '0'])
      expect(bodies(h)).toEqual(['重读成功'])
      h.controller.closeAndCleanup()
    }
  })

  it('discover 不可用：旧后端 400 → 固定 canonical 不再协商；5xx → 本次按 canonical 读、下次同步重新协商', async () => {
    // 旧后端（不认识 history_mode）：400 族。
    let legacy = true
    const h = makeHarness({
      routeError: (request) => (legacy && request.url.includes('history_mode=discover') ? walError(400, 'invalid_param.history_mode') : null),
      history: [agentRow(A, '一')],
    })
    await reachChat(h)
    expect(ids(h)).toEqual([A])
    legacy = false
    await h.controller.handleSseFrame(h.envelopeFrame('w6', 'message.appended'))
    await h.settle()
    expect(param(messageRequests(h).at(-1)!, 'history_mode')).toBeNull()
    h.controller.closeAndCleanup()
    // 网关 5xx：协商失败不挡历史读；下次同步重新协商。
    let discoverDown = true
    const g = makeHarness({
      historyMode: 'wal',
      walHistory: () => walPage([walRow(B, 1, 'WAL 消息')], 1, 1, 1),
      history: [agentRow(A, '一')],
      routeError: (request) => (discoverDown && request.url.includes('history_mode=discover') ? walError(503, 'cs_journal_unavailable') : null),
    })
    await reachChat(g)
    expect(ids(g)).toEqual([A])
    discoverDown = false
    await g.controller.handleSseFrame(g.envelopeFrame('w7', 'message.appended'))
    await g.settle()
    const tail = messageRequests(g).slice(-2)
    expect(tail.map((r) => [param(r, 'history_mode'), param(r, 'after_seq')])).toEqual([['discover', null], [null, '0']])
    expect(bodies(g)).toEqual(['一', 'WAL 消息'])
    g.controller.closeAndCleanup()
  })

  it('重协商后仍 invalid_param.after_seq：按失败处理（不吞成成功），下次同步继续重协商重读', async () => {
    const h = makeHarness({ historyFn: () => walError(400, 'invalid_param.after_seq') })
    await reachChat(h)
    expect(h.controller.currentState().phase).toBe('chat')
    // 首次同步：discover → after_id 读被拒 → 重协商 → 再被拒（共 4 次请求）。
    expect(messageRequests(h).map((r) => param(r, 'history_mode'))).toEqual(['discover', null, 'discover', null])
    const before = messageRequests(h).length
    await h.controller.handleSseFrame(h.envelopeFrame('w8', 'message.appended'))
    await h.settle()
    expect(messageRequests(h).length).toBe(before + 4)
    h.controller.closeAndCleanup()
  })

  it('重连自动补读：reconnecting/offline → online 后重新协商路由并从已确认游标续读；首次 online 不补读', async () => {
    const rows: Record<string, unknown>[] = [agentRow(A, '一')]
    const h = makeHarness({ historyFn: canonical(rows) })
    await reachChat(h)
    expect(ids(h)).toEqual([A])
    // 断线期间到达的新消息（无 SSE 帧提示）。
    rows.push(agentRow(B, '断线期间到达'))
    const stream = h.streams[0]!
    const before = messageRequests(h).length
    stream.onStatus('connecting')
    stream.onStatus('online')
    await h.settle()
    expect(messageRequests(h).length).toBe(before)
    stream.onStatus('reconnecting')
    stream.onStatus('offline')
    await h.settle()
    expect(messageRequests(h).length).toBe(before)
    stream.onStatus('online')
    await h.settle()
    const tail = messageRequests(h).slice(before)
    expect(tail.map((r) => [param(r, 'history_mode'), param(r, 'after_id')])).toEqual([['discover', null], [null, A]])
    expect(ids(h)).toEqual([A, B])
    h.controller.closeAndCleanup()
  })

  it('WAL 路由轮询：SSE 无 message 帧也按 historyPollMs 周期续读 after_seq', async () => {
    let head = 0
    const h = makeHarness({
      historyMode: 'wal',
      historyPollMs: 5,
      walHistory: (params) => {
        const after = Number(params.get('after_seq'))
        if (after < 2) {
          head = after + 1
          return walPage([walRow(`7205759403792794${head}`, head, `第${head}条`)], head, head, head)
        }
        return walPage([], after, after, after)
      },
    })
    await reachChat(h)
    for (let round = 0; round < 40 && bodies(h).length < 2; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(bodies(h)).toEqual(['第1条', '第2条'])
    // 关闭后轮询停止。
    h.controller.closeAndCleanup()
    const count = messageRequests(h).length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(messageRequests(h).length).toBe(count)
  })

  it('首个历史读瞬态失败（503）不进入错误页：仍进入聊天并启动事件流，游标不动、后续自动补读', async () => {
    let down = true
    const h = makeHarness({
      history: [agentRow(A, '恢复后读到')],
      routeError: (request) => (down && request.method === 'GET' && request.url.includes('/messages') ? walError(503, 'cs_journal_unavailable') : null),
    })
    await reachChat(h)
    expect(h.controller.currentState().phase).toBe('chat')
    expect(h.streams).toHaveLength(1)
    expect(bodies(h)).toEqual([])
    down = false
    await h.controller.handleSseFrame(frame('72057594037927999'))
    await h.settle()
    expect(ids(h)).toEqual([A])
    h.controller.closeAndCleanup()
  })

  it('显式阅读 ACK 自动补发：停库期间 PATCH 503 的已读回执，在重连补读成功后重新观察并补发', async () => {
    let down = true
    const h = makeHarness({
      readForeground: () => true,
      history: [agentRow(A, '坐席消息')],
      routeError: (request) => (down && request.method === 'PATCH' ? walError(503, 'cs_pg_unavailable') : null),
    })
    await reachChat(h)
    h.visible.push(A)
    h.controller.observeVisibleAgentMessages([A])
    await h.settle()
    const patches = (): Recorded[] => h.env.requests.filter((r) => r.method === 'PATCH')
    expect(patches()).toHaveLength(1)
    // 停库期间无新可见性事件：不会自发重试。
    await h.settle()
    expect(patches()).toHaveLength(1)
    down = false
    const stream = h.streams[0]!
    stream.onStatus('reconnecting')
    stream.onStatus('online')
    await h.settle()
    expect(patches()).toHaveLength(2)
    expect(patches()[1]?.body).toEqual({ installation_id: '72057594037928001', message_ids: [A] })
    h.controller.closeAndCleanup()
  })
})

it('SSE credential rejection clears visit recovery state and reports error', async () => {
  const h = makeHarness()
  await reachChat(h)
  expect(h.storage.dump()[SCOPE_KEY]).toBeDefined()
  h.streams[0]!.onRevoke()
  expect(h.storage.dump()[SCOPE_KEY]).toBeUndefined()
  expect(h.posted.some((m) => m.type === 'status' && m.state === 'error')).toBe(true)
  h.controller.closeAndCleanup()
})

it('new bootstrap invalidates old session before restoring chat', async () => {
  const h = makeHarness(); h.hostContext(); await h.settle()
  expect(h.controller.currentState().session).not.toBeNull()
  h.controller.retryBootstrap()
  expect(h.controller.currentState().session).toBeNull()
  await h.settle()
  expect(h.env.requests.filter(r => r.method === 'POST' && r.url.endsWith('/sessions')).length).toBe(2)
})

it('history and SSE do not confirm; observed agent ids need focus, panel and live credential', async () => {
  let foreground = false
  const h = makeHarness({readForeground: () => foreground,history:[
    {id:'72057594037927941',sender_type:'business_identity',body:'客服😀',assets:[]},
    {id:'72057594037927942',sender_type:'contact',body:'访客',assets:[]},
  ]})
  h.hostContext(); await h.settle()
  const patches = () => h.env.requests.filter(r => r.method === 'PATCH')
  expect(patches()).toEqual([])
  h.controller.observeVisibleAgentMessages(['72057594037927941']); await h.settle(); expect(patches()).toEqual([])
  foreground = true; h.controller.setPanelOpen(false)
  h.controller.observeVisibleAgentMessages(['72057594037927941']); await h.settle(); expect(patches()).toEqual([])
  h.controller.setPanelOpen(true)
  h.controller.observeVisibleAgentMessages(['72057594037927941','72057594037927942','999']); await h.settle()
  expect(patches().map(r => r.body)).toEqual([{installation_id:'72057594037928001',message_ids:['72057594037927941']}])
  h.controller.closeAndCleanup()
  h.controller.observeVisibleAgentMessages(['72057594037927941']); await h.settle(); expect(patches().length).toBe(1)
})

it('image modal occludes otherwise visible agent bubbles until closed and freshly observed', async () => {
  const history = HISTORY_WITH_ASSETS.map(row => ({...row,sender_type:'business_identity'}))
  const h = makeHarness({history,readForeground: () => true})
  await reachChat(h); await h.settle(10)
  const message = h.controller.currentState().messages[0]!
  await h.controller.openAttachment(message.key, '72057594037928101')
  expect(h.controller.currentState().preview).not.toBeNull()
  h.controller.observeVisibleAgentMessages([message.id!]); await h.settle()
  expect(h.env.requests.filter(r => r.method === 'PATCH')).toHaveLength(0)
  h.controller.closePreview(); await h.settle()
  expect(h.env.requests.filter(r => r.method === 'PATCH')).toHaveLength(0)
  h.controller.observeVisibleAgentMessages([message.id!]); await h.settle()
  expect(h.env.requests.filter(r => r.method === 'PATCH')).toHaveLength(1)
})

it('old session history and stopped stream cannot populate a newly bootstrapped session', async () => {
  const h = makeHarness({readForeground:()=>true}); await reachChat(h)
  let resolveHistory!: (_rows: Awaited<ReturnType<WidgetApiClient['listMessages']>>) => void
  const original = h.api.listMessages.bind(h.api)
  let pending = true
  h.api.listMessages = (...args) => pending ? (pending = false, new Promise(resolve=>{resolveHistory=resolve})) : original(...args)
  const old = h.controller.handleSseFrame(h.envelopeFrame('old-history','message.appended'))
  const oldStream = h.streams[0]!
  h.controller.retryBootstrap(); await h.settle()
  resolveHistory([{id:'10',senderType:'business_identity',senderContactId:null,clientMsgId:null,body:'old-session',createdAt:null,assets:[]}])
  await old
  expect(h.controller.currentState().messages).toEqual([])
  oldStream.onStatus('offline'); expect(h.controller.currentState().connection).not.toBe('offline')
  h.controller.observeVisibleAgentMessages(['10']); await h.settle()
  expect(h.env.requests.filter(r=>r.method==='PATCH')).toEqual([])
})


it('revoked credential removes writable chat and requires explicit re-entry', async () => {
  const h = makeHarness(); await reachChat(h)
  h.streams[0]!.onRevoke()
  expect(h.controller.currentState().phase).toBe('error')
  expect(h.controller.currentState().session).toBeNull()
  expect(h.controller.currentState().errorMessage).toContain('重新接入')
  const before = h.env.requests.length
  await h.controller.sendMessage('must not send')
  await h.controller.retryMessage('anything')
  expect(h.env.requests.length).toBe(before)
})

it('closing controller removes write authority until explicit bootstrap', async () => {
  const h = makeHarness(); await reachChat(h)
  h.controller.closeAndCleanup()
  const before = h.env.requests.length
  await h.controller.sendMessage('closed')
  expect(h.env.requests.length).toBe(before)
  expect(h.controller.currentState().session).toBeNull()
})

for (const outcome of ['success', '401']) {
  it('old text ' + outcome + ' cannot mutate new session or revoke new credential', async () => {
    const h = makeHarness(); await reachChat(h)
    let resolve!: (_value: Awaited<ReturnType<WidgetApiClient['sendMessage']>>) => void
    let reject!: (_error: Error) => void
    h.api.sendMessage = () => new Promise((yes, no) => { resolve = yes; reject = no })
    const old = h.controller.sendMessage('old text')
    h.controller.retryBootstrap(); await h.settle()
    if (outcome === 'success') resolve({ id: '99', senderType: 'contact', senderContactId: null, clientMsgId: 'old', body: 'old', createdAt: null, assets: [] }); else reject(new WidgetApiError('old', 401))
    await old
    expect(h.controller.currentState().phase).toBe('chat')
    expect(h.controller.currentState().messages).toEqual([])
    expect(h.api.currentToken()).not.toBeNull()
  })
}


it('old attachment presign cannot PUT or confirm after re-entry', async () => {
  const h = makeHarness(); await reachChat(h)
  let resolve!: (_value: Awaited<ReturnType<WidgetApiClient['registerAttachment']>>) => void
  h.api.registerAttachment = () => new Promise(yes => { resolve = yes })
  const old = h.controller.sendAttachment(new File(['x'], 'x.pdf'))
  await h.settle()
  h.controller.retryBootstrap(); await h.settle()
  const count = h.env.requests.length
  const restoredBeforeLateResponse = h.controller.currentState().messages
  resolve({ objectKey: 'eb/1/2/20260101/c0001.bin', sessionState: 'registered' as const, directState: 'GRANTED', attemptId: 1, grant: { kind: 's3_put' as const, method: 'PUT' as const, url: 'https://store.example/imboy/owned', headers: { 'x-amz-checksum-sha256': 'A'.repeat(43) + '=' }, expiresIn: 900 }, sessionDeadline: null, stateConfirmed: false })
  await old
  expect(h.env.requests.length).toBe(count)
  expect(h.controller.currentState().messages).toEqual(restoredBeforeLateResponse)
  expect(restoredBeforeLateResponse.every((message) => message.attachment?.state === 'failed')).toBe(true)
})

it('old rating lookup cannot submit against a newly bootstrapped session', async () => {
  const h = makeHarness(); await reachChat(h)
  let resolve!: (_value: Awaited<ReturnType<WidgetApiClient['listSessions']>>) => void
  h.api.listSessions = () => new Promise(yes => { resolve = yes })
  const oldSession = h.controller.currentState().session!
  const old = h.controller.submitRating(5)
  h.controller.retryBootstrap(); await h.settle()
  resolve([{ ...oldSession, version: 8 }])
  await old
  expect(h.env.requests.filter(r => r.url.endsWith('/rating'))).toEqual([])
  expect(h.controller.currentState().phase).toBe('chat')
})


it('current attachment credential refusal revokes authority without automatic resend', async () => {
  const h = makeHarness(); await reachChat(h)
  h.api.registerAttachment = async () => { throw new WidgetApiError('refused', 403) }
  await h.controller.sendAttachment(new File(['x'], 'x.pdf'))
  expect(h.controller.currentState().phase).toBe('error')
  expect(h.api.currentToken()).toBeNull()
})


it('rating remains retryable until the server confirms success', async () => {
  const h = makeHarness({ sessionsStatus: 'closed' }); await reachChat(h)
  await h.controller.handleSseFrame(h.envelopeFrame('close-rating', 'session.changed'))
  expect(h.controller.currentState().phase).toBe('closed-rating')
  h.api.submitRating = async () => { throw new WidgetApiError('temporary', 500) }
  await h.controller.submitRating(5)
  expect(h.controller.currentState().phase).toBe('closed-rating')
  expect(h.controller.currentState().ratingScore).toBeNull()
  h.api.submitRating = async () => {}
  await h.controller.submitRating(5)
  expect(h.controller.currentState().phase).toBe('rated')
})


for (const stale of [false, true]) {
  it('rating lookup 401 ' + (stale ? 'cannot revoke a new lifecycle' : 'revokes current authority'), async () => {
    const h = makeHarness(); await reachChat(h)
    let reject!: (_error: Error) => void
    h.api.listSessions = () => new Promise((_resolve, no) => { reject = no })
    const pending = h.controller.submitRating(5)
    if (stale) { h.controller.retryBootstrap(); await h.settle() }
    reject(new WidgetApiError('lookup refused', 401))
    await pending
    expect(h.controller.currentState().phase).toBe(stale ? 'chat' : 'error')
    if (stale) expect(h.api.currentToken()).not.toBeNull()
    else { expect(h.api.currentToken()).toBeNull(); expect(h.controller.currentState().session).toBeNull() }
    expect(h.env.requests.filter(r => r.url.endsWith('/rating'))).toEqual([])
  })
}


it('session closing during presign stops the next attachment write', async () => {
  const h = makeHarness({ sessionsStatus: 'closed' }); await reachChat(h)
  let resolve!: (_value: Awaited<ReturnType<WidgetApiClient['registerAttachment']>>) => void
  h.api.registerAttachment = () => new Promise(yes => { resolve = yes })
  const pending = h.controller.sendAttachment(new File(['x'], 'x.pdf'))
  await h.settle()
  await h.controller.handleSseFrame(h.envelopeFrame('closed-during-upload', 'session.changed'))
  expect(h.controller.currentState().phase).toBe('closed-rating')
  const count = h.env.requests.length
  resolve({ objectKey: 'eb/1/2/20260101/c0001.bin', sessionState: 'registered' as const, directState: 'GRANTED', attemptId: 1, grant: { kind: 's3_put' as const, method: 'PUT' as const, url: 'https://store.example/imboy/owned', headers: { 'x-amz-checksum-sha256': 'A'.repeat(43) + '=' }, expiresIn: 900 }, sessionDeadline: null, stateConfirmed: false })
  await pending
  expect(h.env.requests.length).toBe(count)
  expect(h.controller.currentState().messages[0]?.status).not.toBe('sent')
})


it('refresh enumerates only current visitor tasks; confirmed recovery queries without re-publish', async () => {
  const id = '12345678-1234-4234-8234-123456789abc'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: id, clientMsgId: 'restored-message', assetId: '8100000000000000001',
    phase: 'confirmed', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness(); await reachChat(h)
  const message = h.controller.currentState().messages.find((row) => row.clientMsgId === 'restored-message')
  expect(message?.attachment?.state).toBe('failed')
  h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
  const before = h.env.requests.length
  await h.controller.retryMessage(message!.key)
  expect(h.env.requests.slice(before).filter((request) => request.method === 'POST')).toEqual([])
  expect(journal.load('restored-message')).not.toBeNull()
  expect(h.controller.currentState().messages.find((row) => row.clientMsgId === 'restored-message')?.status).toBe('failed')
})

it('restored widget upload re-selection rejects different bytes before network', async () => {
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId: 'restored-bytes', assetId: null, objectKey: null,
    phase: 'intent', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness(); await reachChat(h)
  const before = h.env.requests.length
  await h.controller.recoverAttachment('local-restored-bytes', new File(['abc'], 'original.txt', { type: 'text/plain' }))
  expect(h.env.requests.length).toBe(before)
  expect(h.controller.currentState().messages.find((row) => row.clientMsgId === 'restored-bytes')?.status).toBe('failed')
})


for (const outcome of ['empty', 'exhausted', 'http-error', 'wrong-contact', 'wrong-client', 'exact'] as const) {
  it(`confirmed with-file recovery ${outcome} never republishes an unknown message`, async () => {
    const clientMsgId = 'confirmed-file-recovery'
    const file = new File(['abc'], 'original.txt', { type: 'text/plain' })
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
    const objectHash = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
    await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
      phase: 'confirmed', objectHash, sizeBytes: file.size, mime: file.type, updatedAt: Date.now() })
    const h = makeHarness(); await reachChat(h)
    let append = 0, pages = 0
    h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
    h.api.sendMessage = async () => { append += 1; throw new Error('must not append') }
    h.api.listMessages = async () => {
      pages += 1
      if (outcome === 'http-error') throw new Error('HTTP 503')
      if (outcome === 'empty') return []
      return [{ id: String(100 + pages), senderType: 'contact',
        senderContactId: outcome === 'wrong-contact' ? '999' : '72057594037928002',
        clientMsgId: outcome === 'exhausted' || outcome === 'wrong-client' ? 'other' : clientMsgId,
        body: null, createdAt: null,
        assets: [{ id: '8100000000000000001', mime: 'text/plain', sizeBytes: 3, fileName: 'original.txt', status: 'active' }] }]
    }
    await h.controller.recoverAttachment(`local-${clientMsgId}`, file)
    expect(append).toBe(0)
    expect(pages).toBe(outcome === 'exact' || outcome === 'empty' || outcome === 'http-error' ? 1 : 20)
    const message = h.controller.currentState().messages.find((row) => row.clientMsgId === clientMsgId)
    expect(message?.status).toBe(outcome === 'exact' ? 'sent' : 'failed')
    expect(journal.load(clientMsgId) === null).toBe(outcome === 'exact')
  })
}


it('no-file confirmed recovery rejects a same-message same-contact different asset', async () => {
  const clientMsgId = 'wrong-asset-without-file'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
    phase: 'confirmed', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness(); await reachChat(h)
  let append = 0
  h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
  h.api.sendMessage = async () => { append += 1; throw new Error('must not publish') }
  h.api.listMessages = async (_session, _scope, after) => after ? [] : [{
    id: '100', senderType: 'contact', senderContactId: '72057594037928002', clientMsgId,
    body: null, createdAt: null, assets: [{ id: '8100000000000000002', mime: 'text/plain', sizeBytes: 3, fileName: 'other.txt', status: 'active' }],
  }]
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(append).toBe(0)
  expect(journal.load(clientMsgId)).not.toBeNull()
  expect(h.controller.currentState().messages.find((row) => row.clientMsgId === clientMsgId)?.status).toBe('failed')
})

it('ready confirmed no-file recovery sends the journal asset and clears the checkpoint after success', async () => {
  const clientMsgId = 'ready-widget-success'
  const sessionId = '72057594037927936'
  const assetId = '8100000000000000001'
  const objectKey = 'eb/1/2/20260101/r0001.bin'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, sessionId], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId, objectKey,
    phase: 'confirmed', dispatchState: 'ready', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness({ responsePayload: ({ url, method }) => {
    if (method === 'POST' && url.endsWith('/assets/presign')) {
      return { object_key: objectKey, session_state: 'confirmed', direct_state: 'CONFIRMED', state_confirmed: true }
    }
    if (method === 'POST' && url.endsWith('/messages')) {
      return { message: { id: '72057594037927999', sender_type: 'contact', sender_contact_id: '72057594037928002',
        client_msg_id: clientMsgId, body: '', created_at: '2026-11-05T00:00:00Z',
        assets: [{ id: assetId, mime: 'text/plain', size_bytes: 3, file_name: 'recovered.txt', status: 'active' }] } }
    }
  } })
  await reachChat(h)
  const before = h.env.requests.length
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(h.env.requests.slice(before).map(({ url, method, body }) => ({ url, method, body }))).toEqual([
    { url: `/api/v1/cs/widget/sessions/${sessionId}/assets/presign`, method: 'POST',
      body: { installation_id: WIDGET_ID, object_key: objectKey, operation: 'status' } },
    { url: `/api/v1/cs/widget/sessions/${sessionId}/messages`, method: 'POST',
      body: { installation_id: WIDGET_ID, client_msg_id: clientMsgId, body: '', asset_ids: [assetId] } },
  ])
  expect(journal.load(clientMsgId)).toBeNull()
  expect(h.controller.currentState().messages.find((row) => row.clientMsgId === clientMsgId))
    .toMatchObject({ id: '72057594037927999', status: 'sent' })
})

it('ready confirmed no-file recovery first dispatches once and persists intent before response loss', async () => {
  const clientMsgId = 'ready-widget'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
    phase: 'confirmed', dispatchState: 'ready', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness(); await reachChat(h)
  const sends: Array<{ args: Parameters<WidgetApiClient['sendMessage']>; dispatchState: string | undefined }> = []
  h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
  h.api.sendMessage = async (...args) => {
    sends.push({ args, dispatchState: journal.load(clientMsgId)?.dispatchState })
    throw new Error('lost ACK')
  }
  h.api.listMessages = async () => []
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(sends).toEqual([{ args: ['72057594037927936', { installationId: WIDGET_ID }, clientMsgId, '', ['8100000000000000001']], dispatchState: 'dispatch_intent' }])
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(sends).toHaveLength(1)
  expect(journal.load(clientMsgId)).toMatchObject({ clientMsgId, assetId: '8100000000000000001', dispatchState: 'dispatch_intent' })
})

for (const stop of ['storage', 'revoked'] as const) {
  it(`ready widget stops before dispatch when ${stop}`, async () => {
    const clientMsgId = `blocked-${stop}`
    const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
    await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
      phase: 'confirmed', dispatchState: 'ready', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
    const h = makeHarness(); await reachChat(h)
    let sends = 0
    h.api.sendMessage = async () => { sends += 1; throw new Error('must not send') }
    h.api.recoverAttachment = async () => {
      if (stop === 'revoked') h.controller.closeAndCleanup()
      return { objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true }
    }
    if (stop === 'storage') localStorage.setItem = () => { throw new Error('quota') }
    await h.controller.retryMessage(`local-${clientMsgId}`)
    expect(sends).toBe(0)
    expect(journal.load(clientMsgId)?.dispatchState).toBe('ready')
  })
}

it('late confirmed recovery status cannot send or alter the journal after switching sessions', async () => {
  const clientMsgId = 'stale-recovery-status'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
    objectKey: 'eb/1/2/20260101/r0001.bin', phase: 'confirmed', dispatchState: 'ready',
    objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const checkpoint = journal.load(clientMsgId)
  const h = makeHarness(); await reachChat(h)
  let resolve!: (_value: Awaited<ReturnType<WidgetApiClient['recoverAttachment']>>) => void
  let lookupStarted!: () => void
  const started = new Promise<void>((yes) => { lookupStarted = yes })
  h.api.recoverAttachment = () => new Promise((yes) => { resolve = yes; lookupStarted() })
  let sends = 0
  h.api.sendMessage = async () => { sends += 1; throw new Error('must not send after session change') }
  const pending = h.controller.retryMessage(`local-${clientMsgId}`)
  await started
  const nextSession = { ...h.controller.currentState().session!, id: '72057594037927937' }
  h.api.createSession = async () => nextSession
  h.controller.retryBootstrap(); await h.settle()
  expect(h.controller.currentState().session?.id).toBe(nextSession.id)
  resolve({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed', directState: 'CONFIRMED',
    attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
  await pending
  expect(sends).toBe(0)
  expect(journal.load(clientMsgId)).toEqual(checkpoint)
  expect(h.controller.currentState().phase).toBe('chat')
  expect(h.controller.currentState().messages).toEqual([])
  expect(h.api.currentToken()).not.toBeNull()
})

for (const status of [422, 500, 502]) {
  it(`no-file recovery preserves dispatch identity after HTTP ${status}`, async () => {
    const clientMsgId = `dispatch-refusal-${status}`
    const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
    const clientUploadId = crypto.randomUUID()
    await journal.save({ clientUploadId, clientMsgId, assetId: '8100000000000000001',
      phase: 'confirmed', dispatchState: 'ready', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
    const h = makeHarness(); await reachChat(h)
    const sends: Array<Parameters<WidgetApiClient['sendMessage']>> = []
    const expectedSend = ['72057594037927936', { installationId: WIDGET_ID }, clientMsgId, '', ['8100000000000000001']]
    h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
    h.api.listMessages = async () => []
    h.api.sendMessage = async (...args) => { sends.push(args); throw new WidgetApiError('refusal', status) }
    await h.controller.retryMessage(`local-${clientMsgId}`)
    expect(sends).toEqual([expectedSend])
    expect(journal.load(clientMsgId)?.dispatchState).toBe(status === 422 ? 'ready' : 'dispatch_intent')
    expect(journal.load(clientMsgId)?.clientUploadId).toBe(clientUploadId)
    await h.controller.retryMessage(`local-${clientMsgId}`)
    expect(sends).toEqual(status === 422 ? [expectedSend, expectedSend] : [expectedSend])
  })
}

for (const status of [422, 500, 502]) {
  it(`durable upload recovery preserves dispatch identity after HTTP ${status}`, async () => {
    const clientMsgId = `pipeline-refusal-${status}`
    const file = new File(['abc'], 'retry.txt', { type: 'text/plain' })
    const principalId = '72057594037928002', sessionId = '72057594037927936'
    const journal = uploadJournal(['widget', principalId, WIDGET_ID, sessionId], () => true)
    const clientUploadId = crypto.randomUUID()
    await journal.save({ clientUploadId, clientMsgId, assetId: '8100000000000000001',
      phase: 'confirmed', dispatchState: 'ready', objectHash: await blobSha256Hex(file),
      sizeBytes: file.size, mime: file.type, updatedAt: Date.now() })
    const api = new WidgetApiClient()
    let sends = 0
    api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
    api.listMessages = async () => []
    api.sendMessage = async () => { sends += 1; throw new WidgetApiError('refusal', status) }
    const input = { sessionId, scope: { installationId: WIDGET_ID }, file, clientMsgId, durable: true, principalId,
      deps: { api, onItem: () => {}, fetchImpl: async () => { throw new Error('must not PUT confirmed asset') } } }
    await runAttachmentPipeline(input)
    expect(journal.load(clientMsgId)?.dispatchState).toBe(status === 422 ? 'ready' : 'dispatch_intent')
    expect(journal.load(clientMsgId)?.clientUploadId).toBe(clientUploadId)
    await runAttachmentPipeline(input)
    expect(sends).toBe(status === 422 ? 2 : 1)
  })
}

it('refusal checkpoint storage failure retains unknown and never sends a second POST', async () => {
  const clientMsgId = 'refusal-storage-failure'
  const journal = uploadJournal(['widget', '72057594037928002', WIDGET_ID, '72057594037927936'], () => true)
  await journal.save({ clientUploadId: crypto.randomUUID(), clientMsgId, assetId: '8100000000000000001',
    phase: 'confirmed', dispatchState: 'ready', objectHash: 'a'.repeat(64), sizeBytes: 3, mime: 'text/plain', updatedAt: Date.now() })
  const h = makeHarness(); await reachChat(h)
  let sends = 0
  const setItem = localStorage.setItem
  h.api.recoverAttachment = async () => ({ objectKey: 'eb/1/2/20260101/r0001.bin', sessionState: 'confirmed' as const, directState: 'CONFIRMED', attemptId: null, grant: null, sessionDeadline: null, stateConfirmed: true })
  h.api.listMessages = async () => []
  h.api.sendMessage = async () => {
    sends += 1
    localStorage.setItem = () => { throw new Error('quota during refusal acknowledgement') }
    throw new WidgetApiError('validation refused', 422)
  }
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(journal.load(clientMsgId)?.dispatchState).toBe('dispatch_intent')
  localStorage.setItem = setItem
  await h.controller.retryMessage(`local-${clientMsgId}`)
  expect(sends).toBe(1)
})
