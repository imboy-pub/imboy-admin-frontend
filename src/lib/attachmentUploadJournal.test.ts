import { installAttachmentLocksShim } from '@/test/attachmentJournalFixture'
installAttachmentLocksShim()
import { afterAll, describe, expect, it } from 'bun:test'
import {
  parseUploadSession,
  resumeUpload,
  uploadJournal,
  assertS3DownloadTarget,
  fetchS3Download,
  fetchS3DownloadWithRemint,
  isS3GrantExpired,
  parseS3DownloadGrant,
  S3DownloadError,
  type DirectUploadGrant,
  type S3DownloadGrant,
  type UploadSession,
} from './attachmentUploadJournal'

// journal key 的读取顺序是 globalThis.location?.origin 优先；bun 单进程连跑全部
// 测试文件，此处 define 的假 location 若不恢复会泄漏给后续 JSDOM 环境的测试文件
// （如 seatSend.attachmentRecovery），破坏其 location.href 依赖。
const ORIGINAL_LOCATION_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis, 'location')
Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://admin.example' } })
afterAll(() => {
  if (ORIGINAL_LOCATION_DESCRIPTOR) {
    Object.defineProperty(globalThis, 'location', ORIGINAL_LOCATION_DESCRIPTOR)
  } else {
    delete (globalThis as { location?: unknown }).location
  }
})

const CHECKSUM = 'A'.repeat(43) + '='
const OBJECT_KEY = 'eb/1/2/20260101/aabbccdd.txt'

function wireGrant(url: string, extra: Record<string, string> = {}): Record<string, unknown> {
  return {
    transport: 's3_put', method: 'PUT', url,
    required_headers: [
      { key: 'Content-Type', value: 'text/plain' },
      { key: 'x-amz-checksum-sha256', value: CHECKSUM },
      ...Object.entries(extra).map(([key, value]) => ({ key, value })),
    ],
    expires_in: 900,
  }
}

function grantFixture(url = 'https://store.example/secret'): DirectUploadGrant {
  return { kind: 's3_put', method: 'PUT', url, headers: { 'Content-Type': 'text/plain', 'x-amz-checksum-sha256': CHECKSUM }, expiresIn: 900 }
}

function fixture() {
  const data = new Map<string, string>()
  const storage = { getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) }, removeItem: (key: string) => { data.delete(key) }, get length() { return data.size }, key: (index: number) => [...data.keys()][index] ?? null } as Storage
  let current = true
  const journal = uploadJournal(['seat', 'user-a', 'ws-a', 'conversation'], () => current, storage)
  const file = new Blob(['abc'], { type: 'text/plain' })
  const hash = 'a'.repeat(64)
  const events: string[] = []
  const session: UploadSession = { objectKey: OBJECT_KEY, sessionState: 'registered', directState: 'GRANTED',
    attemptId: 1, grant: grantFixture(), sessionDeadline: null, stateConfirmed: false }
  const input = { journal, file, hash, clientMsgId: 'stable-message', isCurrent: () => current,
    register: async (id: string) => { events.push(`register:${id}`); return session },
    status: async () => { events.push('status'); return session },
    renew: async () => { events.push('renew'); return session },
    put: async () => { events.push('put') },
    confirm: async () => { events.push('confirm'); return { assetId: '8100000000000000001' } } }
  return { data, storage, journal, input, events, session, revoke: () => { current = false } }
}

