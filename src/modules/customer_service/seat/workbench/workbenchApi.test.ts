/**
 * SEAT-02：SeatWorkbenchApi 单测（线格式合同 fixture，SEAT-01 同款测试替身）。
 *
 * 覆盖：
 * - 队列/两视图键集分页查询串（after_id/limit/workspace_id）与响应投影；
 * - claim/transfer/close：CAS 请求体（expected_version + workspace_id 必填，
 *   DF-9 真实合同）+ 409 → conflict 分类；
 * - 会话详情 query 必带 workspace_id（DF-9：缺失真实后端 422）；
 * - 消息历史裸数组载荷 + 发送企业真源写路径（{message:{...}} 载荷、
 *   workspace_id/sender_type/identity_id 逐键，DF-9）；
 * - TSID 大整数精度保护（原始 JSON 文本经 parseSeatJson）；
 * - 域隔离不变量（/api/adm 仍被拒，A01 不因 enterprise 前缀增补而松动）。
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { SeatWorkbenchApi } from './workbenchApi'
import { SeatApiClient } from '../seatApiClient'
import { isSeatApiError } from '../errors'
import { blobSha256Hex, isValidSha256Hex, runSeatAttachmentUpload, SeatUploadTargetMissingError } from './attachmentUpload'
import { seatTokenVault } from '../seatAuthStore'

const ORG = '2000000000000000002'
const WS = '3000000000000000003'
const SESSION = '72057594037927937'
const CONV = '5000000000000000005'
const TARGET = '6000000000000000006'
const IDENTITY = '6000000000000000006'

type RecordedCall = { url: string; init: RequestInit | undefined }

function envelope(payloadText: string, status = 200): Response {
  return new Response(`{"code":0,"msg":"success","payload":${payloadText}}`, {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeFetch(responder: (_url: string, _init: RequestInit | undefined) => Response): {
  calls: RecordedCall[]
  api: SeatWorkbenchApi
  api2: SeatWorkbenchApi
} {
  const calls: RecordedCall[] = []
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    return responder(url, init)
  }
  const client = new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() })
  const api = new SeatWorkbenchApi({ client })
  // 第二个「坐席」实例：共享同一假后端，模拟并发竞争（A01）。
  const api2 = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => seatTokenVault.getToken() }) })
  return { calls, api, api2 }
}

const PAGE_TEXT = `{"sessions":[{"id":${SESSION},"organization_id":"${ORG}","workspace_id":"3000000000000000003","contact_id":"4000000000000000004","conversation_id":"${CONV}","business_identity_id":"6000000000000000006","status":"queued","version":7,"queued_at":1758999975,"claimed_at":null,"closed_at":null,"source":"widget","contact":{"masked_name":"李***"},"last_message":{"id":7000000000000000007,"sender_type":"contact","created_at":1759000000,"preview":"你好，请问订单 8891 什么时候发货"},"waiting_seconds":125}],"total":1,"total_by_status":{"queued":1,"active":0,"closed":0},"next_after_id":null}`

afterEach(() => {
  seatTokenVault.clear()
})

describe('列表合同（queue / active / closed）', () => {
  it('队列 GET：路径与查询串（after_id/limit/workspace_id）+ 页投影', async () => {
    const { calls, api } = makeFetch((url) => {
      expect(url.startsWith(`/api/v1/seat/cs/organizations/${ORG}/sessions/queue?`)).toBe(true)
      return envelope(PAGE_TEXT)
    })
    const page = await api.fetchQueue(ORG, { afterId: '100', limit: 20, workspaceId: '3000000000000000003' })
    const url = calls[0]?.url ?? ''
    expect(url).toContain('after_id=100')
    expect(url).toContain('limit=20')
    expect(url).toContain('workspace_id=3000000000000000003')
    expect(page.sessions).toHaveLength(1)
    expect(page.sessions[0]?.version).toBe(7)
    expect(page.counts).toEqual({ queued: 1, active: 0, closed: 0 })
    // CS-WEB-03：队列页消费 CS-BE-02 投影——服务端 preview 摘要与等待时长。
    expect(page.sessions[0]?.lastMessage.preview).toBe('你好，请问订单 8891 什么时候发货')
    // R08-AD.1：created_at epoch 秒 wire 经秒 adapter 归一为规范 ISO。
    expect(page.sessions[0]?.lastMessage.createdAt).toBe('2025-09-27T19:06:40.000Z')
    expect(page.sessions[0]?.waitingSeconds).toBe(125)
  })

  it('active/closed 两视图：status 必填进查询串', async () => {
    const { calls, api } = makeFetch(() => envelope('{"sessions":[],"total":0,"total_by_status":{"queued":0,"active":0,"closed":0},"next_after_id":null}'))
    await api.fetchSessions(ORG, 'active')
    await api.fetchSessions(ORG, 'closed', { afterId: '55' })
    expect(calls[0]?.url).toContain('/seats/sessions?status=active')
    expect(calls[1]?.url).toContain('status=closed&after_id=55')
  })

  it('TSID 大整数精度保护：响应文本里的超安全整数到达时已是 string', async () => {
    const { api } = makeFetch(() =>
      envelope(`{"sessions":[{"id":9223372036854775807,"organization_id":"${ORG}","status":"queued","version":1}],"total":1,"total_by_status":{"queued":1,"active":0,"closed":0},"next_after_id":null}`),
    )
    const page = await api.fetchQueue(ORG)
    expect(page.sessions[0]?.id).toBe('9223372036854775807')
  })
})

describe('CAS 写合同（claim / transfer / close）', () => {
  it('claim：POST {workspace_id, expected_version}；请求体逐键（DF-9）', async () => {
    const { calls, api } = makeFetch(() => envelope('{}'))
    await api.claim(ORG, SESSION, WS, 7)
    expect(calls[0]?.url).toBe(`/api/v1/seat/cs/organizations/${ORG}/sessions/${SESSION}/claim`)
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ workspace_id: WS, expected_version: 7 })
  })

  it('A01：两坐席并发 claim 同版本，恰一成功、另一方 409 conflict', async () => {
    // 假后端：CAS 语义 = version 匹配才成功（首次成功后 version+1）。
    let version = 7
    let claims = 0
    const { api, api2 } = makeFetch((url, init) => {
      if (url.endsWith('/claim')) {
        claims += 1
        const body = JSON.parse(String(init?.body)) as { expected_version: number }
        if (body.expected_version === version) {
          version += 1
          return envelope('{}')
        }
        return new Response('{"code":409,"msg":"version conflict","payload":{}}', { status: 409 })
      }
      return envelope('{}')
    })
    const results = await Promise.allSettled([api.claim(ORG, SESSION, WS, 7), api2.claim(ORG, SESSION, WS, 7)])
    expect(claims).toBe(2)
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    const error = (rejected[0] as PromiseRejectedResult).reason
    expect(isSeatApiError(error)).toBe(true)
    expect((error as { kind: string }).kind).toBe('conflict')
  })

  it('transfer：{to_identity_id, expected_version, workspace_id} 逐键（DF-9）', async () => {
    const { calls, api } = makeFetch(() => envelope('{}'))
    await api.transfer(ORG, SESSION, WS, { toIdentityId: TARGET, expectedVersion: 9 })
    expect(calls[0]?.url).toBe(`/api/v1/seat/cs/organizations/${ORG}/sessions/${SESSION}/transfer`)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      to_identity_id: TARGET,
      expected_version: 9,
      workspace_id: WS,
    })
  })

  it('close：{expected_version, workspace_id, reason?}；缺 reason 不带键（DF-9）', async () => {
    const { calls, api } = makeFetch(() => envelope('{}'))
    await api.close(ORG, SESSION, WS, { expectedVersion: 11, reason: 'visitor_left' })
    await api.close(ORG, SESSION, WS, { expectedVersion: 12 })
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      expected_version: 11,
      workspace_id: WS,
      reason: 'visitor_left',
    })
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ expected_version: 12, workspace_id: WS })
  })

  it('detail：GET query 必带 workspace_id（DF-9：缺失真实后端 422）', async () => {
    const { calls, api } = makeFetch(() =>
      envelope(
        `{"id":${SESSION},"organization_id":"${ORG}","workspace_id":"${WS}","status":"queued","version":7,` +
          `"contact":{"masked_name":"李***","display_name":"李***"},"source":"widget"}`,
      ),
    )
    const detail = await api.fetchDetail(ORG, SESSION, WS)
    expect(calls[0]?.url).toBe(`/api/v1/seat/cs/organizations/${ORG}/sessions/${SESSION}?workspace_id=${WS}`)
    expect(detail.id).toBe(SESSION)
    expect(detail.version).toBe(7)
  })
})

describe('消息合同（历史 + 幂等发送）', () => {
  it('真实 Seat GET 与 POST 保留 canonical sender_business_identity_id 的大整数身份', async () => {
    const raw = '{"id":9000000000000000009,"sender_type":"business_identity","sender_business_identity_id":9223372036854775807,"client_msg_id":"seat-canonical"}'
    const { api } = makeFetch((_url, init) => envelope(init?.method === 'POST' ? `{"message":${raw}}` : `[${raw}]`))
    const history = await api.fetchMessages(ORG, CONV, WS, { limit: 50 })
    const sent = await api.sendMessage(ORG, CONV, { body: '您好', clientMsgId: 'seat-canonical', workspaceId: WS, identityId: IDENTITY })
    expect(history[0]?.senderIdentityId).toBe('9223372036854775807')
    expect(sent.senderIdentityId).toBe('9223372036854775807')
  })

  it('历史：GET enterprise conversations 路径族 + 必带 workspace_id/organization_id（DF-9R）+ 裸数组载荷', async () => {
    const message = `{"id":9000000000000000009,"sender_type":"contact","body":"你好","client_msg_id":"cm-1","read_at":null}`
    const { calls, api } = makeFetch(() => envelope(`[${message}]`))
    const list = await api.fetchMessages(ORG, CONV, WS, { limit: 50 })
    expect(calls[0]?.url).toBe(
      `/api/v1/seat/enterprise/conversations/${CONV}/messages?workspace_id=${WS}&organization_id=${ORG}&limit=50`,
    )
    expect(list).toHaveLength(1)
    expect(list[0]?.id).toBe('9000000000000000009')
  })

  it('发送：POST 企业真源写路径（/organizations/:org 段 + 全键 body + {message} 载荷，DF-9）', async () => {
    const { calls, api } = makeFetch(() =>
      envelope(
        `{"message":{"id":9000000000000000010,"sender_type":"business_identity","body":"您好","client_msg_id":"seat-cm-1"}}`,
      ),
    )
    const message = await api.sendMessage(ORG, CONV, {
      body: '您好',
      clientMsgId: 'seat-cm-1',
      workspaceId: WS,
      identityId: IDENTITY,
    })
    expect(calls[0]?.init?.method).toBe('POST')
    // DF-9：真实路径必带 /organizations/:org 段（cs 段旧路径 POST 真实后端 405）。
    expect(calls[0]?.url).toBe(`/api/v1/seat/enterprise/organizations/${ORG}/conversations/${CONV}/messages`)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      body: '您好',
      client_msg_id: 'seat-cm-1',
      workspace_id: WS,
      sender_type: 'business_identity',
      identity_id: IDENTITY,
    })
    expect(message.id).toBe('9000000000000000010')
    expect(calls[0]?.url).not.toContain('seat-cm-1')
  })

  it('transfer-targets：{targets, next_after_id} 投影', async () => {
    const { api } = makeFetch(() => envelope(`{"targets":[{"business_identity_id":"${TARGET}","display_name":"坐席乙","available":true}],"next_after_id":null}`))
    const page = await api.fetchTransferTargets(ORG)
    expect(page.targets[0]?.identityId).toBe(TARGET)
  })
})

describe('域隔离不回退（A01）', () => {
  it('enterprise 前缀增补后，/api/adm 与域外路径仍被拒且不发请求', async () => {
    const { calls } = makeFetch(() => envelope('{}'))
    const client = new SeatApiClient({
      fetchImpl: async (url, init) => {
        calls.push({ url, init })
        return envelope('{}')
      },
    })
    for (const path of ['/adm/x', '/api/adm/organizations', '/api/v1/user/show', '/api/v1/enterprise_admin/x']) {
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
})

describe('CS-WEB-02/V3-C04 direct 附件合同（presign / 裸 PUT / confirm / asset_ids 发送）', () => {
  const OBJECT_HASH = 'ab'.repeat(32)
  const OBJECT_KEY = 'eb/1/2/20260101/aabbccdd.txt'
  const GRANT_URL = 'https://store.example/imboy/eb-put?X-Amz-Signature=x'
  const CHECKSUM = 'A'.repeat(43) + '='
  const PRESIGN_PAYLOAD = `{"object_key":"${OBJECT_KEY}","session_state":"GRANTED","attempt_id":1,"object_hash":"${OBJECT_HASH}","mime":"image/png","size_bytes":8,"file_name":"截图.png","upload":{"transport":"s3_put","method":"PUT","url":"${GRANT_URL}","required_headers":[{"key":"Content-Type","value":"image/png"},{"key":"x-amz-checksum-sha256","value":"${CHECKSUM}"}],"expires_in":900}}`
  const FILE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  /** 上传三动作 + 发送的按路径分派 responder（断言顺序用 calls）。 */
  function uploadStackResponder(): { calls: RecordedCall[]; fetchImpl: (_url: string, _init?: RequestInit) => Promise<Response> } {
    const calls: RecordedCall[] = []
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, init })
      const path = url.split('?')[0] ?? url
      if (path === `/api/v1/seat/enterprise/organizations/${ORG}/assets/presign`) return envelope(PRESIGN_PAYLOAD)
      if (path === GRANT_URL.split('?')[0]) return new Response('', { status: 200 })
      if (path === `/api/v1/seat/enterprise/organizations/${ORG}/assets/confirm`) return envelope(`{"asset_id":8100000000000000001,"object_hash":"${OBJECT_HASH}","status":"active"}`)
      if (path === `/api/v1/seat/enterprise/organizations/${ORG}/conversations/${CONV}/messages` && init?.method === 'POST') {
        return envelope(`{"message":{"id":9000000000000000012,"sender_type":"business_identity","body":"","client_msg_id":"seat-cm-2"}}`)
      }
      return new Response('{"code":404,"msg":"not found","payload":{}}', { status: 404 })
    }
    return { calls, fetchImpl }
  }

  it('register：POST assets/presign + 冻结字段逐键（file_name 空串不落线）+ direct 响应投影', async () => {
    const { calls, fetchImpl } = uploadStackResponder()
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    const session = await api.registerAssetUpload(ORG, CONV, WS, {
      mime: 'image/png',
      sizeBytes: 8,
      objectHash: OBJECT_HASH,
      fileName: '',
      clientUploadId: '11111111-1111-4111-8111-111111111111',
    })
    expect(calls[0]?.url).toBe(`/api/v1/seat/enterprise/organizations/${ORG}/assets/presign`)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      conversation_id: CONV,
      mime: 'image/png',
      size_bytes: 8,
      object_hash: OBJECT_HASH,
      workspace_id: WS,
      client_upload_id: '11111111-1111-4111-8111-111111111111',
      operation: 'register',
    })  // file_name 空串不落线（服务端可选展示名纪律）
    expect(session.objectKey).toBe(OBJECT_KEY)
    expect(session.attemptId).toBe(1)
    expect(session.grant?.url).toBe(GRANT_URL)
    expect(session.grant?.headers).toEqual({ 'Content-Type': 'image/png', 'x-amz-checksum-sha256': CHECKSUM })

    // file_name 非空 → 落线（CS-BE-01 可选展示名）。
    const { calls: calls2, fetchImpl: fetchImpl2 } = uploadStackResponder()
    const api2 = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl: fetchImpl2, getToken: () => 'tok' }) })
    await api2.registerAssetUpload(ORG, CONV, WS, { mime: 'image/png', sizeBytes: 8, objectHash: OBJECT_HASH, fileName: '截图.png', clientUploadId: '11111111-1111-4111-8111-111111111111' })
    expect((JSON.parse(String(calls2[0]?.init?.body)) as { file_name?: string }).file_name).toBe('截图.png')
  })

  it('confirm：POST assets/confirm + {object_key, attempt_id, workspace_id} 请求体 → asset_id 投影', async () => {
    const { calls, fetchImpl } = uploadStackResponder()
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    const confirmed = await api.confirmAssetUpload(ORG, WS, OBJECT_KEY, 1)
    expect(calls[0]?.url).toBe(`/api/v1/seat/enterprise/organizations/${ORG}/assets/confirm`)
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ object_key: OBJECT_KEY, attempt_id: 1, workspace_id: WS })
    expect(confirmed.assetId).toBe('8100000000000000001')
  })

  it('发送 asset_ids：空正文省略 body 键 + asset_ids 数组；纯文本不出现 asset_ids', async () => {
    const { calls, fetchImpl } = uploadStackResponder()
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    await api.sendMessage(ORG, CONV, {
      body: '',
      clientMsgId: 'seat-cm-2',
      workspaceId: WS,
      identityId: IDENTITY,
      assetIds: ['8100000000000000001'],
    })
    const wire = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>
    expect(wire.body).toBeUndefined()
    expect(wire.asset_ids).toEqual(['8100000000000000001'])
    expect(wire.client_msg_id).toBe('seat-cm-2')

    const { calls: calls2, fetchImpl: fetchImpl2 } = uploadStackResponder()
    const api2 = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl: fetchImpl2, getToken: () => 'tok' }) })
    await api2.sendMessage(ORG, CONV, { body: '您好', clientMsgId: 'seat-cm-3', workspaceId: WS, identityId: IDENTITY })
    const wire2 = JSON.parse(String(calls2[0]?.init?.body)) as Record<string, unknown>
    expect(wire2.body).toBe('您好')
    expect(wire2.asset_ids).toBeUndefined()
  })

  it('上传编排顺序钉死（TEST-00）：presign → 裸 PUT → confirm（不可乱序/跳步；hash 先于 presign）', async () => {
    const { calls, fetchImpl } = uploadStackResponder()
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    const result = await runSeatAttachmentUpload({
      api,
      orgId: ORG,
      conversationId: CONV,
      workspaceId: WS,
      file: new Blob([FILE_BYTES.slice()], { type: 'image/png' }),
      fileName: '截图.png',
    })
    // 顺序唯一事实源：calls 路径序列。
    expect(calls.map((call) => call.url.split('?')[0])).toEqual([
      `/api/v1/seat/enterprise/organizations/${ORG}/assets/presign`,
      GRANT_URL.split('?')[0],
      `/api/v1/seat/enterprise/organizations/${ORG}/assets/confirm`,
    ])
    // PUT 形状（V3-C04 s3_put）：grant 签名头逐字；零 Authorization/Cookie
    // （业务凭据绝不发往对象存储——请求捕获可证）。
    const putInit = calls[1]?.init as RequestInit
    expect(putInit.method).toBe('PUT')
    expect((putInit.headers as Record<string, string>)['Content-Type']).toBe('image/png')
    expect((putInit.headers as Record<string, string>)['x-amz-checksum-sha256']).toBe(CHECKSUM)
    expect((putInit.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(result.assetId).toBe('8100000000000000001')
    expect(result.objectHash).toBe(await blobSha256Hex(new Blob([FILE_BYTES.slice()])))
  })

  it('撤权取消信号传入实际PUT，取消后不继续confirm', async () => {
    const { calls, fetchImpl } = uploadStackResponder()
    const controller = new AbortController()
    let putSignal: AbortSignal | null | undefined
    const guardedFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.split('?')[0] !== GRANT_URL.split('?')[0]) return fetchImpl(url, init)
      calls.push({ url, init })
      putSignal = init?.signal
      controller.abort()
      throw new DOMException('Synthetic upload cancelled', 'AbortError')
    }
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl: guardedFetch, getToken: () => 'tok' }) })
    await expect(runSeatAttachmentUpload({
      api, orgId: ORG, conversationId: CONV, workspaceId: WS,
      file: new Blob([FILE_BYTES.slice()], { type: 'image/png' }), signal: controller.signal,
    })).rejects.toThrow()
    expect(putSignal).toBe(controller.signal)
    expect(putSignal?.aborted).toBe(true)
    expect(calls.map((call) => call.url.split('?')[0])).toEqual([
      `/api/v1/seat/enterprise/organizations/${ORG}/assets/presign`, GRANT_URL.split('?')[0],
    ])
  })

  it('presign 响应无有效 upload 块 → fail-closed：PUT/confirm 均不发生', async () => {
    const presignNoUpload = `{"object_key":"${OBJECT_KEY}","session_state":"GRANTED","attempt_id":1}`
    const calls: RecordedCall[] = []
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, init })
      return envelope(presignNoUpload)
    }
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    let thrown: unknown = null
    try {
      await runSeatAttachmentUpload({
        api,
        orgId: ORG,
        conversationId: CONV,
        workspaceId: WS,
        file: new Blob([FILE_BYTES.slice()], { type: 'image/png' }),
        fileName: '截图.png',
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(SeatUploadTargetMissingError)
    expect(calls).toHaveLength(1) // 仅 presign；无 PUT/confirm/发送。
  })

  it('confirm 409（服务端冲突）→ conflict 分类（不伪成功）', async () => {
    const calls: RecordedCall[] = []
    let presignDone = false
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, init })
      const path = url.split('?')[0] ?? url
      if (path.endsWith('/assets/presign')) {
        presignDone = true
        return envelope(PRESIGN_PAYLOAD)
      }
      if (path === GRANT_URL.split('?')[0]) return new Response('', { status: 200 })
      if (path.endsWith('/assets/confirm')) {
        return new Response('{"code":409,"msg":"asset bind conflict","payload":{}}', { status: 409 })
      }
      return new Response('{"code":404,"msg":"not found","payload":{}}', { status: 404 })
    }
    const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
    let thrown: unknown = null
    try {
      await runSeatAttachmentUpload({
        api,
        orgId: ORG,
        conversationId: CONV,
        workspaceId: WS,
        file: new Blob([FILE_BYTES.slice()], { type: 'image/png' }),
        fileName: '截图.png',
      })
    } catch (error) {
      thrown = error
    }
    expect(presignDone).toBe(true)
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('conflict')
  })

  it('SHA-256 形状：blobSha256Hex 64 位小写 hex + isValidSha256Hex 白名单', async () => {
    const hash = await blobSha256Hex(new Blob(['imboy']))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(isValidSha256Hex(hash)).toBe(true)
    expect(isValidSha256Hex('AB'.repeat(32))).toBe(false)
    expect(isValidSha256Hex('zz')).toBe(false)
  })
})

