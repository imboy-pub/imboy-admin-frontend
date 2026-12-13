import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test, type Frame, type Page } from '@playwright/test'

/**
 * PG30 门禁② E2E：Widget 历史自动恢复（真实 dist-widget 构建产物 + 真实浏览器）。
 *
 * ⚠️ 桩=E2E 替身声明：`/api/v1/cs/widget/*` 由**有状态**后端替身按冻结合同形状应答
 * （含 PG30 新增的 `history_mode=discover` 路由协商与 `after_seq` 分区序号分页）；
 * 真实后端 + 物理停库的联合证据见 imboy 仓 `docs/engineering/pg30-status.json`。
 *
 * 覆盖验收点：
 * - PG30-②-E01（读失败不推进游标）：停库期间 widget message 帧触发的读 503，
 *   游标不跳到帧的消息 id——恢复后仍从原读窗口读回，帧消息与停库期间的坐席消息不丢；
 * - PG30-②-E02（重连自动补读）：SSE 断开重连恢复 online 后自动重新协商路由并补读，
 *   无需访客任何操作；
 * - PG30-②-E03（WAL 路由）：discover=wal → after_seq 逐页续传；该路由 SSE 不派发
 *   message 帧（后端流轮询只认 after_id），新消息由客户端轮询补回。
 */

// tests/e2e/widget-cs-pg30-recovery.spec.ts → 仓库根在两级之上
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIST_WIDGET = path.join(REPO_ROOT, 'dist-widget')

type Artifacts = { loaderJs: string; appHtml: string; appJs: string }

/** 读取 `bun run build:widget` 产物（经 manifest 解析内容 hash 文件名）；缺失即 skip。 */
function requireArtifacts(): Artifacts {
  const loaderJsPath = path.join(DIST_WIDGET, 'loader.js')
  const appHtmlPath = path.join(DIST_WIDGET, 'widget', 'index.html')
  const manifestPath = path.join(DIST_WIDGET, 'manifest.json')
  let appJsPath = path.join(DIST_WIDGET, 'assets', 'cs-widget.js')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: Array<{ path?: string }> }
      appJsPath = path.join(
        DIST_WIDGET,
        manifest.files?.find((f) => f.path?.startsWith('assets/cs-widget-') && f.path.endsWith('.js'))?.path ?? appJsPath
      )
    } catch {
      // manifest 损坏时回落原路径，由下方 skip 兜底
    }
  }
  const ready = existsSync(loaderJsPath) && existsSync(appHtmlPath) && existsSync(appJsPath)
  test.skip(!ready, '缺少 dist-widget 产物：请先运行 bun run build:widget')
  return {
    loaderJs: readFileSync(loaderJsPath, 'utf8'),
    appHtml: readFileSync(appHtmlPath, 'utf8'),
    appJs: readFileSync(appJsPath, 'utf8'),
  }
}

const PUBLIC_WIDGET_ID = '72057594037928003'
const SESSION_ID = '72057594037927936'
const INSTALLATION_ID = '72057594037928001'
const CONTACT_ID = '72057594037928002'

/** 消息 id（TSID 单调）：M1 < M2 < M3。 */
const M1 = '72057594037927940'
const M2 = '72057594037927941'
const M3 = '72057594037927942'

type Read = { kind: 'discover' | 'after_id' | 'after_seq'; cursor: string | null; status: number }

function envelope(payload: unknown): string {
  return JSON.stringify({ code: 0, msg: 'success', payload })
}

/** 后端错误信封（elib_response:error_with_status：{code,msg,payload}）。 */
function errorEnvelope(status: number, msg: string): string {
  return JSON.stringify({ code: status, msg, payload: {} })
}

function agentRow(id: string, body: string): Record<string, unknown> {
  return {
    id,
    sender_type: 'business_identity',
    sender_contact_id: null,
    client_msg_id: null,
    body,
    created_at: '2026-12-13T12:00:00Z',
    assets: [],
  }
}