describe('durable attachment journal', () => {
  for (const [label, upload] of [
    ['method 非 PUT', { transport: 's3_put', method: 'POST', url: 'https://store.example/put', required_headers: [{ key: 'x-amz-checksum-sha256', value: CHECKSUM }] }],
    ['缺 checksum 签名头', { transport: 's3_put', method: 'PUT', url: 'https://store.example/put', required_headers: [{ key: 'Content-Type', value: 'text/plain' }] }],
    ['注入 Authorization', wireGrant('https://store.example/put', { Authorization: 'secret' })],
    ['注入 Cookie', wireGrant('https://store.example/put', { Cookie: 'secret' })],
    ['transport 非 s3_put', { transport: 'api_byte', method: 'PUT', url: 'https://store.example/put', required_headers: [{ key: 'x-amz-checksum-sha256', value: CHECKSUM }] }],
    ['目标非 https', wireGrant('http://evil.example/put')],
  ] as const) {
    it(`会话解析拒绝非法上传目标：${label}`, () => {
      expect(() => parseUploadSession({ object_key: OBJECT_KEY, session_state: 'registered', upload })).toThrow()
    })
  }

  it('renew 换新 grant 成对传给 PUT，不复用 status 目标', async () => {
    const f = fixture()
    // 先建立已落 objectKey 的 registered 行（PUT 中断），再恢复 → renew 换新 attempt。
    await expect(resumeUpload({ ...f.input, put: async () => { throw new Error('restart') } })).rejects.toThrow()
    const renewed: UploadSession = { ...f.session, grant: grantFixture('https://store.example/renewed'), attemptId: 2 }
    const puts: DirectUploadGrant[] = []
    f.events.length = 0
    await resumeUpload({ ...f.input,
      status: async () => { f.events.push('status'); return f.session },
      renew: async () => { f.events.push('renew'); return renewed },
      put: async (grant) => { f.events.push('put'); puts.push(grant) },
      confirm: async () => { f.events.push('confirm'); return { assetId: '8100000000000000001' } } })
    expect(puts).toEqual([grantFixture('https://store.example/renewed')])
    expect(f.events).toEqual(['status', 'renew', 'put', 'confirm'])
  })
  it('checkpoints precede every next remote step and never persist credentials', async () => {
    const f = fixture()
    const row = await resumeUpload({ ...f.input, onCheckpoint: async (value) => { f.events.push(value.phase) } })
    expect(f.events.map((v) => v.startsWith('register:') ? 'register' : v)).toEqual([
      'intent', 'register', 'intent', 'registered', 'put', 'uploaded', 'confirm', 'confirmed',
    ])
    expect(row.phase).toBe('confirmed')
    expect(row.objectKey).toBe(OBJECT_KEY)
    expect([...f.data.values()].join('')).not.toContain('secret')
  })
  it('register 响应丢失（object_key 未知）→ 同 UUID 重新登记新会话', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, register: async () => { throw new Error('response lost') } })).rejects.toThrow()
    const id = f.journal.load('stable-message')!.clientUploadId
    f.events.length = 0
    const row = await resumeUpload(f.input)
    expect(row.clientUploadId).toBe(id)
    // direct 协议无 by-cid 回查：重新 register（新 objectKey），旧 RESERVED 行由 deadline GC 兜底。
    expect(f.events.map((v) => (v.startsWith('register:') ? 'register' : v))).toEqual(['register', 'put', 'confirm'])
    expect(row.objectKey).toBe(OBJECT_KEY)
  })
  it('storage denial stops before register', async () => {
    const f = fixture()
    f.storage.setItem = () => { throw new Error('quota') }
    await expect(resumeUpload(f.input)).rejects.toThrow('quota')
    expect(f.events).toEqual([])
  })
  it('checkpoint failure after PUT prevents confirm', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, onCheckpoint: async (row) => {
      if (row.phase === 'uploaded') throw new Error('checkpoint denied')
    } })).rejects.toThrow('checkpoint denied')
    expect(f.events).not.toContain('confirm')
  })
  it('restart after uploaded bytes confirms without repeating PUT', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, confirm: async () => { throw new Error('lost ACK') } })).rejects.toThrow()
    f.events.length = 0
    await resumeUpload(f.input)
    expect(f.events).toEqual(['status', 'confirm'])
  })
  it('confirmed status wins over local registered phase（幂等重放回读 assetId）', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, put: async () => { throw new Error('stopped') } })).rejects.toThrow()
    f.events.length = 0
    await resumeUpload({ ...f.input, status: async () => { f.events.push('status'); return { ...f.session, sessionState: 'confirmed' } } })
    expect(f.events).toEqual(['status', 'confirm'])
    expect(f.journal.load('stable-message')!.phase).toBe('confirmed')
  })
  it('late account callback cannot mutate journal or start PUT', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, register: async () => { f.revoke(); return f.session } })).rejects.toThrow()
    expect(f.events).toEqual([])
    expect(JSON.parse([...f.data.values()][0]!).phase).toBe('intent')
  })
  it('different reselected bytes fail before any remote action', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, register: async () => { throw new Error('lost') } })).rejects.toThrow()
    await expect(resumeUpload({ ...f.input, hash: 'b'.repeat(64) })).rejects.toThrow('不同')
    expect(f.events).toEqual([])
  })
  it('other principal and workspace cannot hydrate old journal', async () => {
    const f = fixture()
    await resumeUpload(f.input)
    expect(uploadJournal(['seat', 'user-b', 'ws-a', 'conversation'], () => true, f.storage).load('stable-message')).toBeNull()
    expect(uploadJournal(['seat', 'user-a', 'ws-b', 'conversation'], () => true, f.storage).load('stable-message')).toBeNull()
  })
  it('renew 未返回有效上传目标 fail-closed', async () => {
    const f = fixture()
    await expect(resumeUpload({ ...f.input, put: async () => { throw new Error('restart') } })).rejects.toThrow()
    f.events.length = 0
    await expect(resumeUpload({ ...f.input, renew: async () => { f.events.push('renew'); return { ...f.session, grant: null } } })).rejects.toThrow('目标')
    expect(f.events).toEqual(['status', 'renew'])
  })
  it('未知会话状态绝不当作 confirmed；定位键非法即拒绝', () => {
    expect(() => parseUploadSession({ object_key: OBJECT_KEY, session_state: 'unknown' })).toThrow()
    expect(() => parseUploadSession({ object_key: '', session_state: 'registered' })).toThrow()
    expect(() => parseUploadSession({ object_key: '../escape', session_state: 'registered' })).toThrow()
  })
  it('presign 视图 GRANTED 归一为 registered；renew CONFIRMED 幂等投影 state_confirmed', () => {
    const presign = parseUploadSession({ object_key: OBJECT_KEY, session_state: 'GRANTED', attempt_id: 1, upload: wireGrant('https://store.example/put') })
    expect(presign.sessionState).toBe('registered')
    expect(presign.grant?.url).toBe('https://store.example/put')
    const confirmed = parseUploadSession({ object_key: OBJECT_KEY, session_state: 'registered', direct_state: 'CONFIRMED', state_confirmed: true })
    expect(confirmed.stateConfirmed).toBe(true)
    expect(confirmed.grant).toBeNull()
  })
  it('same bytes in a new task allocate distinct IDs rather than inheriting the old message', async () => {
    const f = fixture()
    const first = await resumeUpload(f.input)
    const second = await resumeUpload({ ...f.input, clientMsgId: 'new-message' })
    expect(second.clientMsgId).toBe('new-message')
    expect(second.clientUploadId).not.toBe(first.clientUploadId)
    expect(f.journal.list()).toHaveLength(2)
  })
  it('late removal names the exact task and cannot delete another task', async () => {
    const f = fixture()
    const first = await resumeUpload(f.input)
    const second = await resumeUpload({ ...f.input, clientMsgId: 'new-message' })
    await f.journal.remove(first.clientMsgId, first.clientUploadId)
    expect(f.journal.load(second.clientMsgId)?.clientUploadId).toBe(second.clientUploadId)
    await expect(f.journal.remove(second.clientMsgId, first.clientUploadId)).rejects.toThrow('身份冲突')
    expect(f.journal.load(second.clientMsgId)?.clientUploadId).toBe(second.clientUploadId)
  })
  it('stale checkpoint cannot overwrite the same task with another upload UUID', async () => {
    const f = fixture()
    const row = await resumeUpload(f.input)
    await expect(f.journal.save({ ...row, clientUploadId: crypto.randomUUID() })).rejects.toThrow('身份冲突')
    expect(f.journal.load(row.clientMsgId)?.clientUploadId).toBe(row.clientUploadId)
  })
  it('objectKey 一旦落定不可变更（跨会话漂移拒绝）', async () => {
    const f = fixture()
    const row = await resumeUpload(f.input)
    await expect(f.journal.save({ ...row, objectKey: 'eb/9/9/20300101/other.txt' })).rejects.toThrow('身份冲突')
    expect(f.journal.load(row.clientMsgId)?.objectKey).toBe(OBJECT_KEY)
  })

  it('unavailable browser task lock blocks before register', async () => {
    const f = fixture()
    const journal = uploadJournal(['seat', 'user-a', 'ws-a', 'conversation'], () => true, f.storage,
      async () => { throw new Error('another page owns task lock') })
    await expect(resumeUpload({ ...f.input, journal })).rejects.toThrow('task lock')
    expect(f.events).toEqual([])
  })

  it('whole remote operation excludes a second owner until the first operation settles', async () => {
    const f = fixture()
    let release!: () => void
    const waiting = new Promise<void>((resolve) => { release = resolve })
    let remoteActions = 0
    const first = f.journal.run('stable-message', async () => {
      remoteActions += 1
      await waiting
      remoteActions += 1
    })
    await Promise.resolve()
    const other = uploadJournal(['seat', 'user-a', 'ws-a', 'conversation'], () => true, f.storage)
    await expect(other.run('stable-message', async () => { remoteActions += 100 })).rejects.toThrow('另一个页面')
    expect(remoteActions).toBe(1)
    release()
    await first
    expect(remoteActions).toBe(2)
    await other.run('stable-message', async () => { remoteActions += 1 })
    expect(remoteActions).toBe(3)
  })

})

