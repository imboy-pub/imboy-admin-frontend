/**
 * SEAT-01：SeatApiClient 单测。
 *
 * 覆盖：
 * - A01 认证域隔离：/api/adm 与域外路径拒绝（不发请求）；credentials omit；
 *   Bearer 只进 Authorization 头；
 * - A03 token 卫生：JWT 不进 URL；session_token 仅 status/subscribe 查询串
 *   allowlist；错误消息/URL 脱敏；
 * - A05 合同：{code,msg,payload} 信封、TSID 精度保护解析、错误分类；
 * - V3 下载直连 + GAP-1 重签（B01 §3 + B4 Garage 实桶证据）：downloadObject
 *   S3 presigned GET 直连（credentials omit + redirect error + 零
 *   Authorization；S3 任意 4xx（Garage 过期=400）→ 重 mint 重试一次，仍失败
 *   才冒泡；404=对象已删不重签；expires_at 本地预检；403→forbidden /
 *   404→not_found 映射；JSON 信封 fail-closed）。
 *   mint 路径（Bearer/域门/workspace query）由 workbenchApi 测试覆盖。
 * - REVIEW-2 凭据卫生锁定（评审无发现项 → 防回归测试化）：全部出站通道
 *   （JSON request / SSE fetch 流 / 资产下载直连 / 裸 PUT 上传）每条请求
 *   credentials:'omit'；有 token 时 Authorization: Bearer 形状正确且 URL 与
 *   body 均不含 JWT（对象存储通道零 Authorization）；token 类查询键仅
 *   status/subscribe allowlist；redact 家族脱敏。注：SSE fetch 流实现位于
 *   seatSseClient.ts（SeatEventStream），本文件按真实代码路径将其纳入同一
 *   凭据卫生断言面。
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  assertSeatApiPath,
  assertSeatQueryContract,
  QR_SESSION_TOKEN_QUERY_PATHS,
  redactSeatUrl,
  SeatApiClient,
} from './seatApiClient'
import { isSeatApiError, SeatApiError } from './errors'
import { seatTokenVault } from './seatAuthStore'
import { SeatEventStream } from './seatSseClient'
import { toSeatAssetConfirmResult } from './workbench/contract'
import {
  parseUploadDescriptor,
  type DirectUploadGrant,
  type S3DownloadGrant,
} from '@/lib/attachmentUploadJournal'

const SIGNED_HEADERS = { 'content-type': 'application/octet-stream', 'x-amz-checksum-sha256': 'A'.repeat(43) + '=' }
const S3_URL = 'https://store.example/imboy/eb/1/obj-1?X-Amz-Signature=sig-1'
// V3-C04 direct：已解析 grant 形状（putUploadObject 输入；内部经 parseUploadDescriptor 复校验）。
const S3_DESCRIPTOR: DirectUploadGrant = { kind: 's3_put', method: 'PUT', url: S3_URL, headers: SIGNED_HEADERS, expiresIn: 900 }

type RecordedCall = { url: string; init: RequestInit | undefined }

function makeFetch(responder: (_url: string, _init: RequestInit | undefined) => unknown): {
  calls: RecordedCall[]
  fetchImpl: (_input: string, _init?: RequestInit) => Promise<Response>
} {
  const calls: RecordedCall[] = []
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      const out = responder(url, init)
      if (out instanceof Response) return out
      return new Response(JSON.stringify(out ?? {}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
  }
}

afterEach(() => {
  seatTokenVault.clear()
})

describe('A01 域隔离（路径门）', () => {
  it('拒绝 /api/adm 与任意域外路径，且不发请求', async () => {
    const { calls, fetchImpl } = makeFetch(() => ({}))
    const client = new SeatApiClient({ fetchImpl })
    for (const path of ['/adm/organizations', '/api/adm/organizations', '/api/v1/user/show']) {
      let thrown: unknown = null
      try {
        await client.request(path)
      } catch (error) {
        thrown = error
      }
      expect(isSeatApiError(thrown)).toBe(true)
      expect((thrown as Error).message).toContain('outside seat domain')
    }
    expect(calls).toHaveLength(0)
  })

  it('拒绝绝对 URL / 协议相对路径', () => {
    expect(() => assertSeatApiPath('https://evil.example/api/v1/seat/cs/x')).toThrow()
    expect(() => assertSeatApiPath('//evil.example/api/v1/seat/cs/x')).toThrow()
    expect(() => assertSeatApiPath('/api/v1/seat/cs/me/seat-contexts')).not.toThrow()
  })

  it('Seat 域路径（cs + qr_login + enterprise 合同面）全部放行', () => {
    expect(() => assertSeatApiPath('/api/v1/seat/cs/me/seat-contexts')).not.toThrow()
    expect(() => assertSeatApiPath('/api/v1/seat/cs/organizations/123/seats/me/events')).not.toThrow()
    expect(() => assertSeatApiPath('/api/v1/passport/qr_login/status')).not.toThrow()
    expect(() => assertSeatApiPath('/api/v1/seat/enterprise/conversations/456/messages')).not.toThrow()
    // DF-9：坐席发送消息走企业真源写路径（带 /organizations/:org 段）。
    expect(() => assertSeatApiPath('/api/v1/seat/enterprise/organizations/123/conversations/456/messages')).not.toThrow()
  })

  it('请求不带 Cookie（credentials: omit）且 Bearer 只进 Authorization 头', async () => {
    seatTokenVault.setToken('aa.bb.cc')
    const { calls, fetchImpl } = makeFetch(() => ({ code: 0, msg: 'success', payload: {} }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.request('/cs/me/seat-contexts')
    expect(calls).toHaveLength(1)
    const init = calls[0]?.init as RequestInit
    expect(init.credentials).toBe('omit')
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer aa.bb.cc')
  })
})

describe('A03 token 卫生（查询串 allowlist 与脱敏）', () => {
  it('session_token 仅允许 status/subscribe 合同路径', () => {
    expect(QR_SESSION_TOKEN_QUERY_PATHS).toEqual([
      '/api/v1/passport/qr_login/status',
      '/api/v1/passport/qr_login/subscribe',
    ])
    expect(() =>
      assertSeatQueryContract('/api/v1/passport/qr_login/status', { session_token: 'st-1' }),
    ).not.toThrow()
    expect(() =>
      assertSeatQueryContract('/api/v1/passport/qr_login/subscribe', { session_token: 'st-1' }),
    ).not.toThrow()
  })

  it('其他路径携带 token 类查询键 → 抛错不发请求', async () => {
    const { calls, fetchImpl } = makeFetch(() => ({}))
    const client = new SeatApiClient({ fetchImpl })
    expect(() => assertSeatQueryContract('/api/v1/seat/cs/me/seat-contexts', { token: 'x' })).toThrow()
    let thrown: unknown = null
    try {
      await client.request('/passport/qr_login/create', { method: 'POST', query: { session_token: 'x' } })
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('redactSeatUrl 脱敏 token 值但保留键名', () => {
    const redacted = redactSeatUrl('/api/v1/passport/qr_login/status?session_token=SECRET123&x=1')
    expect(redacted).toBe('/api/v1/passport/qr_login/status?session_token=***&x=1')
    expect(redacted).not.toContain('SECRET123')
  })

  it('JWT 永不进 URL：request 的 URL 不含 Bearer token', async () => {
    seatTokenVault.setToken('eyJa.eyJa.sig')
    const { calls, fetchImpl } = makeFetch(() => ({ code: 0, msg: 'success', payload: {} }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.request('/cs/me/seat-contexts')
    expect(calls[0]?.url).not.toContain('eyJa')
    expect(calls[0]?.url).toBe('/api/v1/seat/cs/me/seat-contexts')
  })
})

describe('A05 信封与 TSID 解析', () => {
  it('code=0 返回 payload；结构区大整数转 string 不丢精度', async () => {
    // 直接返回原始 JSON 文本：TSID 字面量在 parse 前必须仍是文本，
    // 否则 mock 层的 JS number 已先丢精度（那正是本防护要挡的场景）。
    const { fetchImpl } = makeFetch(
      () =>
        new Response(
          '{"code":0,"msg":"success","payload":{"user_id":9223372036854775807,"contexts":[]}}',
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    )
    const client = new SeatApiClient({ fetchImpl })
    const payload = await client.request('/cs/me/seat-contexts')
    expect(payload).toEqual({ user_id: '9223372036854775807', contexts: [] })
  })

  it('业务码非 0 → 分类错误（HTTP 200 + code 403 → forbidden）', async () => {
    const { fetchImpl } = makeFetch(() => ({ code: 403, msg: 'not a member', payload: {} }))
    const client = new SeatApiClient({ fetchImpl })
    let thrown: unknown = null
    try {
      await client.request('/cs/me/seat-contexts')
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('forbidden')
  })

  it('HTTP 非 200 且 body 非对象 → 按 HTTP 状态分类', async () => {
    const { fetchImpl } = makeFetch(
      () => new Response('gateway timeout', { status: 504 }),
    )
    const client = new SeatApiClient({ fetchImpl })
    let thrown: unknown = null
    try {
      await client.request('/cs/me/seat-contexts')
    } catch (error) {
      thrown = error
    }
    expect((thrown as { kind: string }).kind).toBe('server')
    expect((thrown as { status: number | null }).status).toBe(504)
  })

  it('fetch 抛错 → network 分类', async () => {
    const client = new SeatApiClient({
      fetchImpl: async () => {
        throw new TypeError('failed to fetch')
      },
    })
    let thrown: unknown = null
    try {
      await client.request('/cs/me/seat-contexts')
    } catch (error) {
      thrown = error
    }
    expect((thrown as { kind: string }).kind).toBe('network')
  })

  it('payload 缺失 / 非 JSON 信封 → invalid_response（fail-closed）', async () => {
    const noPayload = makeFetch(() => ({ code: 0, msg: 'success' }))
    const clientA = new SeatApiClient({ fetchImpl: noPayload.fetchImpl })
    let thrownA: unknown = null
    try {
      await clientA.request('/cs/me/seat-contexts')
    } catch (error) {
      thrownA = error
    }
    expect((thrownA as { kind: string }).kind).toBe('invalid_response')

    const badJson = makeFetch(() => new Response('<html>ok</html>', { status: 200 }))
    const clientB = new SeatApiClient({ fetchImpl: badJson.fetchImpl })
    let thrownB: unknown = null
    try {
      await clientB.request('/cs/me/seat-contexts')
    } catch (error) {
      thrownB = error
    }
    expect((thrownB as { kind: string }).kind).toBe('invalid_response')
  })

  it('POST 请求体经 JSON 序列化且 Content-Type 正确', async () => {
    const { calls, fetchImpl } = makeFetch(() => ({ code: 0, msg: 'success', payload: {} }))
    const client = new SeatApiClient({ fetchImpl })
    await client.request('/passport/qr_login/cancel', { method: 'POST', body: { qr_token: 'q1' } })
    const init = calls[0]?.init as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ qr_token: 'q1' }))
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })
})

describe('V3 下载直连 downloadObject（B01 §3 + GAP-1：S3 presigned GET 直连 + 重签）', () => {
  const S3_GET_URL = 'https://store.example/imboy/eb/1/obj-1?X-Amz-Signature=sig-dl'
  const DOWNLOAD_GRANT: S3DownloadGrant = { kind: 's3_get', method: 'GET', url: S3_GET_URL, expiresAt: null }
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  function downloadResponder(statusByCall: number[], contentType = 'application/octet-stream'): ReturnType<typeof makeFetch> {
    let call = 0
    return makeFetch(() => {
      const status = statusByCall[Math.min(call, statusByCall.length - 1)]
      call += 1
      return new Response(PNG_BYTES.slice(), { status, headers: { 'Content-Type': contentType } })
    })
  }

  function mintCounter(grant: S3DownloadGrant): { mint: () => Promise<S3DownloadGrant>; count: () => number } {
    let n = 0
    return {
      mint: async () => {
        n += 1
        return grant
      },
      count: () => n,
    }
  }

  it('成功 → Blob；credentials omit + redirect error；零 Authorization（已登录也不发）；URL 即 grant.url', async () => {
    seatTokenVault.setToken('aa.bb.cc')
    const { calls, fetchImpl } = downloadResponder([200])
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    const { mint, count } = mintCounter(DOWNLOAD_GRANT)
    const blob = await client.downloadObject(mint)
    expect(blob.size).toBe(PNG_BYTES.length)
    expect(count()).toBe(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(S3_GET_URL)
    const init = calls[0]?.init as RequestInit
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('omit')
    expect(init.redirect).toBe('error')
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
    expect(headers.Cookie).toBeUndefined()
    // Bearer 形状凭据绝不随行到对象存储（URL 也不含 JWT）。
    expect(calls[0]?.url).not.toContain('aa.bb.cc')
  })

  it('GAP-1：S3 400（Garage 过期 "Date is too old"）→ 重 mint 重试一次后成功', async () => {
    const { calls, fetchImpl } = downloadResponder([400, 200])
    const client = new SeatApiClient({ fetchImpl })
    const { mint, count } = mintCounter(DOWNLOAD_GRANT)
    const blob = await client.downloadObject(mint)
    expect(blob.size).toBe(PNG_BYTES.length)
    // 首跳 4xx 只触发重签：mint 2 次 + S3 2 次，不冒泡业务错误。
    expect(count()).toBe(2)
    expect(calls).toHaveLength(2)
  })

  it('GAP-1：S3 403（授权失效/ACL 撤）→ 重 mint 重试；重签后仍 403 才冒泡 forbidden', async () => {
    const { calls, fetchImpl } = downloadResponder([403, 403])
    const client = new SeatApiClient({ fetchImpl })
    const { mint, count } = mintCounter(DOWNLOAD_GRANT)
    let thrown: unknown = null
    try {
      await client.downloadObject(mint)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('forbidden')
    expect(count()).toBe(2)
    expect(calls).toHaveLength(2)
    expect((thrown as Error).message).not.toContain('X-Amz-Signature')
  })

  it('GAP-1：本地 expires_at 预检过期 → 重签一次（新 grant 未过期）后成功', async () => {
    const { calls, fetchImpl } = downloadResponder([200, 200])
    const client = new SeatApiClient({ fetchImpl })
    const expired: S3DownloadGrant = { ...DOWNLOAD_GRANT, expiresAt: Math.floor(Date.now() / 1000) - 1 }
    let mints = 0
    const blob = await client.downloadObject(async () => {
      mints += 1
      return mints === 1 ? expired : DOWNLOAD_GRANT
    })
    expect(blob.size).toBe(PNG_BYTES.length)
    expect(mints).toBe(2)
    // 首跳在本地预检被拒：仅第二次（有效 grant）发 S3 请求。
    expect(calls).toHaveLength(1)
  })

  it('S3 404（对象已删）→ 不重签直接 not_found（重签无意义）', async () => {
    const { calls, fetchImpl } = downloadResponder([404])
    const client = new SeatApiClient({ fetchImpl })
    const { mint, count } = mintCounter(DOWNLOAD_GRANT)
    let thrown: unknown = null
    try {
      await client.downloadObject(mint)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('not_found')
    expect(count()).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it('S3 5xx 不重签 → server 分类', async () => {
    const { calls, fetchImpl } = downloadResponder([503])
    const client = new SeatApiClient({ fetchImpl })
    const { mint, count } = mintCounter(DOWNLOAD_GRANT)
    let thrown: unknown = null
    try {
      await client.downloadObject(mint)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('server')
    expect(count()).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it('S3 返回 JSON 信封不得保存成附件（invalid_response）', async () => {
    const { fetchImpl } = makeFetch(() => new Response('{"code":902,"msg":"rejected"}', {
      status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }))
    const client = new SeatApiClient({ fetchImpl })
    await expect(client.downloadObject(async () => DOWNLOAD_GRANT)).rejects.toMatchObject({ kind: 'invalid_response' })
  })

  it('网络失败 → network 分类', async () => {
    const client = new SeatApiClient({
      fetchImpl: async () => {
        throw new TypeError('failed to fetch')
      },
    })
    let thrown: unknown = null
    try {
      await client.downloadObject(async () => DOWNLOAD_GRANT)
    } catch (error) {
      thrown = error
    }
    expect((thrown as { kind: string }).kind).toBe('network')
  })
})

describe('CS-WEB-02 putUploadObject（裸 PUT 上传通道；direct grant 下发目标）', () => {
  const FILE_BYTES = new Uint8Array([1, 2, 3, 4, 5])

  function uploadResponder(status: number): ReturnType<typeof makeFetch> {
    return makeFetch(() => new Response('', { status }))
  }

  it('成功：PUT + blob body + grant 签名头原样发送；无 Authorization；credentials omit', async () => {
    seatTokenVault.setToken('aa.bb.cc')
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.putUploadObject(S3_URL, new Blob([FILE_BYTES.slice()]), { grant: S3_DESCRIPTOR })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(S3_URL)
    const init = calls[0]?.init as RequestInit
    expect(init.method).toBe('PUT')
    expect(init.credentials).toBe('omit')
    const headers = init.headers as Record<string, string>
    expect(headers).toEqual(SIGNED_HEADERS)
    // V3-C04 direct：S3-only，Seat JWT 绝不进入对象存储请求（即便已登录）。
    expect(headers.Authorization).toBeUndefined()
  })

  it('grant.url 与参数 url 逐字一致才放行；错配在发送前拒绝', async () => {
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl })
    let thrown: unknown = null
    try {
      await client.putUploadObject('https://evil.example.invalid/bucket/obj', new Blob(['x']), { grant: S3_DESCRIPTOR })
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('validation')
    expect(calls).toHaveLength(0)
  })

  it('http(s) 绝对 URL 放行（presign 可下发跨源对象存储目标）', async () => {
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl })
    await client.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(S3_URL)
  })

  it('s3_put：grant 签名头原样发送、绝无 Authorization/Cookie；redirect error', async () => {
    seatTokenVault.setToken('aa.bb.cc')
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })
    const headers = (calls[0]?.init as RequestInit).headers as Record<string, string>
    expect(headers).toEqual(SIGNED_HEADERS)
    expect((calls[0]?.init as RequestInit).redirect).toBe('error')
    // 凭据隔离反例：Seat JWT 绝不进入对象存储请求（即便已登录）。
    expect(headers.Authorization).toBeUndefined()
    expect((calls[0]?.init as RequestInit).credentials).toBe('omit')
  })

  it('缺 grant → fail-closed（不按 URL 外观猜传输类型）', async () => {
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl })
    // TS 层面 grant 必填；运行时防御：undefined grant 拒绝（parseUploadDescriptor TypeError）。
    let thrown: unknown = null
    try {
      await client.putUploadObject(S3_URL, new Blob(['x']), undefined as never)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(TypeError)
    expect(calls).toHaveLength(0)
  })

  it('非 2xx → 按 HTTP/信封分类（500 server / 403 forbidden）', async () => {
    const { fetchImpl } = uploadResponder(500)
    const client = new SeatApiClient({ fetchImpl })
    let thrown: unknown = null
    try {
      await client.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('server')

    const forbidden = uploadResponder(403)
    const client2 = new SeatApiClient({ fetchImpl: forbidden.fetchImpl })
    let thrown2: unknown = null
    try {
      await client2.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })
    } catch (error) {
      thrown2 = error
    }
    expect((thrown2 as { kind: string }).kind).toBe('forbidden')
  })

  it('协议门：javascript:/data:/协议相对目标 → 发请求前拒绝（validation）', async () => {
    const { calls, fetchImpl } = uploadResponder(200)
    const client = new SeatApiClient({ fetchImpl })
    for (const target of ['javascript:alert(1)', 'data:text/plain,evil', '//evil.example.com/x']) {
      let thrown: unknown = null
      try {
        await client.putUploadObject(target, new Blob(['x']))
      } catch (error) {
        thrown = error
      }
      expect(isSeatApiError(thrown)).toBe(true)
      expect((thrown as { kind: string }).kind).toBe('validation')
    }
    expect(calls).toHaveLength(0)
  })

  it('网络失败 → network 分类', async () => {
    const client = new SeatApiClient({
      fetchImpl: async () => {
        throw new TypeError('failed to fetch')
      },
    })
    let thrown: unknown = null
    try {
      await client.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })
    } catch (error) {
      thrown = error
    }
    expect((thrown as { kind: string }).kind).toBe('network')
  })
})

/**
 * REVIEW-2 凭据卫生锁定（评审确认事实 → 防回归测试化）。
 *
 * 锁定事实（以真实实现为准；mock 只打 fetch 边界，真实走 client 代码路径）：
 * 1. 全部出站通道每条请求 credentials:'omit'（Cookie 不随行）；
 * 2. 有 token 时 Authorization: Bearer <token> 只进头；URL 与 body 均不含 JWT
 *    （对每通道各断言一次）；
 * 3. token 类查询键家族仅 session_token 在 status/subscribe 两条合同路径
 *    allowlist 内；其余路径带该类键的构造在发请求前被拒；
 * 4. redactSeatUrl：token 类键值一律替换为 ***，值不出现在输出。
 *
 * 通道盘点（真实代码）：request（JSON API）、downloadObject（V3 资产下载
 * S3 直连 + GAP-1 重签）、putUploadObject（对象存储裸 PUT；V3-C04 direct 后
 * S3-only——grant 签名头、零 Authorization/Cookie）、SeatEventStream（SSE
 * fetch 流；实现在 seatSseClient.ts，此处纳入同一断言面）。无 token 时 SSE
 * fail-closed 不发请求，已在 seatSseClient.test.ts 锁定，此处不重复。
 */
