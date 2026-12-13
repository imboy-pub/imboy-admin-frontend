/**
 * CSW-01R：Widget 后端合同投影/构造器单元测试（REVIEW-2 R2-4 缺口扫描落点）。
 *
 * 只覆盖既有套件未触达的导出（toCreatedSession/toSession/toWidgetMessage/
 * toPresignResult/isBareHttpsUploadUrl 已在 leaveMessage/uploader/widgetApi
 * 测试覆盖，此处不重复）。锁定的安全合同：
 *   - S3 零申报：bootstrap 请求体键集**恰好** {public_widget_id, subject_id}
 *     （organization/workspace 客户端申报即 400 server_derived_key_rejected）；
 *   - 凭证投影 fail-closed：bootstrap 响应缺 secret → null（visit token 绝不伪造）；
 *   - object_hash 形状 = 64 位**小写** hex（PUT 后服务端复核合同）；
 *   - 附件 content 路径零凭证（token 只走 header，路径/查询串不含）。
 */
import { describe, expect, it } from 'bun:test'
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
  buildSendMessageBody,
  buildSsePath,
  buildWalMessagesPath,
  isValidExpectedVersion,
  isValidRatingScore,
  isValidSha256Hex,
  toBootstrapResult,
  toBrand,
  toHistoryDiscover,
  toMessageList,
  toWalHistoryPage,
  toWidgetMessage,
  toSessionList,
  reclaimedThroughSeq,
  WAL_HISTORY_PAGE_LIMIT,
} from './contract'

it('preserves backend epoch seconds in both history and nested send results', () => {
  const row = { id: '1', sender_type: 'contact', created_at: 1789600000 }
  expect(toWidgetMessage(row)?.createdAt).toBe('2026-09-16T23:06:40.000Z')
  expect(toWidgetMessage({ message: row })?.createdAt).toBe('2026-09-16T23:06:40.000Z')
})

const SCOPE = { installationId: '72057594037928001' }
const HASH = 'a'.repeat(64)

describe('出站构造器：S3 零申报合同（键集恰好）', () => {
  it('buildBootstrapBody 键集恰好 {public_widget_id, subject_id}——org/workspace 键不存在', () => {
    const body = buildBootstrapBody({ publicWidgetId: '702000000000000101', subjectId: 'browser-1' })
    expect(Object.keys(body).sort()).toEqual(['public_widget_id', 'subject_id'])
  })

  it('buildCreateSessionBody 只携带 installation_id（bootstrap 响应派生值）', () => {
    expect(buildCreateSessionBody(SCOPE)).toEqual({ installation_id: SCOPE.installationId })
  })

  it('buildPresignBody 键集恰好 4 键（多出的键会被后端 400）', () => {
    const body = buildPresignBody(SCOPE, { mime: 'text/plain', sizeBytes: 11, objectHash: HASH })
    expect(Object.keys(body).sort()).toEqual(['installation_id', 'mime', 'object_hash', 'size_bytes'])
    expect(body.size_bytes).toBe(11)
  })

  it('buildConfirmBody 恰好 {installation_id, object_key, attempt_id?}（V3-C04 direct）', () => {
    expect(buildConfirmBody(SCOPE, 'eb/1/2/20260101/a.txt', 2)).toEqual({ installation_id: SCOPE.installationId, object_key: 'eb/1/2/20260101/a.txt', attempt_id: 2 })
    expect(buildConfirmBody(SCOPE, 'eb/1/2/20260101/a.txt', null)).toEqual({ installation_id: SCOPE.installationId, object_key: 'eb/1/2/20260101/a.txt' })
  })

  it('buildSendMessageBody 携带幂等键 client_msg_id；buildRatingBody 携带 CAS expected_version', () => {
    expect(buildSendMessageBody(SCOPE, 'cmid-1', '你好')).toEqual({
      installation_id: SCOPE.installationId,
      client_msg_id: 'cmid-1',
      body: '你好',
    })
    expect(buildRatingBody(SCOPE, 5, 3)).toEqual({
      installation_id: SCOPE.installationId,
      rating: 5,
      expected_version: 3,
    })
  })

  it('buildAssetMessageBody：空 asset_ids 不带该键（与纯文本同形）；非空时过滤空串', () => {
    const plain = buildAssetMessageBody(SCOPE, 'cmid-2', '纯文本', [])
    expect('asset_ids' in plain).toBe(false)
    const withAssets = buildAssetMessageBody(SCOPE, 'cmid-3', '带附件', ['1', '', '2'])
    expect(withAssets.asset_ids).toEqual(['1', '2'])
  })
})