it('dispatch intent survives restart and stale ready checkpoint cannot roll it back', async () => {
  const f = fixture()
  const row = await resumeUpload(f.input)
  expect(row.dispatchState).toBe('ready')
  await f.journal.save({ ...row, dispatchState: 'dispatch_intent' })
  await expect(f.journal.save(row)).rejects.toThrow('不可回退')
  expect(f.journal.load(row.clientMsgId)?.dispatchState).toBe('dispatch_intent')
  expect([...f.data.values()].join('')).not.toContain('secret')
})

describe('atomic confirmed message retarget', () => {
  async function ready() {
    const f = fixture()
    const row = await resumeUpload(f.input)
    return { ...f, row: { ...row, journalId: row.clientMsgId } }
  }
  it('keeps one physical record and rejects stale writes after restart', async () => {
    const f = await ready()
    const keys = [...f.data.keys()]
    const next = await f.journal.retarget(f.row.journalId, f.row.clientMsgId, f.row.clientUploadId, 'edited-message')
    expect([...f.data.keys()]).toEqual(keys)
    expect(f.journal.list().map((row) => row.clientMsgId)).toEqual(['edited-message'])
    expect(f.journal.load(f.row.clientMsgId)).toBeNull()
    expect(next.clientUploadId).toBe(f.row.clientUploadId)
    await expect(f.journal.save(f.row)).rejects.toThrow('消息任务已切换')
    await expect(f.journal.run(f.row.clientMsgId, async () => { throw new Error('must not run') })).rejects.toThrow('旧页面')
    await f.journal.remove(f.row.clientMsgId, f.row.clientUploadId)
    expect(f.journal.load('edited-message')).not.toBeNull()
  })
  it('failed atomic write preserves the sole original ready task', async () => {
    const f = await ready()
    f.storage.setItem = () => { throw new Error('quota') }
    await expect(f.journal.retarget(f.row.journalId, f.row.clientMsgId, f.row.clientUploadId, 'edited-message')).rejects.toThrow('quota')
    expect(f.journal.list().map((row) => row.clientMsgId)).toEqual([f.row.clientMsgId])
    expect(f.journal.load(f.row.clientMsgId)?.dispatchState).toBe('ready')
  })
  it('unknown, conflicting target and wrong upload UUID cannot retarget', async () => {
    const f = await ready()
    await expect(f.journal.retarget(f.row.journalId, f.row.clientMsgId, crypto.randomUUID(), 'next')).rejects.toThrow()
    await f.journal.save({ ...f.row, clientMsgId: 'other', journalId: 'other', clientUploadId: crypto.randomUUID() })
    await expect(f.journal.retarget(f.row.journalId, f.row.clientMsgId, f.row.clientUploadId, 'other')).rejects.toThrow()
    await f.journal.save({ ...f.row, dispatchState: 'dispatch_intent' })
    await expect(f.journal.retarget(f.row.journalId, f.row.clientMsgId, f.row.clientUploadId, 'next')).rejects.toThrow()
  })
})