describe('REVIEW-2 凭据卫生锁定（全通道系统断言）', () => {
  const GUARD_JWT = 'REVIEW2guard.hdgJWTsig.bodynever'

  it('通道1 JSON API（request）：credentials omit；Bearer 只进 Authorization 头；URL 与 body 均不含 JWT', async () => {
    seatTokenVault.setToken(GUARD_JWT)
    const { calls, fetchImpl } = makeFetch(() => ({ code: 0, msg: 'success', payload: {} }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.request('/cs/me/seat-contexts')
    await client.request('/passport/qr_login/cancel', { method: 'POST', body: { qr_token: 'q-1' } })
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      const init = call.init as RequestInit
      expect(init.credentials).toBe('omit')
      expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${GUARD_JWT}`)
      expect(call.url).not.toContain(GUARD_JWT)
      if (typeof init.body === 'string') expect(init.body).not.toContain(GUARD_JWT)
    }
  })

  it('通道2 资产下载直连（downloadObject）：credentials omit；零 Authorization；URL 不含 JWT', async () => {
    seatTokenVault.setToken(GUARD_JWT)
    const { calls, fetchImpl } = makeFetch(() => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    await client.downloadObject(async () => ({ kind: 's3_get', method: 'GET', url: S3_URL, expiresAt: null }))
    expect(calls).toHaveLength(1)
    const init = calls[0]?.init as RequestInit
    expect(init.credentials).toBe('omit')
    expect(init.redirect).toBe('error')
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(calls[0]?.url).not.toContain(GUARD_JWT)
  })

  it('通道3 裸 PUT 上传（putUploadObject，V3-C04 后 S3-only）：credentials omit；零 Authorization；URL/body 不含 JWT', async () => {
    seatTokenVault.setToken(GUARD_JWT)
    const { calls, fetchImpl } = makeFetch(() => new Response('', { status: 200 }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
    const blob = new Blob([new Uint8Array([9, 9, 9])])
    // 对象存储裸 PUT：grant 签名头 + 零 Authorization（Seat JWT 绝不外发第三方域）。
    await client.putUploadObject(S3_URL, blob, { grant: S3_DESCRIPTOR })
    expect(calls).toHaveLength(1)
    const s3Init = calls[0]?.init as RequestInit
    expect(s3Init.credentials).toBe('omit')
    expect(calls[0]?.url).not.toContain(GUARD_JWT)
    expect((s3Init.headers as Record<string, string>).Authorization).toBeUndefined()
    // body 只透传调用方 Blob（引用相等）：client 不会另构造含 JWT 的 body。
    expect(s3Init.body).toBe(blob)
  })

  it('通道4 SSE fetch 流（SeatEventStream，实现位于 seatSseClient.ts）：credentials omit；Bearer 只进 Authorization 头；URL 不含 JWT 且 GET 无 body', async () => {
    seatTokenVault.setToken(GUARD_JWT)
    const calls: RecordedCall[] = []
    const encoder = new TextEncoder()
    const stream = new SeatEventStream({
      getToken: () => seatTokenVault.getToken(),
      fetchImpl: async (url, init) => {
        calls.push({ url, init })
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('retry: 2000\n\n'))
            controller.close()
          },
        })
        return new Response(body, { status: 200 })
      },
      onEnvelope: () => {},
      onResync: () => {},
    })
    stream.start({ organizationId: '2000000000000000002', workspaceId: '3000000000000000003' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    stream.stop()
    expect(calls).toHaveLength(1)
    const call = calls[0] as RecordedCall
    const init = call.init as RequestInit
    expect(init.credentials).toBe('omit')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${GUARD_JWT}`)
    expect(call.url).toBe(
      '/api/v1/seat/cs/organizations/2000000000000000002/seats/me/events?workspace_id=3000000000000000003',
    )
    expect(call.url).not.toContain(GUARD_JWT)
    expect(init.body).toBeUndefined()
  })

  it('token 类查询键家族在 Seat 域非 allowlist 路径全部发请求前被拒（与实现 TOKEN_LIKE_QUERY_KEYS 同步）', async () => {
    const { calls, fetchImpl } = makeFetch(() => ({}))
    const client = new SeatApiClient({ fetchImpl })
    for (const key of ['session_token', 'token', 'access_token', 'refresh_token', 'visit_token', 'jwt']) {
      let thrown: unknown = null
      try {
        await client.request('/cs/me/seat-contexts', { query: { [key]: 'SECRETVALUE' } })
      } catch (error) {
        thrown = error
      }
      expect(isSeatApiError(thrown)).toBe(true)
      expect((thrown as { kind: string }).kind).toBe('validation')
      expect((thrown as Error).message).toContain(key)
    }
    expect(calls).toHaveLength(0)
  })

  it('redactSeatUrl 家族：全部 token 类键值替换为 ***，值不出现在输出', () => {
    for (const key of ['session_token', 'token', 'access_token', 'refresh_token', 'visit_token', 'jwt']) {
      const redacted = redactSeatUrl(`/api/v1/seat/cs/x?${key}=SECRETVALUE&w=1`)
      expect(redacted).toBe(`/api/v1/seat/cs/x?${key}=***&w=1`)
      expect(redacted).not.toContain('SECRETVALUE')
    }
  })
})


describe('Console 凭证出口约束', () => {
  for (const descriptor of [
    { ...S3_DESCRIPTOR, method: 'POST' },
    { ...S3_DESCRIPTOR, method: undefined },
    { ...S3_DESCRIPTOR, kind: 'unknown' },
    { ...S3_DESCRIPTOR, headers: undefined },
    { ...S3_DESCRIPTOR, headers: [] },
    { ...S3_DESCRIPTOR, headers: { 'content-type': 'application/pdf' } },
    { ...S3_DESCRIPTOR, headers: { ...SIGNED_HEADERS, 'Content-Type': 'other' } },
    { ...S3_DESCRIPTOR, headers: { ...SIGNED_HEADERS, 'content-type': 'bad\r\nAuthorization: secret' } },
    { ...S3_DESCRIPTOR, headers: { ...SIGNED_HEADERS, 'x-amz-checksum-sha256': 'QUJD' } },
    ...['Authorization', 'aUtHoRiZaTiOn', 'Cookie', 'x-oa-signature', 'x-imboy-hmac', 'x-cs-visit-token', 'x-amz-acl', 'x-amz-copy-source'].map((name) =>
      ({ ...S3_DESCRIPTOR, headers: { ...SIGNED_HEADERS, [name]: 'secret' } })),
  ]) {
    it(`S3 非法 grant 在请求前拒绝 ${JSON.stringify(descriptor)}`, async () => {
      const { calls, fetchImpl } = makeFetch(() => new Response('', { status: 200 }))
      const client = new SeatApiClient({ fetchImpl, getToken: () => 'aa.bb.cc' })
      await expect(client.putUploadObject(S3_URL, new Blob(['x']), { grant: descriptor as never })).rejects.toThrow()
      expect(calls).toHaveLength(0)
    })

    it(`Seat direct grant 不把非法 method/headers 投影成有效 PUT ${JSON.stringify(descriptor)}`, () => {
      expect(() => parseUploadDescriptor(descriptor)).toThrow()
    })
  }

  it('confirm 响应 asset_id fail-closed：缺失/非法/非对象均拒绝', () => {
    expect(toSeatAssetConfirmResult({ asset_id: '8100000000000000001' })).toEqual({ assetId: '8100000000000000001' })
    expect(() => toSeatAssetConfirmResult({})).toThrow()
    expect(() => toSeatAssetConfirmResult(null)).toThrow()
  })

  for (const url of ['https://user:secret@store.example/put', 'http://store.example/put', '/relative-s3', '//store.example/put', '/\\store.example/put']) {
    it(`S3 非法目标语法在发送前拒绝 ${url}`, async () => {
      const { calls, fetchImpl } = makeFetch(() => new Response('', { status: 200 }))
      const client = new SeatApiClient({ fetchImpl })
      await expect(client.putUploadObject(url, new Blob(['x']), { grant: S3_DESCRIPTOR })).rejects.toThrow()
      expect(calls).toHaveLength(0)
    })
  }

  it('S3 重定向由 fetch error 策略中止，错误不会被当作上传成功', async () => {
    const { calls, fetchImpl } = makeFetch(() => { throw new TypeError('redirect refused') })
    const client = new SeatApiClient({ fetchImpl })
    await expect(client.putUploadObject(S3_URL, new Blob(['x']), { grant: S3_DESCRIPTOR })).rejects.toBeInstanceOf(SeatApiError)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.init?.redirect).toBe('error')
  })

  it('完整 Human API 路径不属于 Console 域', () => {
    expect(() => assertSeatApiPath('/api/v1/cs/me/seat-contexts')).toThrow()
    expect(() => assertSeatApiPath('/api/v1/enterprise/organizations/1/assets/2/content')).toThrow()
  })

  it('api_byte 退役：transport 非 s3_put 的 wire 在发送前拒绝（S3-only）', async () => {
    const { calls, fetchImpl } = makeFetch(() => new Response('', { status: 200 }))
    const client = new SeatApiClient({ fetchImpl, getToken: () => 'aa.bb.cc' })
    await expect(client.putUploadObject(S3_URL, new Blob(['x']), {
      grant: { kind: 'api_byte', method: 'PUT' } as never,
    })).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })
})