describe('CS-WEB-04 客户上下文合同（CS-BE-03 端点）', () => {
  it('fetchCustomerContext：GET context 路径 + 信封解包 + 投影；signal 透传', async () => {
    const { calls, api } = makeFetch(() =>
      envelope(
        `{"session_id":${SESSION},"workspace_id":3000000000000000003,"source":"seat",` +
          `"contact":{"masked_name":"李***","first_seen":1757000000,"last_seen":1759000000},` +
          `"history":{"sessions":[{"id":7100000000000000010,"conversation_id":${CONV},"workspace_id":3000000000000000003,"status":"closed","version":3,"rating":5,"queued_at":1758000000,"claimed_at":1758000100,"closed_at":1758000200}],"next_after_id":null},` +
          `"notes":[{"id":8200000000000000010,"business_identity_id":6000000000000000006,"created_at":1758500000}]}`,
      ),
    )
    seatTokenVault.setToken('eyJh.eyJi.c2lg')
    const controller = new AbortController()
    const ctx = await api.fetchCustomerContext(ORG, WS, SESSION, { signal: controller.signal })
    expect(ctx.sessionId).toBe(SESSION)
    expect(ctx.source).toBe('seat')
    expect(ctx.contact.maskedName).toBe('李***')
    expect(ctx.history.sessions.length).toBe(1)
    expect(ctx.notes.length).toBe(1)
    const call = calls[0]
    expect(call?.url).toBe(`/api/v1/seat/cs/organizations/${ORG}/sessions/${SESSION}/context?workspace_id=${WS}`)
    expect(call?.init?.signal).toBe(controller.signal)
  })

  it('fetchCustomerContext：403 → forbidden 分类（转接后原 Seat 失去读权语义）', async () => {
    const { api } = makeFetch(() => new Response('{"code":403,"msg":"not_session_owner","payload":{}}', { status: 403 }))
    seatTokenVault.setToken('eyJh.eyJi.c2lg')
    let caught: unknown = null
    try {
      await api.fetchCustomerContext(ORG, WS, SESSION)
    } catch (error) {
      caught = error
    }
    expect(isSeatApiError(caught)).toBe(true)
    expect(caught && typeof caught === 'object' && 'kind' in caught ? (caught as { kind: string }).kind : '').toBe('forbidden')
  })

  it('fetchCustomerContext：载荷形状非法 → TypeError（投影层 fail-closed，不猜形状）', async () => {
    const { api } = makeFetch(() => envelope('{"session_id":"not-a-tsid"}'))
    seatTokenVault.setToken('eyJh.eyJi.c2lg')
    let caught: unknown = null
    try {
      await api.fetchCustomerContext(ORG, WS, SESSION)
    } catch (error) {
      caught = error
    }
    expect(caught instanceof TypeError).toBe(true)
    expect(String(caught)).toMatch(/session_id/)
  })

  it('fetchCustomerContext：信封载荷缺失 → invalid_response（传输层分类不变）', async () => {
    const { api } = makeFetch(() => envelope('null'))
    seatTokenVault.setToken('eyJh.eyJi.c2lg')
    let caught: unknown = null
    try {
      await api.fetchCustomerContext(ORG, WS, SESSION)
    } catch (error) {
      caught = error
    }
    expect(isSeatApiError(caught)).toBe(true)
    expect(caught && typeof caught === 'object' && 'kind' in caught ? (caught as { kind: string }).kind : '').toBe('invalid_response')
  })
})