// ===========================================================================
// V3 下载直连合同（B01 §1/§3 + GAP-1 重签，2026-11-30）
// ===========================================================================

const DL_URL = 'https://objects.example.test/bucket/eb/obj-1?X-Amz-Expires=60'

function downloadGrant(expiresAt: number | null = 1900000000): S3DownloadGrant {
  return { kind: 's3_get', method: 'GET', url: DL_URL, expiresAt }
}

describe('V3 下载直连合同（parseS3DownloadGrant fail-closed）', () => {
  it('合法载荷 {url, expires_at, method:"GET"} → grant 投影', () => {
    const grant = parseS3DownloadGrant({ url: DL_URL, expires_at: 1900000000, method: 'GET' })
    expect(grant).toEqual({ kind: 's3_get', method: 'GET', url: DL_URL, expiresAt: 1900000000 })
    // 缺省 method/expires_at（有界兼容）仍接受
    expect(parseS3DownloadGrant({ url: DL_URL })).toEqual({ kind: 's3_get', method: 'GET', url: DL_URL, expiresAt: null })
  })

  for (const [label, payload] of [
    ['缺 url（旧代理 Blob 合同）', { expires_at: 1900000000, method: 'GET' }],
    ['method 非 GET', { url: DL_URL, method: 'POST' }],
    ['目标非 https', { url: 'http://objects.example.test/x', method: 'GET' }],
    ['目标带内嵌凭证', { url: 'https://user:pass@objects.example.test/x', method: 'GET' }],
    ['目标带 hash 片段', { url: `${DL_URL}#frag`, method: 'GET' }],
    ['目标带反斜杠', { url: 'https://objects.example.test\\evil', method: 'GET' }],
    ['expires_at 形状非法', { url: DL_URL, expires_at: 'soon', method: 'GET' }],
    ['载荷非对象', 'blob-bytes'],
    ['载荷为数组', [DL_URL]],
  ] as const) {
    it(`拒绝非法载荷：${label}`, () => {
      expect(() => parseS3DownloadGrant(payload)).toThrow(S3DownloadError)
    })
  }

  it('assertS3DownloadTarget：localhost http 放行（本地 REAL_LOCAL），URL 解析失败即拒', () => {
    expect(() => assertS3DownloadTarget('http://localhost:3900/bucket/x')).not.toThrow()
    expect(() => assertS3DownloadTarget('http://127.0.0.1:3900/bucket/x')).not.toThrow()
    expect(() => assertS3DownloadTarget('not a url')).toThrow(S3DownloadError)
  })

  it('isS3GrantExpired：expires_at 先到先失效；未下发不猜过期', () => {
    expect(isS3GrantExpired(downloadGrant(1000), 1000)).toBe(true)
    expect(isS3GrantExpired(downloadGrant(1000), 999)).toBe(false)
    expect(isS3GrantExpired(downloadGrant(null), 9_999_999_999)).toBe(false)
  })
})

