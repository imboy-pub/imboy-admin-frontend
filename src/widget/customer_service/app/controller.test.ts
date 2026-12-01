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
        payload = opts.history ?? []
      }
    }
    const override = opts.responsePayload?.(request)
    if (override !== undefined) payload = override
    const respond = { ok, status, json: async () => ({ code: 0, msg: 'success', payload }) }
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
  const io: ControllerIo = {
    render: (state) => rendered.push(state.phase),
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
  return { controller, api, env, storage, posted, rendered, streams, downloads, objectUrls, revokedUrls, settle, hostContext, envelopeFrame }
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