describe('路径/查询串构造：零凭证 + 形状稳定', () => {
  it('buildScopeQuery 恒含 installation_id；after_id/limit 仅在有效值时出现；空 extras → 空串', () => {
    expect(buildScopeQuery(SCOPE)).toBe(`?installation_id=${SCOPE.installationId}`)
    expect(buildScopeQuery(SCOPE, { afterId: '9', limit: 20 })).toBe(
      `?installation_id=${SCOPE.installationId}&after_id=9&limit=20`,
    )
    // 非法 limit（0/负/非整数）与空 after_id 不产生键
    expect(buildScopeQuery(SCOPE, { afterId: '', limit: 0 })).toBe(`?installation_id=${SCOPE.installationId}`)
    expect(buildScopeQuery(SCOPE, { afterId: null, limit: 1.5 })).toBe(`?installation_id=${SCOPE.installationId}`)
  })

  it('buildMessagesPath/buildSsePath 对 sessionId 做 encodeURIComponent', () => {
    expect(buildMessagesPath('s/1', SCOPE)).toBe(
      `/api/v1/cs/widget/sessions/s%2F1/messages?installation_id=${SCOPE.installationId}`,
    )
    expect(buildSsePath('s1', SCOPE)).toBe(
      `/api/v1/cs/widget/sessions/s1/events?installation_id=${SCOPE.installationId}`,
    )
  })

  it('buildAssetContentPath 零凭证：路径+查询串只有 installation_id，token 绝不出现', () => {
    const path = buildAssetContentPath('s1', 'a1', SCOPE)
    expect(path).toBe(`/api/v1/cs/widget/sessions/s1/assets/a1/content?installation_id=${SCOPE.installationId}`)
    expect(path.toLowerCase()).not.toContain('token')
    expect(path.toLowerCase()).not.toContain('secret')
  })
})

describe('凭证投影 fail-closed：toBootstrapResult', () => {
  const full = {
    installation_id: '72057594037928001',
    public_widget_id: '702000000000000101',
    display_name: 'Imboy Shop',
    consent_version: '1',
    branding: { display_name: '店', primary_color: '#0066ff', welcome_text: '欢迎' },
    contact_id: '72057594037927936',
    secret: 's3cr3t-once',
    reused: false,
  }

  it('全键响应完整投影；visitToken 取自 secret；branding 走白名单投影', () => {
    const r = toBootstrapResult(full)
    expect(r).not.toBeNull()
    expect(r!.visitToken).toBe('s3cr3t-once')
    expect(r!.installationId).toBe(full.installation_id)
    expect(r!.branding).toEqual({ displayName: '店', primaryColor: '#0066ff', welcomeText: '欢迎' })
  })

  it('缺 secret / installation_id / contact_id 任一 → null（凭证三件套绝不伪造）', () => {
    expect(toBootstrapResult({ ...full, secret: '' })).toBeNull()
    expect(toBootstrapResult({ ...full, installation_id: '' })).toBeNull()
    expect(toBootstrapResult({ ...full, contact_id: '' })).toBeNull()
    expect(toBootstrapResult(null)).toBeNull()
    expect(toBootstrapResult('not-a-record')).toBeNull()
  })

  it('reused 仅严格 true 才为 true（truthy 非布尔值均按 false 投影）', () => {
    expect(toBootstrapResult({ ...full, reused: true })!.reused).toBe(true)
    expect(toBootstrapResult({ ...full, reused: 'true' })!.reused).toBe(false)
    expect(toBootstrapResult({ ...full, reused: 1 })!.reused).toBe(false)
  })
})