describe('fetchS3Download（B01 §3 头合同）', () => {
  function captureFetch(status = 200) {
    const inits: RequestInit[] = []
    return {
      inits,
      fetchImpl: async (_url: string, init: RequestInit) => {
        inits.push(init)
        return new Response(new Uint8Array([1, 2, 3]), { status, headers: { 'Content-Type': 'application/octet-stream' } })
      },
    }
  }

  it('直连头合同：credentials omit + redirect error + 仅 Accept（零 Cookie/JWT/visit token/Authorization）', async () => {
    const { inits, fetchImpl } = captureFetch()
    const response = await fetchS3Download(downloadGrant(), { fetchImpl })
    expect(response.ok).toBe(true)
    expect(inits).toHaveLength(1)
    expect(inits[0]!.method).toBe('GET')
    expect(inits[0]!.credentials).toBe('omit')
    expect(inits[0]!.redirect).toBe('error')
    expect(inits[0]!.headers).toEqual({ Accept: 'application/octet-stream, */*' })
  })

  it('本地预检过期 → expired，不发请求', async () => {
    const { inits, fetchImpl } = captureFetch()
    await expect(fetchS3Download(downloadGrant(1), { fetchImpl, nowSec: 2 })).rejects.toMatchObject({ reason: 'expired' })
    expect(inits).toHaveLength(0)
  })

  it('S3 403 → forbidden；404 → http(404)；5xx → http；网络失败 → network', async () => {
    const forbidden = captureFetch(403)
    await expect(fetchS3Download(downloadGrant(), { fetchImpl: forbidden.fetchImpl })).rejects.toMatchObject({ reason: 'forbidden', status: 403 })
    const gone = captureFetch(404)
    await expect(fetchS3Download(downloadGrant(), { fetchImpl: gone.fetchImpl })).rejects.toMatchObject({ reason: 'http', status: 404 })
    const boom = captureFetch(500)
    await expect(fetchS3Download(downloadGrant(), { fetchImpl: boom.fetchImpl })).rejects.toMatchObject({ reason: 'http', status: 500 })
    const net = { fetchImpl: async () => { throw new TypeError('failed to fetch') } }
    await expect(fetchS3Download(downloadGrant(), { fetchImpl: net.fetchImpl as never })).rejects.toMatchObject({ reason: 'network' })
  })

  it('错误 message 不含 URL/签名串（防泄漏）', async () => {
    const forbidden = captureFetch(403)
    let thrown: unknown = null
    try {
      await fetchS3Download(downloadGrant(), { fetchImpl: forbidden.fetchImpl })
    } catch (error) {
      thrown = error
    }
    expect((thrown as Error).message).not.toContain('X-Amz')
    expect((thrown as Error).message).not.toContain('objects.example.test')
  })
})

