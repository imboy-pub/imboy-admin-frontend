#!/usr/bin/env bun
/**
 * S3S-V3 Agent 3 —— trace.zip 网络证据抽取器（U-AD-02）。
 *
 * 从 Playwright trace 输出目录抽取所有 S3/presigned 请求的 request 面证据：
 * - 只保留 S3 侧请求（判定：URL 带签名 query 键，或 host ≠ 应用 origin 且带
 *   X-Amz-/XAmz- 签名键）；应用 origin 的 API 请求不落盘（其头可能含
 *   Authorization/Cookie —— 证据脱敏红线：JWT/Cookie 不入档案）。
 * - 对每个 S3 请求记录：method / scheme+host+path / query 键名集合 /
 *   掩码后的 query / 完整请求头（S3 合同要求零业务头，头值本身是证据，
 *   但 Cookie/Authorization 类头即使出现也只记键名+掩码值）。
 * - 掩码规则（REDACT_RULES 见下方 MASK_QUERY_KEYS / MASK_HEADER_KEYS）：
 *   值整体替换为 `REDACTED(len=<n>)`，键名保留。
 *
 * 用法：
 *   bun scripts/w602-trace-network-extract.mts <traceDir> <outJson>
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const TRACE_DIR = process.argv[2] ?? 'test-results/admin-acceptance'
const OUT_JSON = process.argv[3] ?? 'test-results/admin-acceptance/s3-network-evidence.json'

/** presigned URL 的签名相关 query 键（值必须掩码）。 */
const MASK_QUERY_KEYS = new Set([
  'X-Amz-Signature', 'X-Amz-Credential', 'X-Amz-Date', 'X-Amz-Algorithm',
  'X-Amz-Security-Token', 'XAmz-Signature', 'XAmz-Credential', 'XAmz-Date',
  'X-Amz-SignedHeaders', 'signature', 'sig', 'token', 'expires', 'Expires',
  'Amz-Signature',
])
/** 请求/响应头中若出现，只记键名与掩码值（S3 直连合同下不应出现）。 */
const MASK_HEADER_KEYS = new Set([
  'authorization', 'cookie', 'set-cookie', 'x-cs-visit-token', 'x-imboy-token',
])

function maskQuery(query: string): { masked: string; keys: string[] } {
  if (!query) return { masked: '', keys: [] }
  const pairs = query.split('&')
  const keys: string[] = []
  const maskedPairs = pairs.map((pair) => {
    const eq = pair.indexOf('=')
    const key = eq === -1 ? pair : pair.slice(0, eq)
    const value = eq === -1 ? '' : pair.slice(eq + 1)
    keys.push(key)
    if ([...MASK_QUERY_KEYS].some((k) => k.toLowerCase() === key.toLowerCase())) {
      return `${key}=REDACTED(len=${value.length})`
    }
    return `${key}=${value}`
  })
  return { masked: maskedPairs.join('&'), keys }
}

function maskHeaderValue(name: string, value: string): string {
  if (MASK_HEADER_KEYS.has(name.toLowerCase())) {
    return `REDACTED(len=${value.length})`
  }
  return value
}

type ResourceSnapshot = {
  request?: {
    url?: string
    method?: string
    headers?: Array<{ name?: string; value?: string }>
  }
  response?: { status?: number }
  pageId?: string
  frameId?: string
}

function isZip(file: string): boolean {
  return readFileSync(file).subarray(0, 2).toString('latin1') === 'PK'
}

function extractTraceEntries(zipPath: string): string[] {
  // bun 自带 unzip；trace zip 内 trace.trace 为 NDJSON。输出到临时目录解析。
  const tmp = `${zipPath}.ex`
  try {
    mkdirSync(tmp, { recursive: true })
    execFileSync('unzip', ['-o', '-q', zipPath, '-d', tmp])
    const files = readdirSync(tmp, { recursive: true, encoding: 'utf8' }) as unknown as string[]
    const lines: string[] = []
    for (const f of files) {
      if (!f.endsWith('.trace') && !f.endsWith('.network')) continue
      const full = path.join(tmp, f)
      lines.push(...readFileSync(full, 'utf8').split('\n').filter((l) => l.trim() !== ''))
    }
    return lines
  } finally {
    execFileSync('rm', ['-rf', tmp])
  }
}

type S3RequestRecord = {
  traceFile: string
  method: string
  urlSchemeHostPath: string
  queryKeys: string[]
  queryMasked: string
  status: number | null
  requestHeaders: Record<string, string>
  businessCredentialHeaders: string[]
}

function collect(): S3RequestRecord[] {
  const records: S3RequestRecord[] = []
  const zips: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.zip') && isZip(full)) zips.push(full)
    }
  }
  try {
    walk(TRACE_DIR)
  } catch (err) {
    console.error(`trace dir 不可读: ${TRACE_DIR}: ${String(err)}`)
    process.exit(2)
  }
  for (const zip of zips) {
    let snapshots: ResourceSnapshot[] = []
    try {
      for (const line of extractTraceEntries(zip)) {
        let event: { type?: string; snapshot?: ResourceSnapshot }
        try {
          event = JSON.parse(line) as { type?: string; snapshot?: ResourceSnapshot }
        } catch {
          continue
        }
        if (event.type === 'resource-snapshot' && event.snapshot) {
          snapshots.push(event.snapshot)
        }
      }
    } catch (err) {
      console.error(`trace 解析失败 ${zip}: ${String(err)}`)
      continue
    }
    for (const snap of snapshots) {
      const url = snap.request?.url ?? ''
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        continue
      }
      const queryKeys = [...parsed.searchParams.keys()]
      const looksSigned = queryKeys.some((k) =>
        /amz|signature|^sig$|token/i.test(k))
      if (!looksSigned) continue // 只收 S3/带签名请求面
      const headers: Record<string, string> = {}
      const credHeaders: string[] = []
      for (const h of snap.request?.headers ?? []) {
        const name = (h.name ?? '').toLowerCase()
        const value = h.value ?? ''
        if (MASK_HEADER_KEYS.has(name)) {
          credHeaders.push(name)
          headers[name] = maskHeaderValue(name, value)
        } else {
          headers[name] = maskHeaderValue(name, value)
        }
      }
      records.push({
        traceFile: path.relative(TRACE_DIR, zip),
        method: snap.request?.method ?? '',
        urlSchemeHostPath: `${parsed.protocol}//${parsed.host}${parsed.pathname}`,
        queryKeys,
        queryMasked: maskQuery(parsed.search.replace(/^\?/, '')).masked,
        status: snap.response?.status ?? null,
        requestHeaders: headers,
        businessCredentialHeaders: credHeaders,
      })
    }
  }
  return records
}

const records = collect()
mkdirSync(path.dirname(OUT_JSON), { recursive: true })
writeFileSync(OUT_JSON, `${JSON.stringify({
  generatedAt: new Date().toISOString(),
  traceDir: TRACE_DIR,
  redactRules: {
    queryMaskKeys: [...MASK_QUERY_KEYS],
    headerMaskKeys: [...MASK_HEADER_KEYS],
    rule: '键名保留，值替换为 REDACTED(len=<原始字节数>)；应用 origin API 请求不入档',
  },
  s3RequestCount: records.length,
  requestsWithBusinessCredentials: records.filter((r) => r.businessCredentialHeaders.length > 0).length,
  records,
}, null, 2)}\n`)
console.log(`[w602-trace-extract] S3 requests=${records.length} withBusinessCredHeaders=${records.filter((r) => r.businessCredentialHeaders.length > 0).length} -> ${OUT_JSON}`)