/**
 * 有状态后端替身。
 * - canonical：历史按 after_id 键集（裸数组载荷）；
 * - wal：历史按分区序号分页（每页 2 条；不变量 has_more === next_after_seq < through_seq ≤ head）；
 * - historyDown：模拟 PG 停库——messages/discover 一律 503 cs_journal_unavailable，
 *   已建立的 SSE 流不受影响（后端流轮询失败为非致命，与真实行为一致）。
 */
function createBackend() {
  const state = {
    mode: 'canonical' as 'wal' | 'canonical',
    historyDown: false,
    history: [] as Array<Record<string, unknown>>,
    wal: [] as Array<{ seq: number; row: Record<string, unknown> }>,
    reads: [] as Read[],
    /** 待下发的 widget message 帧（消息 id）；每次新 SSE 连接取空。 */
    pendingFrames: [] as string[],
    /** recycle = 读完即结束（触发客户端重连）；hang = 永不应答（连接悬挂，永不 online）。 */
    sseMode: 'recycle' as 'recycle' | 'hang',
    sseConnections: 0,
    framesDelivered: 0,
  }

  function historyGet(url: string): { status: number; body: string } {
    const params = new URL(url).searchParams
    const kind: Read['kind'] =
      params.get('history_mode') === 'discover' ? 'discover' : params.has('after_seq') ? 'after_seq' : 'after_id'
    const cursor = kind === 'discover' ? null : (params.get('after_seq') ?? params.get('after_id'))
    if (state.historyDown) {
      state.reads.push({ kind, cursor, status: 503 })
      return { status: 503, body: errorEnvelope(503, 'cs_journal_unavailable') }
    }
    if (kind === 'discover') {
      state.reads.push({ kind, cursor, status: 200 })
      const wal = state.mode === 'wal'
      return { status: 200, body: envelope({ history_mode: state.mode, cursor: wal ? 'after_seq' : 'after_id' }) }
    }
    if (kind === 'after_seq') {
      state.reads.push({ kind, cursor, status: 200 })
      const after = Number(cursor)
      const slice = state.wal.filter((entry) => entry.seq > after).slice(0, 2)
      const head = state.wal.at(-1)?.seq ?? 0
      const next = slice.at(-1)?.seq ?? after
      return {
        status: 200,
        body: envelope({
          messages: slice.map((entry) => entry.row),
          head,
          through_seq: head,
          next_after_seq: next,
          has_more: next < head,
        }),
      }
    }
    state.reads.push({ kind, cursor, status: 200 })
    const rows = cursor === null ? [...state.history] : state.history.filter((row) => BigInt(String(row.id)) > BigInt(cursor))
    return { status: 200, body: envelope(rows) }
  }

  function sseBody(): string {
    const frames = state.pendingFrames.splice(0)
    state.framesDelivered += frames.length
    return [
      'retry: 500',
      'event: state',
      `data: ${JSON.stringify({ resource: 'cs.session', session_id: SESSION_ID, status: 'active' })}`,
      '',
      ...frames.flatMap((id) => [`id: ${id}`, 'event: message', `data: ${JSON.stringify({ id })}`, '']),
      '',
    ].join('\n')
  }

  return { state, historyGet, sseBody }
}