describe('fetchS3DownloadWithRemint（GAP-1：Garage 过期=400 → 重签重试一次）', () => {
  let storageWrites: string[] = []

  function captureFetch(statuses: number[]) {
    const inits: RequestInit[] = []
    let call = 0
    return {
      inits,
      fetchImpl: async (_url: string, init: RequestInit) => {
        inits.push(init)
        const status = statuses[Math.min(call, statuses.length - 1)]
        call += 1
        return new Response(new Uint8Array([1]), { status, headers: { 'Content-Type': 'application/octet-stream' } })
      },
    }
  }

  it('首跳 400 → 重新 mint → 重试成功（不冒泡业务错误）', async () => {
    const { fetchImpl } = captureFetch([400, 200])
    let mints = 0
    const response = await fetchS3DownloadWithRemint(async () => {
      mints += 1
      return downloadGrant()
    }, { fetchImpl })
    expect(response.ok).toBe(true)
    expect(mints).toBe(2)
  })

  it('重签后仍 4xx → 冒泡（最多重签一次）', async () => {
    const { fetchImpl } = captureFetch([403, 403])
    let mints = 0
    let thrown: unknown = null
    try {
      await fetchS3DownloadWithRemint(async () => {
        mints += 1
        return downloadGrant()
      }, { fetchImpl })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(S3DownloadError)
    expect((thrown as S3DownloadError).reason).toBe('forbidden')
    expect(mints).toBe(2)
  })

  it('404（对象已删）与 5xx 不重签，直接冒泡', async () => {
    const gone = captureFetch([404])
    let mints = 0
    await expect(fetchS3DownloadWithRemint(async () => {
      mints += 1
      return downloadGrant()
    }, { fetchImpl: gone.fetchImpl })).rejects.toMatchObject({ reason: 'http', status: 404 })
    expect(mints).toBe(1)

    const boom = captureFetch([503])
    mints = 0
    await expect(fetchS3DownloadWithRemint(async () => {
      mints += 1
      return downloadGrant()
    }, { fetchImpl: boom.fetchImpl })).rejects.toMatchObject({ reason: 'http', status: 503 })
    expect(mints).toBe(1)
  })

  it('mint 失败（backend 信封 revoked/expired/forbidden）原样冒泡，不发 S3 请求', async () => {
    const { fetchImpl } = captureFetch([200])
    await expect(fetchS3DownloadWithRemint(async () => {
      throw new Error('asset_revoked_by_acl')
    }, { fetchImpl })).rejects.toThrow('asset_revoked_by_acl')
  })

  it('重签链路不落任何存储（signed URL 不入 journal/localStorage）', async () => {
    storageWrites = []
    const originalSetItem = globalThis.localStorage?.setItem
    if (globalThis.localStorage) {
      globalThis.localStorage.setItem = ((key: string) => {
        storageWrites.push(key)
      }) as typeof Storage.prototype.setItem
    }
    try {
      const { fetchImpl } = captureFetch([400, 200])
      await fetchS3DownloadWithRemint(async () => downloadGrant(), { fetchImpl })
      expect(storageWrites).toHaveLength(0)
    } finally {
      if (globalThis.localStorage && originalSetItem) {
        globalThis.localStorage.setItem = originalSetItem
      }
    }
  })
})