describe('品牌投影 fail-closed：toBrand', () => {
  it('非对象输入 → 默认品牌（在线客服，无色无欢迎语）', () => {
    expect(toBrand(undefined)).toEqual({ displayName: '在线客服', primaryColor: null, welcomeText: null })
  })

  it('颜色形状 #rgb~#rrggbbaa 放行，非法形状归 null；空名回落默认', () => {
    expect(toBrand({ primary_color: '#ff0', display_name: '  ' }).primaryColor).toBe('#ff0')
    expect(toBrand({ primary_color: '#FF00AA12' }).primaryColor).toBe('#FF00AA12')
    expect(toBrand({ primary_color: 'red' }).primaryColor).toBeNull()
    expect(toBrand({ primary_color: '#0066ff; url(x)' }).primaryColor).toBeNull()
    expect(toBrand({ display_name: '  ' }).displayName).toBe('在线客服')
  })
})

describe('列表投影：toSessionList / toMessageList（两形兼容 + 逐项过滤）', () => {
  it('toSessionList 接受裸数组与 {sessions} 包裹，非法行丢弃，非数组 → []', () => {
    const rows = [{ id: '1', status: 'active', version: 2, agents_online: true }, { junk: true }]
    expect(toSessionList(rows)).toHaveLength(1)
    expect(toSessionList({ sessions: rows })).toHaveLength(1)
    expect(toSessionList('nope')).toEqual([])
    expect(toSessionList({ sessions: 'nope' })).toEqual([])
  })

  it('toMessageList 接受裸数组与 {messages}；{message} 解包是逐行合同（行级嵌套形）', () => {
    const row = { id: '9', sender_type: 'contact', body: 'hi', assets: [] }
    expect(toMessageList([row, { id: '' }])).toHaveLength(1)
    expect(toMessageList({ messages: [row] })).toHaveLength(1)
    // 单发响应载荷 {message:{...}} 出现在**行**位置时解包（P1-E2E-01 两形兼容）
    expect(toMessageList([{ message: row }])).toHaveLength(1)
    expect(toMessageList({ message: row })).toEqual([])
    // 缺 sender_type 的行 fail-closed 丢弃
    expect(toMessageList([{ id: '9', body: 'hi' }])).toEqual([])
  })
})

describe('评分与哈希形状门', () => {
  it('isValidRatingScore 仅 1..5 安全整数', () => {
    for (const ok of [1, 3, 5]) expect(isValidRatingScore(ok)).toBe(true)
    for (const bad of [0, 6, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isValidRatingScore(bad)).toBe(false)
    }
  })

  it('isValidExpectedVersion 仅正安全整数（CAS 版本）', () => {
    expect(isValidExpectedVersion(1)).toBe(true)
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(isValidExpectedVersion(bad)).toBe(false)
  })

  it('isValidSha256Hex 仅 64 位小写 hex（大写/短串/非 hex 拒绝）', () => {
    expect(isValidSha256Hex('a'.repeat(64))).toBe(true)
    expect(isValidSha256Hex('0123456789abcdef'.repeat(4))).toBe(true)
    expect(isValidSha256Hex('A'.repeat(64))).toBe(false)
    expect(isValidSha256Hex('a'.repeat(63))).toBe(false)
    expect(isValidSha256Hex(`${'g'.repeat(63)}a`)).toBe(false)
  })
})