it('seat_timeout: hung presign/result-query transports classify as network and abort with a single request, no retry storm', async () => {
  const calls: RecordedCall[] = []
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    // 模拟传输挂起后超时（socket/query timeout 语义：fetch 以超时异常拒绝，
    // 而非 4xx 显式拒绝）；仅 mock 传输层，模块行为全部走真实实现。
    await new Promise((resolve) => setTimeout(resolve, 1))
    throw new DOMException('The operation timed out.', 'TimeoutError')
  }
  const api = new SeatWorkbenchApi({ client: new SeatApiClient({ fetchImpl, getToken: () => 'tok' }) })
  let uploadError: unknown = null
  try {
    await runSeatAttachmentUpload({
      api, orgId: ORG, conversationId: CONV, workspaceId: WS,
      file: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), fileName: 'timeout.png',
    })
  } catch (error) {
    uploadError = error
  }
  // presign 超时 → network 分类（fail-closed）；编排中止：恰好 1 次请求，
  // 无自动重试风暴、无 PUT/confirm 后续动作。
  expect(isSeatApiError(uploadError)).toBe(true)
  expect((uploadError as { kind: string }).kind).toBe('network')
  expect(calls).toHaveLength(1)
  expect(calls[0]!.url.endsWith('/assets/presign')).toBe(true)
  expect(calls[0]!.init?.method).toBe('POST')

  // 发送结果查询 GET 超时同样只发一次（client 内部不重试）。
  let queryError: unknown = null
  try {
    await api.fetchMessages(ORG, CONV, WS, { limit: 50 })
  } catch (error) {
    queryError = error
  }
  expect(isSeatApiError(queryError)).toBe(true)
  expect((queryError as { kind: string }).kind).toBe('network')
  expect(calls).toHaveLength(2)
  expect(calls[1]!.url).toContain(`/api/v1/seat/enterprise/conversations/${CONV}/messages`)
})