/** 按冻结合同形状桩出 Widget API 与静态产物路由（宿主页 = loader snippet + iframe）。 */
async function stubWidgetRoutes(page: Page, artifacts: Artifacts, backend: ReturnType<typeof createBackend>): Promise<void> {
  await page.route('**/cs-host-fixture.html', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: [
        '<!doctype html>',
        '<html lang="zh-CN"><head><meta charset="utf-8"><title>PG30 宿主页</title></head><body>',
        '<h1>商城商品页（宿主内容）</h1>',
        `  <script async src="/loader.js" data-widget-id="${PUBLIC_WIDGET_ID}"></script>`,
        '</body></html>',
      ].join('\n'),
    })
  )
  await page.route('**/loader.js', (route) =>
    route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: artifacts.loaderJs })
  )
  await page.route(`**/w/${PUBLIC_WIDGET_ID}`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: artifacts.appHtml })
  )
  await page.route('**/assets/cs-widget*.js', (route) =>
    route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: artifacts.appJs })
  )

  await page.route('**/api/v1/cs/widget/bootstrap', (route) =>
    route.fulfill({
      contentType: 'application/json',
      // consent_version 空 = 无同意门，直接进入聊天。
      body: envelope({
        installation_id: INSTALLATION_ID,
        public_widget_id: PUBLIC_WIDGET_ID,
        display_name: 'PG30 商城客服',
        consent_version: '',
        branding: { display_name: 'PG30 商城客服', primary_color: '#2563eb', welcome_text: '您好' },
        contact_id: CONTACT_ID,
        secret: 'e2e-visit-token-stub',
        reused: false,
      }),
    })
  )
  await page.route('**/api/v1/cs/widget/sessions*', (route) => {
    const request = route.request()
    void route.fulfill({
      contentType: 'application/json',
      body: envelope(request.method() === 'POST'
        ? { session_id: SESSION_ID, status: 'queued' }
        : [{ id: SESSION_ID, status: 'active', version: 2 }]),
    })
  })
  await page.route('**/api/v1/cs/widget/sessions/*/messages*', (route) => {
    const request = route.request()
    if (request.method() !== 'GET') {
      // PATCH 阅读确认（回执面不在本 spec 范围）：按合同回执形状应答。
      const sent = request.postDataJSON() as { message_ids: string[] }
      void route.fulfill({
        contentType: 'application/json',
        body: envelope({
          session_id: SESSION_ID,
          highest_confirmed_id: sent.message_ids[0],
          receipts: sent.message_ids.map((id) => ({ message_id: id, read_at: '2026-12-13T12:00:00Z' })),
        }),
      })
      return
    }
    const reply = backend.historyGet(request.url())
    void route.fulfill({ status: reply.status, contentType: 'application/json', body: reply.body })
  })
  await page.route('**/api/v1/cs/widget/sessions/*/events*', (route) => {
    if (backend.state.sseMode === 'hang') return // 悬挂：永不 online、无帧
    backend.state.sseConnections += 1
    void route.fulfill({ contentType: 'text/event-stream', body: backend.sseBody() })
  })
}

/** 打开宿主页 → 启动器 → iframe 聊天应用；返回 iframe 内 Frame。 */
async function openChat(page: Page): Promise<Frame> {
  await page.goto('/cs-host-fixture.html')
  await page.locator('[data-testid="cs-widget-launcher"]').click()
  const iframe = page.locator('[data-testid="cs-widget-iframe"]')
  await expect(iframe).toBeVisible()
  const frame = iframe.contentFrame()
  if (frame === null) throw new Error('widget iframe 尚未建立文档')
  await expect(frame.getByTestId('cs-message-list')).toBeAttached()
  return frame
}