/** PG30 门禁②：WAL 历史读面（discover / after_seq 分页 / 已回收窗口）。 */
describe('PG30 门禁②：WAL 历史读面投影与路径', () => {
  const SCOPE = { installationId: '72057594037928001' }
  const ROW = { id: '72057594037927940', sender_type: 'business_identity', body: 'hi', partition_seq: 3 }
  const GOOD = { messages: [ROW], head: 9, through_seq: 5, next_after_seq: 3, has_more: true }

  it('toHistoryDiscover：模式与游标键成对才放行', () => {
    expect(toHistoryDiscover({ history_mode: 'wal', cursor: 'after_seq' })).toEqual({ historyMode: 'wal', cursor: 'after_seq' })
    expect(toHistoryDiscover({ history_mode: 'canonical', cursor: 'after_id' })).toEqual({ historyMode: 'canonical', cursor: 'after_id' })
    for (const bad of [null, [], {}, { history_mode: 'wal' }, { history_mode: 'wal', cursor: 'after_id' },
      { history_mode: 'canonical', cursor: 'after_seq' }, { history_mode: 'pg', cursor: 'after_id' }]) {
      expect(toHistoryDiscover(bad)).toBeNull()
    }
  })

  it('toWalHistoryPage：合法页投影（partition_seq → partitionSeq；tombstones 可选；recover 页无 head）', () => {
    expect(toWalHistoryPage(GOOD)).toEqual({
      messages: [expect.objectContaining({ id: ROW.id, partitionSeq: 3 })],
      tombstones: [], nextAfterSeq: 3, throughSeq: 5, head: 9, hasMore: true,
    })
    const tombstone = { id: '72057594037927941', partition_seq: 2, status: 'hidden' }
    expect(toWalHistoryPage({ messages: [], tombstones: [tombstone], through_seq: 2, next_after_seq: 2, has_more: false })).toEqual({
      messages: [], tombstones: [{ id: tombstone.id, partitionSeq: 2, status: 'hidden' }],
      nextAfterSeq: 2, throughSeq: 2, head: null, hasMore: false,
    })
    // 数字串序号（出站整数被编为字符串的形态）同样接受。
    expect(toWalHistoryPage({ ...GOOD, next_after_seq: '3', through_seq: '5', head: '9' })?.nextAfterSeq).toBe(3)
  })

  it('toWalHistoryPage fail-closed：不变量破坏 / 行形状非法 / 非整数序号一律整页拒收', () => {
    const bad: unknown[] = [
      null, [], 'x',
      { ...GOOD, has_more: false },
      { ...GOOD, has_more: 'true' },
      { ...GOOD, next_after_seq: 6 },
      { ...GOOD, through_seq: 10 },
      { ...GOOD, next_after_seq: -1 },
      { ...GOOD, next_after_seq: 1.5 },
      { ...GOOD, next_after_seq: null },
      { ...GOOD, head: 'x' },
      { ...GOOD, messages: [{ id: '', sender_type: 'business_identity' }] },
      { ...GOOD, messages: [{ id: '1' }] },
      { ...GOOD, messages: {} },
      { ...GOOD, tombstones: {} },
      { ...GOOD, tombstones: [{ partition_seq: 2 }] },
      { ...GOOD, tombstones: [{ id: '1', partition_seq: -2, status: 'hidden' }] },
    ]
    for (const raw of bad) expect(toWalHistoryPage(raw)).toBeNull()
  })

  it('reclaimedThroughSeq：只认 payload.reclaimed_through_seq 非负整数', () => {
    expect(reclaimedThroughSeq({ reclaimed_through_seq: '900' })).toBe(900)
    expect(reclaimedThroughSeq({ reclaimed_through_seq: 7 })).toBe(7)
    expect(reclaimedThroughSeq({})).toBeNull()
    expect(reclaimedThroughSeq(null)).toBeNull()
    expect(reclaimedThroughSeq({ reclaimed_through_seq: '-1' })).toBeNull()
  })

  it('路径：discover 只带 installation_id + history_mode；WAL 页带 after_seq/limit（recover 加 history_mode + through_seq）', () => {
    const discover = new URL(buildDiscoverPath('72', SCOPE), 'http://localhost')
    expect(discover.pathname).toBe('/api/v1/cs/widget/sessions/72/messages')
    expect([...discover.searchParams.entries()].sort()).toEqual([
      ['history_mode', 'discover'], ['installation_id', '72057594037928001'],
    ])
    const wal = new URL(buildWalMessagesPath('72', SCOPE, { afterSeq: 3 }), 'http://localhost').searchParams
    expect(wal.get('installation_id')).toBe('72057594037928001')
    expect(wal.get('after_seq')).toBe('3')
    expect(wal.get('limit')).toBe(String(WAL_HISTORY_PAGE_LIMIT))
    expect(wal.has('history_mode')).toBe(false)
    expect(wal.has('through_seq')).toBe(false)
    expect(wal.has('after_id')).toBe(false)
    const recover = new URL(buildWalMessagesPath('72', SCOPE, { afterSeq: 3, throughSeq: 9, recover: true, limit: 8 }), 'http://localhost').searchParams
    expect(recover.get('history_mode')).toBe('recover')
    expect(recover.get('through_seq')).toBe('9')
    expect(recover.get('limit')).toBe('8')
  })
})
