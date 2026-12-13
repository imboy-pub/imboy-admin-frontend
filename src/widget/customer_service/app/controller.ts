import { attachmentDispatchUnknown, uploadJournal } from '@/lib/attachmentUploadJournal'
import type { EntityId } from '../../../types/common'
import { createVisitorReads } from './visitorRead'
/**
 * FE-W01：Widget 聊天控制器（宿主/IO 无关，注入依赖、可单测）。
 *
 * 从 main.ts 提取的可测核心，落实 FE-W01 计划要点：
 * - postMessage 逐字校验：`event.source === window.parent` + 首个可信消息锁定
 *   host origin（此后 origin 不符一律忽略）；
 * - 全流程：bootstrap → consent → session → history → SSE → text/附件 → close/rating；
 * - consent 拒绝链：不建会话、不发消息、清理 visit 恢复存储；
 * - visit 恢复：installation 作用域 subject 存 sessionStorage（短期 TTL），
 *   吊销(401/403)/退出/拒绝/关闭一律清理；token 绝不入存储/URL；
 * - §3.6 SSE 消费：信封解析 + event_id 去重 + resync.required（清游标全量
 *   权威刷新）；payload 不是业务真源，事件只触发权威刷新；
 * - 附件：§3.7 流水线（hash/presign/裸 PUT/confirm/asset_ids），重试复用
 *   同一 client_msg_id。
 */
import type { ChatMessage, ChatState, MessageAsset } from './chatMachine'
import { initialChatState, reduceChat } from './chatMachine'
import {
  buildSsePath,
  isValidExpectedVersion,
  reclaimedThroughSeq,
  type BootstrapResult,
  type RequestScope,
  type WalHistoryPage,
  type WidgetHistoryMode,
  type WidgetMessage,
} from './contract'
import { WidgetEventStream, type SseEvent, type StreamStatus } from './eventStream'
import {
  classifySseFrame,
  SseEventIdDeduper,
} from './sseProtocol'
import { runAttachmentPipeline } from './uploader'
import { parseHostToWidget } from '../protocol'
import { isDefiniteMessageRefusal, WidgetApiClient, WidgetApiError } from './widgetApi'
import {
  clearVisitSubject,
  loadVisitSubject,
  saveVisitSubject,
  type StorageLike,
  type VisitScope,
} from './visitStorage'

type HostContext = {
  widgetId: string
  locale: string
  pageOrigin: string
  pagePath: string
}

export type ControllerIo = {
  render: (_state: ChatState) => void
  stopReadObservation?: () => void
  refreshReadObservation?: () => void
  postToHost: (_message: Record<string, unknown>) => void
  /** CS-WGT-01：非图片附件下载出口（浏览器侧 anchor download；测试注入替身）。
   * 缺省为 no-op（宿主环境无 DOM 出口时静默跳过，不伪造成功）。 */
  downloadFile?: (_blob: Blob, _fileName: string) => void
}

export type StreamHandle = { start: () => void; stop: () => void }

/** PG30 门禁②：单次同步最多续传的 WAL 页数（64 条/页）；用尽即排下一轮。 */
const WAL_SYNC_PAGE_BUDGET = 32
/** WAL 路由轮询间隔——该路由下 SSE 不派发 message 帧（后端流轮询只认 after_id）。 */
const WAL_POLL_MS_DEFAULT = 4000
/** 历史读失败退避：1s 起翻倍，封顶 30s。 */
const HISTORY_RETRY_BASE_MS = 1000
const HISTORY_RETRY_MAX_MS = 30_000

/** 后端错误标签：游标键与当前历史路由不符（wal↔canonical 切换后首发）。 */
const INVALID_CURSOR_TAG = 'invalid_param.after_seq'

type ControllerDeps = {
  api: WidgetApiClient
  storage: StorageLike | null
  nowMs: () => number
  newId: () => string
  /** subject_key（bootstrap 五参契约）：宿主注入的跨会话持久随机串
   * （localStorage 等）；缺省空串时服务端按 shape 拒（422）。 */
  getSubjectKey?: () => string
  io: ControllerIo
  /** 裸 PUT 通道（附件字节直传；测试注入替换）。 */
  fetchImpl: (_input: string, _init?: RequestInit) => Promise<Response>
  /** CS-WGT-01：blob → 内存对象 URL（缩略/预览用；测试注入，jsdom 无实现）。
   * 只产生 blob: URL——路径零凭证，token/对象 key 绝不经此通道外泄。 */
  createObjectUrl?: (_blob: Blob) => string
  /** 退出清理时释放对象 URL（与 createObjectUrl 配对；测试注入）。 */
  revokeObjectUrl?: (_url: string) => void
  readForeground?: () => boolean
  /** PG30 门禁②：WAL 路由历史轮询间隔（缺省 4s；0 = 关闭，测试注入）。 */
  historyPollMs?: number
  /** 测试注入；缺省用 WidgetEventStream。 */
  streamFactory?: (_opts: {
    path: string
    token: () => string
    onEvent: (_event: SseEvent) => void
    onStatus: (_status: StreamStatus) => void
    onRevoke: () => void
  }) => StreamHandle
}

/** G15：仅本文件使用，撤 export。 */
function isRevokeStatus(status: number): boolean {
  return status === 401 || status === 403
}