test.describe('PG30 门禁②：Widget 历史自动恢复', () => {
  test('E01+E02：停库期间读失败不推进游标；恢复后重连自动补读，消息不丢', async ({ page }) => {
    const artifacts = requireArtifacts()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    const backend = createBackend()
    backend.state.history.push(agentRow(M1, 'm1 已读'), agentRow(M2, 'm2 已读'))
    await stubWidgetRoutes(page, artifacts, backend)
    const chat = await openChat(page)

    // 初始历史 + 路由协商（discover → canonical/after_id）。
    await expect(chat.locator('.cs-msg', { hasText: 'm1 已读' })).toBeVisible({ timeout: 20_000 })
    await expect(chat.locator('.cs-msg', { hasText: 'm2 已读' })).toBeVisible()
    expect(backend.state.reads[0]).toMatchObject({ kind: 'discover', status: 200 })

    // 停库：历史读 503。此时下发一帧（id=M3，大于当前游标 M2）——读必然失败。
    backend.state.historyDown = true
    backend.state.pendingFrames.push(M3)
    await expect.poll(() => backend.state.framesDelivered, { timeout: 20_000 }).toBe(1)
    await expect
      .poll(() => backend.state.reads.filter((read) => read.status === 503 && read.kind === 'after_id').length, { timeout: 20_000 })
      .toBeGreaterThan(0)
    // E01：停库期间每一次增量读都仍从 M2 之后开始——游标没有被帧 id（M3）推走。
    const outageIncrements = backend.state.reads.filter((read) => read.status === 503 && read.kind === 'after_id')
    expect(outageIncrements.length).toBeGreaterThan(0)
    for (const read of outageIncrements) expect(read.cursor).toBe(M2)

    // 恢复：M3 即停库期间到达的坐席消息；无任何访客操作，自动补读。
    backend.state.historyDown = false
    backend.state.history.push(agentRow(M3, 'm3 停库期间到达'))
    await expect(chat.locator('.cs-msg', { hasText: 'm3 停库期间到达' })).toBeVisible({ timeout: 20_000 })
    // E02：恢复后的补读正是从停库前的游标 M2 续读。
    expect(backend.state.reads.some((read) => read.status === 200 && read.kind === 'after_id' && read.cursor === M2)).toBe(true)
    // 读到 M3 之后游标前进到 M3：后续增量读不再从 M2 重复读；消息不重复渲染。
    await expect
      .poll(() => backend.state.reads.some((read) => read.status === 200 && read.kind === 'after_id' && read.cursor === M3), { timeout: 20_000 })
      .toBe(true)
    await expect(chat.locator('.cs-msg', { hasText: 'm3 停库期间到达' })).toHaveCount(1)
    expect(pageErrors).toEqual([])
  })

  test('E03：WAL 路由——discover=wal → after_seq 逐页续传；SSE 无 message 帧，新消息由轮询补回', async ({ page }) => {
    const artifacts = requireArtifacts()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    const backend = createBackend()
    backend.state.mode = 'wal'
    backend.state.sseMode = 'hang'
    const walRow = (seq: number, body: string): Record<string, unknown> => ({ ...agentRow(`7205759403792794${seq - 1}`, body), partition_seq: seq })
    backend.state.wal.push(
      { seq: 1, row: walRow(1, 'w1 甲') },
      { seq: 2, row: walRow(2, 'w2 乙') },
      { seq: 3, row: walRow(3, 'w3 丙') }
    )
    await stubWidgetRoutes(page, artifacts, backend)
    const chat = await openChat(page)

    for (const text of ['w1 甲', 'w2 乙', 'w3 丙']) {
      await expect(chat.locator('.cs-msg', { hasText: text })).toBeVisible({ timeout: 20_000 })
    }
    // discover=wal 后只走 after_seq：0 → 2（每页 2 条，页成功才推进；第二页读完
    // has_more=false 即停，游标停在 3，等下一轮轮询）。
    const seqReads = backend.state.reads.filter((read) => read.kind === 'after_seq').map((read) => read.cursor)
    expect(seqReads.slice(0, 2)).toEqual(['0', '2'])
    expect(backend.state.reads.some((read) => read.kind === 'discover')).toBe(true)
    expect(backend.state.reads.some((read) => read.kind === 'after_id')).toBe(false)

    // 新的 WAL 事件：没有任何 SSE 帧（流悬挂），只能由客户端轮询发现。
    backend.state.wal.push({ seq: 4, row: walRow(4, 'w4 轮询补回') })
    await expect(chat.locator('.cs-msg', { hasText: 'w4 轮询补回' })).toBeVisible({ timeout: 20_000 })
    // 轮询从停下的游标 3 续读，补回 seq 4；读完游标前进到 4。
    const seqReadsAfterPoll = backend.state.reads.filter((read) => read.kind === 'after_seq').map((read) => read.cursor)
    expect(seqReadsAfterPoll.slice(0, 3)).toEqual(['0', '2', '3'])
    // 第二轮轮询从新游标 4 续读（不回读旧页）。
    backend.state.wal.push({ seq: 5, row: walRow(5, 'w5 第二轮轮询') })
    await expect(chat.locator('.cs-msg', { hasText: 'w5 第二轮轮询' })).toBeVisible({ timeout: 20_000 })
    const seqReadsSecondPoll = backend.state.reads.filter((read) => read.kind === 'after_seq').map((read) => read.cursor)
    expect(seqReadsSecondPoll.slice(0, 4)).toEqual(['0', '2', '3', '4'])
    expect(backend.state.framesDelivered).toBe(0)
    expect(backend.state.sseConnections).toBe(0)
    await expect(chat.locator('.cs-msg')).toHaveCount(5)
    expect(pageErrors).toEqual([])
  })
})