it('C04 direct recovery uses existing authenticated presign route, object_key addressing, no URL invention', async () => {
  const { api, calls } = makeFetch(() => envelope('{"object_key":"eb/1/2/20260101/aabbccdd.txt","session_state":"registered","direct_state":"FINALIZING","attempt_id":2}'))
  const key = 'eb/1/2/20260101/aabbccdd.txt'
  const status = await api.recoverAssetUpload(ORG, WS, key, 'status')
  expect(status.objectKey).toBe(key)
  expect(status.grant).toBeNull()
  const renewed = await api.recoverAssetUpload(ORG, WS, key, 'renew')
  expect(calls.map((call) => JSON.parse(String(call.init?.body)))).toEqual([
    { workspace_id: WS, object_key: key, operation: 'status' },
    { workspace_id: WS, object_key: key, operation: 'renew' },
  ])
  expect(renewed.objectKey).toBe(key)
})

describe('V3 下载直连 fetchAssetContent（B01 §1/§3：mint → S3 presigned GET 直连）', () => {
  const ASSET = '7100000000000000123'
  const S3_GET_URL = 'https://store.example/imboy/eb/1/obj-9?X-Amz-Signature=sig-dl-9'
  const DOWNLOAD_PAYLOAD = `{"url":"${S3_GET_URL}","expires_at":1900000000,"method":"GET"}`
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  /** 双通道替身：mint 路径回信封载荷；S3 URL 回原始字节。 */
  function installDownloadResponder(
    mintStatus = 200,
    mintPayloadText = DOWNLOAD_PAYLOAD,
    s3Status = 200,
  ) {
    return makeFetch((url) => {
      if (url.startsWith('https://')) {
        return new Response(PNG_BYTES.slice(), { status: s3Status, headers: { 'Content-Type': 'application/octet-stream' } })
      }
      if (mintStatus === 200) return envelope(mintPayloadText)
      return new Response(`{"code":1540,"msg":"revoked"}`, {
        status: mintStatus,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  }

  it('mint：Seat 域路径 + Bearer 头 + workspace_id query；直连：credentials omit + redirect error + 零 Authorization', async () => {
    seatTokenVault.setToken('seat.jwt.token')
    const { calls, api } = installDownloadResponder()
    const blob = await api.fetchAssetContent(ORG, WS, ASSET)
    expect(blob.size).toBe(PNG_BYTES.length)
    expect(calls).toHaveLength(2)
    // ① mint（同域，Bearer 鉴权，workspace 必填 query）。
    expect(calls[0]!.url).toBe(`/api/v1/seat/enterprise/organizations/${ORG}/assets/${ASSET}/content?workspace_id=${WS}`)
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe('Bearer seat.jwt.token')
    expect(calls[0]!.url).not.toContain('seat.jwt.token')
    // ② S3 直连（grant.url 逐字；零业务凭据）。
    expect(calls[1]!.url).toBe(S3_GET_URL)
    const s3Init = calls[1]!.init as RequestInit
    expect(s3Init.method).toBe('GET')
    expect(s3Init.credentials).toBe('omit')
    expect(s3Init.redirect).toBe('error')
    expect((s3Init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(S3_GET_URL).not.toContain('seat.jwt.token')
  })

  it('载荷缺 url（旧代理 Blob 合同未升级）→ fail-closed 错误，不发 S3 请求（无静默代理回退）', async () => {
    const { calls, api } = installDownloadResponder(200, '{"blob_ref":"legacy"}')
    let thrown: unknown = null
    try {
      await api.fetchAssetContent(ORG, WS, ASSET)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).not.toContain('blob_ref')
    expect(calls).toHaveLength(1)
  })

  it('mint 失败（revoked：403 + 信封码）→ 现行 forbidden 分类，不发 S3 请求', async () => {
    const { calls, api } = installDownloadResponder(403)
    let thrown: unknown = null
    try {
      await api.fetchAssetContent(ORG, WS, ASSET)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('forbidden')
    expect(calls).toHaveLength(1)
  })

  it('S3 4xx 终态（重签后仍失败）与 404（对象已删，不重签）', async () => {
    // 403：GAP-1 重签一次（mint×2 + S3×2）仍 403 → 冒泡 forbidden。
    const forbidden = installDownloadResponder(200, DOWNLOAD_PAYLOAD, 403)
    let thrown: unknown = null
    try {
      await forbidden.api.fetchAssetContent(ORG, WS, ASSET)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('forbidden')
    expect(forbidden.calls).toHaveLength(4)

    // 404（对象已删）：重签无意义 → 不重签直接 not_found（mint×1 + S3×1）。
    const gone = installDownloadResponder(200, DOWNLOAD_PAYLOAD, 404)
    thrown = null
    try {
      await gone.api.fetchAssetContent(ORG, WS, ASSET)
    } catch (error) {
      thrown = error
    }
    expect(isSeatApiError(thrown)).toBe(true)
    expect((thrown as { kind: string }).kind).toBe('not_found')
    expect(gone.calls).toHaveLength(2)
  })

  it('GAP-1：S3 400（Garage 过期 "Date is too old"）→ 重 mint 重试一次后成功', async () => {
    let s3Calls = 0
    const { calls, api } = makeFetch((url) => {
      if (url.startsWith('https://')) {
        s3Calls += 1
        return new Response(new Uint8Array([1, 2, 3]), {
          status: s3Calls === 1 ? 400 : 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      }
      return envelope(DOWNLOAD_PAYLOAD)
    })
    const blob = await api.fetchAssetContent(ORG, WS, ASSET)
    expect(blob.size).toBe(3)
    // mint×2 + S3×2；首跳 4xx 只触发重签，不冒泡业务错误。
    expect(calls).toHaveLength(4)
    expect(calls.filter((call) => call.url.startsWith('https://'))).toHaveLength(2)
  })
})