export function createWidgetController(deps: ControllerDeps) {
  let state: ChatState = initialChatState()
  let context: HostContext | null = null
  let trustedHostOrigin: string | null = null
  let scope: RequestScope | null = null
  let visitScope: VisitScope | null = null
  let selfContact = ''
  let stream: StreamHandle | null = null
  let panelOpen = true
  let unread = 0
  /** canonical 历史游标（消息 id 十进制字符串；resync 后从 0 全量）。 */
  let lastCursor = '0'
  /** PG30 门禁②：历史路由（null = 未协商，下次同步先 discover）；walCursor =
   * 已成功读回并派发的 Journal 分区序号（只有读成功才推进）。 */
  let historyMode: WidgetHistoryMode | null = null
  let walCursor = 0
  let historySyncRun: Promise<void> | null = null
  let historySyncKey = ''
  let historyDirty = false
  let historyTimer: ReturnType<typeof setTimeout> | null = null
  let historyFailures = 0
  /** SSE 曾断开（reconnecting/offline）：恢复 online 时须主动补读。 */
  let streamDropped = false
  let subjectId = ''
  const deduper = new SseEventIdDeduper()
  const attachmentFiles = new Map<string, Blob>()
  /** CS-WGT-01：本会话创建过的 blob: URL（退出时统一 revoke，防累积泄漏）。 */
  const objectUrls = new Set<string>()
  let readRevoked = false
  let lifecycle = 0
  const visitorReads = createVisitorReads(
    () => !readRevoked && panelOpen && state.preview === null && state.phase === 'chat' && state.session !== null
      && scope !== null && deps.api.currentToken() !== null && (deps.readForeground?.() ?? false),
    async (ids, signal) => {
      if (state.session === null || scope === null) return
      const generation = lifecycle
      try { await deps.api.confirmMessageReads(state.session.id, scope, ids, signal) }
      catch (error) { if (generation === lifecycle && isRevoke(error)) onRevoke(); throw error }
    },
  )
  function observeVisibleAgentMessages(ids: EntityId[]): void {
    if (state.preview !== null) { visitorReads.visible([]); return }
    const allowed = new Set(state.messages.filter(m => m.role === 'agent' && m.id !== null).map(m => m.id))
    visitorReads.visible(ids.filter(id => allowed.has(id)))
  }


  function dispatch(event: Parameters<typeof reduceChat>[1]): void {
    state = reduceChat(state, event)
    deps.io.render(state)
  }

  function postToHost(message: Record<string, unknown>): void {
    deps.io.postToHost(message)
  }

  function reportUnread(): void {
    postToHost({ source: 'imboy-cs-widget', type: 'unread', count: panelOpen ? 0 : unread })
  }

  function reportStatus(connection: StreamStatus): void {
    dispatch({ type: 'connection', state: connection })
    if (connection === 'online') postToHost({ source: 'imboy-cs-widget', type: 'status', state: 'online' })
    if (connection === 'offline') postToHost({ source: 'imboy-cs-widget', type: 'status', state: 'offline' })
    // PG30 门禁②：断线期间的事件帧无人补发——连接恢复为 online 时主动从已确认
    // 游标续传，并重新协商路由（停库期间会话可能改归 Journal 管辖或归还 PG）。
    if (connection === 'online') {
      const recovering = streamDropped
      streamDropped = false
      if (recovering) {
        historyMode = null
        const generation = lifecycle
        void syncHistory()
          .then(() => { if (generation === lifecycle) deps.io.refreshReadObservation?.() })
          .catch(() => undefined)
      }
    } else if (connection === 'reconnecting' || connection === 'offline') {
      streamDropped = true
    }
  }

  function onRevoke(): void {
    deps.api.invalidateCredential()
    lifecycle += 1
    stream?.stop()
    stream = null
    clearHistoryTimer()
    scope = null
    readRevoked = true
    visitorReads.reset()
    deps.io.stopReadObservation?.()
    // 吊销/过期：短期恢复状态立即清理（合同：revoke 清理）。
    if (deps.storage !== null && visitScope !== null) clearVisitSubject(deps.storage, visitScope)
    dispatch({ type: 'authority_ended', message: '接入凭证已失效，请重新接入；未确认的发送不会自动重发。' })
    postToHost({ source: 'imboy-cs-widget', type: 'status', state: 'error' })
  }

  function isRevoke(error: unknown): boolean {
    return error instanceof WidgetApiError && isRevokeStatus(error.status)
  }

  // -------------------------------------------------------------------------
  // 宿主 postMessage 入口（origin 锁定 + source 校验）
  // -------------------------------------------------------------------------

  function handleHostMessage(origin: string, sourceIsParent: boolean, data: unknown): void {
    try {
      if (!sourceIsParent) return
      if (trustedHostOrigin !== null && origin !== trustedHostOrigin) return
      const message = parseHostToWidget(data)
      if (message === null) return
      // 首条可信消息锁定 host origin（此后任何其它 origin 一律忽略）。
      if (trustedHostOrigin === null) trustedHostOrigin = origin
      if (message.type === 'host-context') {
        if (context !== null) return
        context = {
          widgetId: message.widgetId,
          locale: message.locale,
          pageOrigin: message.page.origin,
          pagePath: message.page.path,
        }
        void runBootstrap()
        return
      }
      if (message.type === 'panel') {
        setPanelOpen(message.open)
      }
    } catch {
      /* 消息处理失败不致命 */
    }
  }

  // -------------------------------------------------------------------------
  // bootstrap / consent / session / history
  // -------------------------------------------------------------------------

  async function runBootstrap(): Promise<void> {
    const generation = ++lifecycle
    visitorReads.reset()
    readRevoked = true
    if (context === null) return
    // public_widget_id 全局唯一 → 唯一 installation（合同 S3）：widgetId 即
    // 客户端侧安装作用域键（visit 恢复存储命名空间）。
    visitScope = { widgetId: context.widgetId }
    // 恢复优先：同一 installation 的短期匿名 subject（TTL 内）。
    const recovered =
      deps.storage !== null ? loadVisitSubject(deps.storage, visitScope, deps.nowMs()) : null
    subjectId = recovered ?? deps.newId()
    stream?.stop()
    lastCursor = '0'
    resetHistorySync()
    streamDropped = false
    deduper.reset()
    // G3 修复：'retry' 会把消息列表整体重置（initialChatState），旧缩略图/
    // 预览 blob: URL 失去宿主——teardown 前逐个 revoke（回收时机前移，
    // 长会话不再累积到 closeAndCleanup）。
    revokeTrackedObjectUrls()
    dispatch({ type: 'retry' })
    dispatch({ type: 'bootstrap_started' })
    try {
      const result: BootstrapResult = await deps.api.bootstrap({
        publicWidgetId: context.widgetId,
        subjectId,
        subjectKey: deps.getSubjectKey?.() ?? '',
      })
      if (generation !== lifecycle) return
      // installation_id 只来自 bootstrap 成功响应体（合同 S3 冻结）：
      // 仅内存持有、后续动作以响应值为参，绝不写 storage/URL/log。
      scope = { installationId: result.installationId }
      selfContact = result.contactId
      if (deps.storage !== null && visitScope !== null) {
        saveVisitSubject(deps.storage, visitScope, subjectId, deps.nowMs())
      }
      const notice =
        result.consentVersion.length > 0
          ? { version: result.consentVersion, state: 'pending' as const }
          : { version: '', state: 'accepted' as const }
      dispatch({ type: 'bootstrap_succeeded', brand: result.branding, notice })
      if (notice.state === 'accepted') await ensureSession()
    } catch (error) {
      if (generation !== lifecycle) return
      if (isRevoke(error)) onRevoke()
      dispatch({ type: 'bootstrap_failed', message: error instanceof Error ? error.message : 'bootstrap 失败' })
      postToHost({ source: 'imboy-cs-widget', type: 'status', state: 'error' })
    }
  }

  function acceptConsent(): void {
    if (state.phase !== 'consent') return
    dispatch({ type: 'consent_accepted' })
    void ensureSession()
  }

  /** 拒绝链：不建会话、不发消息；visit 恢复状态立即清理。 */
  function declineConsent(): void {
    if (state.phase !== 'consent') return
    dispatch({ type: 'consent_declined' })
    if (deps.storage !== null && visitScope !== null) clearVisitSubject(deps.storage, visitScope)
  }

  async function ensureSession(): Promise<void> {
    if (scope === null || state.session !== null) return
    const generation = lifecycle
    try {
      const session = await deps.api.createSession(scope)
      if (generation !== lifecycle) return
      visitorReads.reset()
      readRevoked = false
      dispatch({ type: 'session_created', session })
      try {
        await syncHistory()
      } catch {
        // 凭证失效已在同步内处理（onRevoke）；其余为瞬态失败——不阻断进入聊天，
        // 游标不动、已排退避重读（PG30 门禁②：停库/抖动不致错误页）。
        if (generation !== lifecycle) return
      }
      if (generation === lifecycle) { restoreAttachmentTasks(session.id); startStream(session.id) }
    } catch (error) {
      if (generation !== lifecycle) return
      if (isRevoke(error)) onRevoke()
      dispatch({ type: 'bootstrap_failed', message: error instanceof Error ? error.message : '创建会话失败' })
      postToHost({ source: 'imboy-cs-widget', type: 'status', state: 'error' })
    }
  }

  function toChatMessage(message: WidgetMessage): ChatMessage {
    const role: ChatMessage['role'] =
      message.senderType === 'contact'
        ? 'visitor'
        : message.senderType === 'business_identity'
          ? 'agent'
          : 'system'
    const isSelf = message.senderType === 'contact' && message.senderContactId === selfContact
    return {
      key: `srv-${message.id}`,
      id: message.id,
      clientMsgId: message.clientMsgId,
      role: isSelf || role === 'visitor' ? 'visitor' : role,
      // BE-PATCH-01：附件-only 消息 = 空正文 + assets（合法形态），渲染为
      // 纯附件气泡；绝不落「加密」占位（密文读面在生产可用，占位只会
      // 误导访客——产品裁决 2026-10-02，原 D5 占位常量随之废除）。
      body: message.body ?? '',
      createdAt: message.createdAt,
      status: 'sent',
      attachment: null,
      // CS-WGT-01：历史 assets 投影（五键白名单已由 contract 解析）。
      // 后端只投影 active；防御性把非 active 映射为 failed（不给内容入口）。
      attachments: message.assets.map((asset): MessageAsset => ({
        assetId: asset.id,
        name: asset.fileName ?? `附件 ${asset.id}`,
        mime: asset.mime,
        sizeBytes: asset.sizeBytes,
        state: asset.status === 'active' ? 'linked' : 'failed',
        thumbnailUrl: null,
        content: 'idle',
      })),
    }
  }

  function isCursorAhead(candidate: string, cursor: string): boolean {
    try {
      return BigInt(candidate) > BigInt(cursor)
    } catch {
      return false
    }
  }

  // -------------------------------------------------------------------------
  // PG30 门禁②：历史同步（路由协商 + WAL 分区序号续传 + 失败不推进游标）
  // -------------------------------------------------------------------------

  function clearHistoryTimer(): void {
    if (historyTimer !== null) {
      clearTimeout(historyTimer)
      historyTimer = null
    }
  }

  /** 新会话 / 全量重读：归零两个游标、清协商结果与在途重试。 */
  function resetHistorySync(): void {
    clearHistoryTimer()
    historyFailures = 0
    walCursor = 0
    historyDirty = false
    historyMode = null
  }

  function historyCurrent(sessionId: string, generation: number): boolean {
    return generation === lifecycle && state.session?.id === sessionId && scope !== null
  }

  function isInvalidCursor(error: unknown): boolean {
    return error instanceof WidgetApiError && error.status === 400 && error.code === INVALID_CURSOR_TAG
  }

  /** 派发一页权威行并按 id 推进 canonical 游标——任何路由共用，只在读成功后调用。 */
  function applyHistoryPage(rows: WidgetMessage[]): void {
    let agentDelta = 0
    for (const row of rows) {
      const before = state.messages.length
      dispatch({ type: 'messages_loaded', messages: [toChatMessage(row)] })
      if (state.messages.length > before && row.senderType === 'business_identity') agentDelta += 1
      if (isCursorAhead(row.id, lastCursor)) lastCursor = row.id
    }
    if (agentDelta > 0 && !panelOpen) {
      unread += agentDelta
      reportUnread()
    }
  }

  /** 排一次延后同步（退避重试 / WAL 轮询）；会话失效即丢弃。 */
  function scheduleHistory(waitMs: number): void {
    clearHistoryTimer()
    if (state.phase !== 'chat' || state.session === null || readRevoked) return
    const generation = lifecycle
    const sessionId = state.session.id
    historyTimer = setTimeout(() => {
      historyTimer = null
      if (historyCurrent(sessionId, generation)) void syncHistory().catch(() => undefined)
    }, waitMs)
  }

  /** SSE 触发的同步：非吊销失败已在同步内排好退避重读，这里吞掉拒绝
   * （事件流回调不 await，拒绝冒泡会成为未处理的 Promise 拒绝）。 */
  async function syncHistoryQuietly(): Promise<void> {
    try {
      await syncHistory()
    } catch {
      /* 游标不动，已排退避重读 */
    }
  }

  /** 历史同步入口：同会话并发合并；同步期间又有新提示 → 结束后补读一轮。
   * 其它会话/生命周期的在途同步不并入（其结果按 generation 丢弃）。 */
  function syncHistory(): Promise<void> {
    if (state.session === null || scope === null) return Promise.resolve()
    const generation = lifecycle
    const sessionId = state.session.id
    const key = `${generation}:${sessionId}`
    if (historySyncRun !== null && historySyncKey === key) {
      historyDirty = true
      return historySyncRun
    }
    const run = syncHistoryNow(sessionId, generation)
    historySyncRun = run
    historySyncKey = key
    historyDirty = false
    return run.finally(() => {
      if (historySyncRun !== run) return
      historySyncRun = null
      if (historyDirty) {
        historyDirty = false
        void syncHistory().catch(() => undefined)
      }
    })
  }

  async function syncHistoryNow(sessionId: string, generation: number): Promise<void> {
    try {
      // 路由在读写之间切换（停库期间会话被 Journal 认领 / 恢复后归还 PG）时，
      // 首发会以 invalid_param.after_seq 被拒：清协商结果、游标不动，立即重协商重读一轮。
      let routeMismatch: unknown = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (historyMode === null) await negotiateHistoryMode(sessionId, generation)
        if (!historyCurrent(sessionId, generation)) return
        try {
          if (historyMode === 'wal') await replayWalHistory(sessionId, generation)
          else await refreshCanonicalHistory(sessionId, generation)
          routeMismatch = null
          break
        } catch (error) {
          if (generation !== lifecycle) return
          if (!isInvalidCursor(error)) throw error
          historyMode = null
          routeMismatch = error
        }
      }
      // 重协商后仍被拒：按失败处理（退避重试），不得当作成功吞掉。
      if (routeMismatch !== null) throw routeMismatch
      historyFailures = 0
    } catch (error) {
      if (generation !== lifecycle) return
      if (isRevoke(error)) onRevoke()
      else {
        scheduleHistory(Math.min(HISTORY_RETRY_BASE_MS * 2 ** Math.min(historyFailures, 10), HISTORY_RETRY_MAX_MS))
      }
      historyFailures += 1
      throw error
    }
    if (!historyCurrent(sessionId, generation)) return
    // 读成功即取消此前排下的失败重试；WAL 路由改排周期轮询。
    clearHistoryTimer()
    // CS-WGT-01：历史图片附件缩略（60s 授权直连拉取 → 内存 blob: URL）。不并入
    // 同步关键路径——图片下载慢不得拖延后续消息读。
    void hydrateImageThumbnails().catch(() => undefined)
    const pollMs = deps.historyPollMs ?? WAL_POLL_MS_DEFAULT
    if (historyMode === 'wal' && pollMs > 0) scheduleHistory(pollMs)
  }

  /** 路由协商（history_mode=discover）。协商不可用（旧后端 400 族 / 网关 5xx /
   * 响应形状非法）时按 canonical 继续读——协商失败不得挡住历史；4xx 固定为
   * canonical 不再协商，其余保持未协商、下次同步重试。 */
  async function negotiateHistoryMode(sessionId: string, generation: number): Promise<void> {
    if (scope === null) return
    try {
      const discover = await deps.api.discoverHistory(sessionId, scope)
      if (historyCurrent(sessionId, generation)) historyMode = discover.historyMode
      return
    } catch (error) {
      if (generation !== lifecycle) return
      if (isRevoke(error)) throw error
      if (error instanceof WidgetApiError && error.status >= 400 && error.status < 500) historyMode = 'canonical'
    }
  }

  /** canonical 路由：after_id 权威刷新（cursor = 消息 id 十进制字符串；resync 后从 0 全量）。 */
  async function refreshCanonicalHistory(sessionId: string, generation: number): Promise<void> {
    if (scope === null) return
    const page = await deps.api.listMessages(sessionId, scope, lastCursor === '0' ? null : lastCursor)
    if (!historyCurrent(sessionId, generation)) return
    applyHistoryPage(page)
  }

  /** WAL 路由：从 walCursor 起逐页续传到最新——**页成功派发后**才推进游标。
   * 已回收窗口（409 cs_history_recovery_required）改读 PG 权威投影补齐后再续。 */
  async function replayWalHistory(sessionId: string, generation: number): Promise<void> {
    for (let pages = 0; pages < WAL_SYNC_PAGE_BUDGET && scope !== null; pages += 1) {
      const after = walCursor
      let page: WalHistoryPage
      try {
        page = await deps.api.listMessagesBySeq(sessionId, scope, { afterSeq: after })
      } catch (error) {
        if (generation !== lifecycle) return
        if (isRevoke(error)) throw error
        const reclaimed =
          error instanceof WidgetApiError && error.status === 409 && error.code === 'cs_history_recovery_required'
            ? reclaimedThroughSeq(error.payload)
            : null
        // 其余（PG 未落库 incomplete / gap_unverified / 503 / 页形状非法）：原样上抛，
        // 游标不动，退避后重读。
        if (reclaimed === null || reclaimed <= after) throw error
        await recoverReclaimedWindow(sessionId, generation, reclaimed)
        continue
      }
      if (!historyCurrent(sessionId, generation)) return
      applyHistoryPage(page.messages)
      walCursor = page.nextAfterSeq
      // has_more 为假即追平；序号未前进（空页）同样结束本轮，交回轮询，绝不空转。
      if (!page.hasMore || page.nextAfterSeq <= after) return
    }
  }

  /** 已回收窗口 [walCursor, reclaimed)：WAL 已截断，改读 PG 权威投影
   * （history_mode=recover）。窗口未落库或无法验证时上抛——游标不动。 */
  async function recoverReclaimedWindow(sessionId: string, generation: number, reclaimed: number): Promise<void> {
    while (walCursor < reclaimed && scope !== null) {
      const after = walCursor
      const page = await deps.api.listMessagesBySeq(sessionId, scope, {
        afterSeq: after,
        throughSeq: reclaimed,
        recover: true,
      })
      if (!historyCurrent(sessionId, generation)) return
      if (page.nextAfterSeq <= after) throw new WidgetApiError('WAL 历史补读游标未前进', 502)
      applyHistoryPage(page.messages)
      walCursor = page.nextAfterSeq
    }
  }

  // -------------------------------------------------------------------------
  // SSE（§3.6 信封 + widget 面帧；去重 + resync 分支）
  // -------------------------------------------------------------------------

  function startStream(sessionId: string): void {
    stream?.stop()
    if (scope === null) return
    const generation = lifecycle
    const current = () => generation === lifecycle && state.session?.id === sessionId
    streamDropped = false
    const handle =
      deps.streamFactory?.({
        path: buildSsePath(sessionId, scope),
        token: () => current() ? deps.api.currentToken() ?? '' : '',
        onEvent: (event) => { if (current()) void handleSseFrame(event) },
        onStatus: (status) => { if (current()) reportStatus(status) },
        onRevoke: () => { if (current()) onRevoke() },
      }) ??
      new WidgetEventStream({
        path: buildSsePath(sessionId, scope),
        token: () => current() ? deps.api.currentToken() ?? '' : '',
        onEvent: (event) => { if (current()) void handleSseFrame(event) },
        onStatus: (status) => { if (current()) reportStatus(status) },
        onRevoke: () => { if (current()) onRevoke() },
      })
    stream = handle
    handle.start()
  }

  async function handleSseFrame(event: SseEvent): Promise<void> {
    const generation = lifecycle
    const classified = classifySseFrame(event)
    if (classified.kind === 'ignore') return
    if (classified.kind === 'envelope') {
      const envelope = classified.envelope
      // at-least-once：按 event_id 去重（resync.required 会 reset）。
      if (deduper.isDuplicate(envelope.eventId)) return
      if (envelope.type === 'resync.required') {
        // 游标清空 + 全量权威刷新（事件 payload 不是业务真源）。
        deduper.reset()
        lastCursor = '0'
        // 全量重读同样归零 WAL 游标并重新协商路由。
        resetHistorySync()
        await refreshSessionStatus()
        if (generation !== lifecycle) return
        await syncHistoryQuietly()
        return
      }
      if (envelope.type === 'message.appended') {
        await syncHistoryQuietly()
        return
      }
      if (envelope.type === 'session.changed') {
        await refreshSessionStatus()
      }
      return
    }
    if (classified.kind === 'widget-state') {
      // CP-CON-04：state 帧可选携带 agents_online（undefined = 不更新判定）。
      dispatch({ type: 'session_status', status: classified.status, agentsOnline: classified.agentsOnline })
      return
    }
    // widget-message 帧：帧内容不进业务真源，只触发权威刷新。
    // 顺序不可换：先按推进前的游标做增量读，读回后再推进游标——同一 poll
    // 批次的多帧在同一同步循环派发，若先推进游标，第一条帧的读窗口会从自身
    // 之后开始，中间消息（含本帧）永远不被读回（A03 实证丢帧）。
    // PG30 门禁②修复：游标只随**读回的行**推进，绝不推进到帧的消息 id——读失败
    // （停库/5xx）或单页截断时若按帧推进，本帧及其之前的未读消息会永久落在读
    // 窗口之外。读失败时游标不动，由退避重试/重连续传收敛。
    await syncHistoryQuietly()
  }

  /** 会话状态权威刷新（session.changed / resync 用；payload 不直接入状态）。
   * CP-CON-04：list_sessions 行可选携带 agents_online（null = 未派生，
   * 不覆盖既有判定；false/true 为权威结论）。 */
  async function refreshSessionStatus(): Promise<void> {
    if (scope === null || state.session === null) return
    const generation = lifecycle
    const sessionId = state.session.id
    try {
      const sessions = await deps.api.listSessions(scope)
      if (generation !== lifecycle || state.session?.id !== sessionId) return
      const current = sessions.find((s) => s.id === state.session?.id)
      if (current !== undefined) {
        dispatch({ type: 'session_status', status: current.status, agentsOnline: current.agentsOnline ?? undefined })
      }
    } catch (error) {
      if (generation === lifecycle && isRevoke(error)) onRevoke()
    }
  }

  // -------------------------------------------------------------------------
  // CS-WGT-01：历史附件内容（授权 mint + S3 直连拉取 → 内存 blob: URL）
  // -------------------------------------------------------------------------

  /** 图片 MIME 判定（image/*；SVG 经 <img> 渲染脚本不执行，预览面安全）。 */
  function isImageMime(mime: string): boolean {
    return mime.toLowerCase().startsWith('image/')
  }

  /** blob → 内存对象 URL（jsdom 无实现 → 测试注入；运行期缺实现返回 null
   * 并把附件标为 error——绝不退化为裸 URL/存储侧直链）。 */
  function createObjectUrlSafe(blob: Blob): string | null {
    const create = deps.createObjectUrl
    if (typeof create === 'function') return create(blob)
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(blob)
    }
    return null
  }

  function revokeTrackedObjectUrls(): void {
    const revoke = deps.revokeObjectUrl
    for (const url of objectUrls) {
      if (typeof revoke === 'function') revoke(url)
      else if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url)
      }
    }
    objectUrls.clear()
  }

  /** 授权拉取单个附件字节（visit token 只走 header；失败原样抛出）。 */
  async function fetchAssetBlob(sessionId: string, assetId: string): Promise<Blob> {
    if (scope === null) throw new WidgetApiError('未完成 bootstrap', 428)
    const response = await deps.api.fetchAssetContent(sessionId, assetId, scope)
    return await response.blob()
  }

  /** 历史图片缩略：对 idle 的 linked 图片附件逐个授权拉取并填 blob: URL。
   * started 同步派发（content → loading）防并发重复拉取。 */
  async function hydrateImageThumbnails(): Promise<void> {
    if (state.session === null) return
    const sessionId = state.session.id
    const generation = lifecycle
    const pending: Array<{ key: string; assetId: string }> = []
    for (const message of state.messages) {
      for (const asset of message.attachments) {
        if (asset.state !== 'linked' || asset.content !== 'idle' || !isImageMime(asset.mime)) continue
        dispatch({ type: 'asset_content_started', key: message.key, assetId: asset.assetId })
        pending.push({ key: message.key, assetId: asset.assetId })
      }
    }
    for (const item of pending) {
      try {
        if (generation !== lifecycle) return
        const blob = await fetchAssetBlob(sessionId, item.assetId)
        if (generation !== lifecycle || state.session?.id !== sessionId) return
        const objectUrl = createObjectUrlSafe(blob)
        if (objectUrl === null) {
          dispatch({ type: 'asset_content_failed', key: item.key, assetId: item.assetId })
          continue
        }
        objectUrls.add(objectUrl)
        dispatch({ type: 'asset_content_ready', key: item.key, assetId: item.assetId, objectUrl })
      } catch (error) {
        if (generation !== lifecycle) return
        if (isRevoke(error)) {
          onRevoke()
          return
        }
        dispatch({ type: 'asset_content_failed', key: item.key, assetId: item.assetId })
      }
    }
  }

  /** 用户点开附件：图片 → 大图预览 overlay（blob: URL）；非图片 → 经授权
   * fetch 下载（io.downloadFile，anchor download 承载，不经裸 URL）。 */
  async function openAttachment(key: string, assetId: string): Promise<void> {
    const message = state.messages.find((m) => m.key === key)
    const asset = message?.attachments.find((a) => a.assetId === assetId)
    if (message === undefined || asset === undefined || asset.state !== 'linked') return
    if (state.session === null) return
    // 图片：缩略已就绪 → 直接预览；否则现场授权拉取一次。
    if (isImageMime(asset.mime)) {
      let objectUrl = asset.thumbnailUrl
      if (objectUrl === null) {
        if (asset.content === 'loading') return
        dispatch({ type: 'asset_content_started', key, assetId })
        try {
          const blob = await fetchAssetBlob(state.session.id, assetId)
          objectUrl = createObjectUrlSafe(blob)
        } catch (error) {
          if (isRevoke(error)) onRevoke()
          dispatch({ type: 'asset_content_failed', key, assetId })
          return
        }
        if (objectUrl === null) {
          dispatch({ type: 'asset_content_failed', key, assetId })
          return
        }
        objectUrls.add(objectUrl)
        dispatch({ type: 'asset_content_ready', key, assetId, objectUrl })
      }
      visitorReads.visible([])
      dispatch({
        type: 'asset_preview_opened',
        preview: { key, assetId, objectUrl, mime: asset.mime, fileName: asset.name },
      })
      return
    }
    // 非图片：下载（可重试；loading 中忽略重复点击）。
    if (asset.content === 'loading') return
    dispatch({ type: 'asset_content_started', key, assetId })
    try {
      const blob = await fetchAssetBlob(state.session.id, assetId)
      deps.io.downloadFile?.(blob, asset.name)
      dispatch({ type: 'asset_content_ready', key, assetId, objectUrl: null })
    } catch (error) {
      if (isRevoke(error)) onRevoke()
      dispatch({ type: 'asset_content_failed', key, assetId })
    }
  }

  function closePreview(): void {
    dispatch({ type: 'asset_preview_closed' })
    deps.io.refreshReadObservation?.()
  }

  // -------------------------------------------------------------------------
  // 发送（文本 / 附件）与重试（幂等键复用）
  // -------------------------------------------------------------------------

  async function sendMessage(body: string): Promise<void> {
    // consent 未同意（含 notice-rejected）一律不产生会话/消息动作。
    if (state.phase !== 'chat') return
    const generation = lifecycle
    if (state.session === null) {
      await ensureSession()
    }
    if (generation !== lifecycle) return
    const session = state.session
    if (session === null || scope === null) return
    const clientMsgId = deps.newId()
    await sendTextWithKey(session.id, clientMsgId, body)
  }

  function currentOperation(sessionId: string): () => boolean {
    const generation = lifecycle, installation = scope?.installationId, token = deps.api.currentToken()
    return () => generation === lifecycle && state.session?.id === sessionId
      && scope?.installationId === installation && token !== null && deps.api.currentToken() === token
  }

  function currentWriteOperation(sessionId: string): () => boolean {
    const current = currentOperation(sessionId)
    return () => current() && state.phase === 'chat'
      && (state.session?.status === 'queued' || state.session?.status === 'active')
  }

  async function sendTextWithKey(sessionId: string, clientMsgId: string, body: string, key = `local-${clientMsgId}`): Promise<void> {
    if (scope === null) return
    const current = currentWriteOperation(sessionId)
    if (!current()) return
    dispatch({ type: 'message_optimistic', key, clientMsgId, body, createdAt: new Date(deps.nowMs()).toISOString(), attachment: null })
    try {
      const confirmed = await deps.api.sendMessage(sessionId, scope, clientMsgId, body)
      if (!current()) return
      dispatch({ type: 'message_confirmed', key, id: confirmed.id })
      if (isCursorAhead(confirmed.id, lastCursor)) lastCursor = confirmed.id
    } catch (error) {
      if (!current()) return
      if (isRevoke(error)) onRevoke()
      dispatch({ type: 'message_failed', key })
    }
  }

  function restoreAttachmentTasks(sessionId: string): void {
    if (scope === null || selfContact === null) return
    const current = currentWriteOperation(sessionId)
    try {
      const journal = uploadJournal(['widget', selfContact, scope.installationId, sessionId], current)
      for (const row of journal.list()) {
        if (state.messages.some((message) => message.clientMsgId === row.clientMsgId)) continue
        const key = `local-${row.clientMsgId}`
        dispatch({ type: 'message_optimistic', key, clientMsgId: row.clientMsgId, body: '',
          createdAt: new Date(row.updatedAt).toISOString(),
          attachment: { name: '待恢复附件：重新选择原文件或查询消息', mime: row.mime,
            sizeBytes: row.sizeBytes, assetId: row.assetId, state: 'failed' } })
        dispatch({ type: 'message_failed', key })
      }
    } catch { dispatch({ type: 'bootstrap_failed', message: '附件恢复记录不可读取，请检查浏览器存储权限后重试' }) }
  }

  async function recoverAttachment(key: string, file: File): Promise<void> {
    const message = state.messages.find((entry) => entry.key === key)
    if (!message?.clientMsgId || state.session === null || scope === null || state.phase !== 'chat') return
    attachmentFiles.set(message.clientMsgId, file)
    await uploadAttachment(state.session.id, scope, file, message.clientMsgId)
  }

  async function queryRecoveredAttachment(key: string, clientMsgId: string): Promise<void> {
    if (state.session === null || scope === null || selfContact === null) return
    const sessionId = state.session.id, operationScope = scope
    const current = currentWriteOperation(sessionId)
    try {
      const journal = uploadJournal(['widget', selfContact, operationScope.installationId, sessionId], current)
      await journal.run(clientMsgId, async () => {
      const row = journal.load(clientMsgId)
      if (row === null) return
      // V3-C04 direct：status 以 object_key 寻址（client_upload_id 只是登记键）；
      // assetId 以 journal 行为准（confirm 时 checkpoint 写入）。
      const result = await deps.api.recoverAttachment(sessionId, operationScope, row.objectKey ?? row.clientUploadId, 'status')
      if (!current() || result.sessionState !== 'confirmed' || row.assetId === null) return
      if (!attachmentDispatchUnknown(row)) {
        await journal.save({ ...row, phase: 'confirmed', dispatchState: 'dispatch_intent' })
        if (!current()) return
        let sent: WidgetMessage
        try {
          sent = await deps.api.sendMessage(sessionId, operationScope, row.clientMsgId, '', [row.assetId])
        } catch (error) {
          if (current() && isDefiniteMessageRefusal(error)) await journal.acknowledgeRefusal(row.clientMsgId, row.clientUploadId)
          throw error
        }
        if (!current()) return
        await journal.remove(row.clientMsgId, row.clientUploadId)
        if (current()) dispatch({ type: 'message_confirmed', key, id: sent.id })
        return
      }
      let after: string | null = null
      for (let page = 0; page < 20; page += 1) {
        const messages = await deps.api.listMessages(sessionId, operationScope, after)
        if (!current()) return
        const found = messages.find((entry) => entry.clientMsgId === clientMsgId && entry.senderContactId === selfContact
          && entry.assets.length === 1 && entry.assets[0]?.id === row.assetId)
        if (found) {
          await journal.remove(row.clientMsgId, row.clientUploadId)
          if (current()) dispatch({ type: 'message_confirmed', key, id: found.id })
          return
        }
        if (messages.length === 0) return
        const next = messages[messages.length - 1]!.id
        if (after !== null && BigInt(next) <= BigInt(after)) return
        after = next
      }
      })
    } catch (error) { if (current() && isRevoke(error)) onRevoke() }
  }

  async function sendAttachment(file: Blob): Promise<void> {
    if (state.phase !== 'chat' || state.session === null || scope === null) return
    const sessionId = state.session.id
    const clientMsgId = deps.newId()
    const key = `local-${clientMsgId}`
    const name = file instanceof File ? file.name : 'attachment'
    dispatch({
      type: 'message_optimistic',
      key,
      clientMsgId,
      body: '',
      createdAt: new Date(deps.nowMs()).toISOString(),
      attachment: {
        name,
        mime: file.type.length > 0 ? file.type : 'application/octet-stream',
        sizeBytes: file.size,
        state: 'pending',
        assetId: null,
      },
    })
    attachmentFiles.set(clientMsgId, file)
    await uploadAttachment(sessionId, scope, file, clientMsgId)
  }

  async function uploadAttachment(sessionId: string, operationScope: RequestScope, file: Blob, clientMsgId: string): Promise<void> {
    const current = currentWriteOperation(sessionId)
    const key = `local-${clientMsgId}`
    const item = await runAttachmentPipeline({ sessionId, scope: operationScope, file, clientMsgId, durable: true, principalId: selfContact ?? undefined,
      deps: { api: deps.api, fetchImpl: deps.fetchImpl, isCurrent: current, onCredentialRefused: onRevoke,
        onItem: (next) => { if (current()) dispatch({ type: 'attachment_progress', key: next.key, state: next.state, assetId: next.assetId }) },
      },
    })
    if (!current()) return
    if (item.state === 'linked' && item.messageId !== null) dispatch({ type: 'message_confirmed', key, id: item.messageId })
    else dispatch({ type: 'message_failed', key })
  }

  async function retryMessage(key: string): Promise<void> {
    const message = state.messages.find((m) => m.key === key)
    if (state.phase !== 'chat' || message === undefined || state.session === null || scope === null) return
    const clientMsgId = message.clientMsgId ?? deps.newId()
    if (message.attachment !== null) {
      // 附件重试：复用同一 client_msg_id（幂等键）；hash 由流水线重算/复用。
      const file = attachmentFiles.get(clientMsgId)
      if (file === undefined) {
        await queryRecoveredAttachment(key, clientMsgId)
        if (state.messages.find((entry) => entry.key === key)?.status === 'sent') return
        dispatch({ type: 'message_failed', key })
        return
      }
      await uploadAttachment(state.session.id, scope, file, clientMsgId)
      return
    }
    await sendTextWithKey(state.session.id, clientMsgId, message.body, key)
  }

  async function submitRating(score: number): Promise<void> {
    if (state.session === null || scope === null) return
    const sessionId = state.session.id, operationScope = scope
    const current = currentOperation(sessionId)
    let expectedVersion: number
    try {
      const sessions = await deps.api.listSessions(operationScope)
      expectedVersion = sessions.find((s) => s.id === sessionId)?.version ?? 0
    } catch (error) {
      if (!current()) return
      if (isRevoke(error)) { onRevoke(); return }
      dispatch({ type: 'rating_failed', message: '无法取得会话版本，请稍后重试。' })
      return
    }
    if (!current()) return
    if (!isValidExpectedVersion(expectedVersion)) {
      dispatch({ type: 'rating_failed', message: '无法取得会话版本（expected_version）' })
      return
    }
    try {
      await deps.api.submitRating(sessionId, operationScope, score, expectedVersion)
      if (current()) dispatch({ type: 'rating_submitted', score })
    } catch (error) {
      if (!current()) return
      if (isRevoke(error)) onRevoke()
      // 幂等语义：评分失败允许重试（phase 保持 closed-rating）。
      dispatch({ type: 'rating_failed', message: error instanceof Error ? error.message : '评分提交失败' })
    }
  }

  // -------------------------------------------------------------------------
  // 面板可见性 / 退出清理
  // -------------------------------------------------------------------------

  function setPanelOpen(open: boolean): void {
    panelOpen = open
    if (!open) visitorReads.visible([])
    if (open) { unread = 0; deps.io.refreshReadObservation?.() }
    reportUnread()
  }

  /** 退出（关闭聊天）：visit 恢复状态清理（关闭后不可恢复，A05）+ blob URL 释放。 */
  function closeAndCleanup(): void {
    deps.api.invalidateCredential()
    lifecycle += 1
    stream?.stop()
    stream = null
    scope = null
    readRevoked = true
    visitorReads.reset()
    deps.io.stopReadObservation?.()
    clearHistoryTimer()
    if (deps.storage !== null && visitScope !== null) clearVisitSubject(deps.storage, visitScope)
    attachmentFiles.clear()
    revokeTrackedObjectUrls()
    dispatch({ type: 'authority_ended', message: '聊天窗口已关闭，请重新接入。' })
    postToHost({ source: 'imboy-cs-widget', type: 'close' })
  }

  function currentState(): ChatState {
    return state
  }

  function currentTrustedOrigin(): string | null {
    return trustedHostOrigin
  }

  function currentSubjectId(): string {
    return subjectId
  }

  function stopStream(): void {
    stream?.stop()
    clearHistoryTimer()
  }

  return {
    observeVisibleAgentMessages,
    handleHostMessage,
    acceptConsent,
    declineConsent,
    sendMessage,
    sendAttachment,
    recoverAttachment,
    retryMessage,
    submitRating,
    handleSseFrame,
    openAttachment,
    closePreview,
    closeAndCleanup,
    setPanelOpen,
    stopStream,
    retryBootstrap: () => void runBootstrap(),
    currentState,
    currentTrustedOrigin,
    currentSubjectId,
  }
}
