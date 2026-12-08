#!/usr/bin/env bun
/**
 * 模块边界增量门禁 CLI（#177）
 *
 * 用法：
 *   bun scripts/module-boundary/check.mts                 # 门禁：有新增违规 / 扫描不完整 -> 非 0
 *   bun scripts/module-boundary/check.mts --json out.json  # 同时落盘完整清单（审计证据）
 *   bun scripts/module-boundary/check.mts --verbose        # 逐条打印放行明细
 *
 * 判定口径（三条都必须在本次运行内成立才 PASS）：
 *   1. 扫描完整：模块声明 ⇄ 磁盘目录双向一致、声明的入口文件存在、
 *      所有仓内 specifier 都解析成功、无"无法静态求值"的动态导入。
 *   2. 无新增违规：每条跨模块深导入要么命中 exceptions（精确键：importer + specifier + kind），
 *      要么命中 baseline（存量，冻结不许新增）。
 *   3. 例外未过期：manifest 里每条 exception / baseline 都必须仍然命中一条真实违规，
 *      否则视为陈旧声明并失败（防止例外清单腐化成"永久白名单"）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { audit, edgeKey, loadManifest, type AuditResult, type Manifest } from './audit.mts'
import { judge, type Verdict } from './verdict.mts'

interface Cli {
  root: string
  manifestPath: string
  jsonPath: string | null
  verbose: boolean
}

function parseArgs(argv: string[]): Cli {
  const here = path.dirname(new URL(import.meta.url).pathname)
  const repoRoot = path.resolve(here, '..', '..')
  const cli: Cli = {
    root: repoRoot,
    manifestPath: path.join(repoRoot, 'scripts', 'module-boundary', 'manifest.json'),
    jsonPath: null,
    verbose: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--root') cli.root = path.resolve(argv[++i])
    else if (arg === '--manifest') cli.manifestPath = path.resolve(argv[++i])
    else if (arg === '--json') cli.jsonPath = path.resolve(argv[++i])
    else if (arg === '--verbose') cli.verbose = true
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: bun scripts/module-boundary/check.mts [--root DIR] [--manifest FILE] [--json FILE] [--verbose]')
      process.exit(0)
    } else {
      throw new Error(`未知参数: ${arg}`)
    }
  }
  return cli
}

function formatSummary(result: AuditResult, verdict: Verdict): string {
  const c = result.counts
  const lines: string[] = []
  lines.push('Module boundary audit (#177)')
  lines.push(`  root            ${result.root}`)
  lines.push(
    `  scanned files   ${c.files} (判定域外/测试: ${result.exemptFiles})`,
  )
  lines.push(
    `  import edges    ${c.edgesTotal}  static=${c.byKind.static} reexport=${c.byKind.reexport} ` +
      `dynamic=${c.byKind.dynamic} import-type=${c.byKind['import-type']} require=${c.byKind.require}`,
  )
  lines.push(
    `  classified      same-module=${c.byClassification['same-module']} ` +
      `public-api=${c.byClassification['public-api']} shared=${c.byClassification.shared} ` +
      `external=${c.byClassification.external} asset=${c.byClassification.asset} ` +
      `exempt=${c.byClassification.exempt}`,
  )
  const declared = result.modules.filter((m) => m.declared && m.present).length
  lines.push(`  modules         ${declared} declared & present / ${result.modules.length} seen`)
  lines.push(
    `  violations      ${c.byClassification.violation} (exception=${verdict.exceptionsHit.length} ` +
      `baseline=${verdict.baselineHit.length} new=${verdict.fresh.length})`,
  )
  return lines.join('\n')
}

function main(): void {
  let cli: Cli
  try {
    cli = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`参数错误: ${(error as Error).message}`)
    process.exit(2)
  }

  let manifest: Manifest
  let result: AuditResult
  try {
    manifest = loadManifest(cli.manifestPath)
    result = audit({ root: cli.root, manifest })
  } catch (error) {
    console.error(`BLOCKED: 无法完成审计（${(error as Error).message}）`)
    process.exit(2)
  }

  const verdict = judge(result, manifest)
  console.log(formatSummary(result, verdict))
  console.log('')

  const report: string[] = []

  if (verdict.fresh.length > 0) {
    report.push(`FAIL 新增跨模块深导入 ${verdict.fresh.length} 条（门禁拒绝）：`)
    for (const edge of verdict.fresh) {
      report.push(`  - ${edge.importer}:${edge.line} [${edge.kind}] ${edge.specifier}`)
      if (edge.detail) report.push(`      ${edge.detail}`)
    }
  }

  if (verdict.scanErrors.length > 0) {
    report.push(`FAIL 扫描不完整 ${verdict.scanErrors.length} 条（不允许当作 PASS）：`)
    for (const error of verdict.scanErrors) report.push(`  - ${error}`)
  }

  if (verdict.staleExceptions.length > 0) {
    report.push(`FAIL 例外清单陈旧 ${verdict.staleExceptions.length} 条（对应的违规已不存在，请删除条目）：`)
    for (const exception of verdict.staleExceptions) {
      report.push(`  - ${edgeKey(exception)}`)
    }
  }

  if (verdict.staleBaseline.length > 0) {
    report.push(`FAIL baseline 陈旧 ${verdict.staleBaseline.length} 条（存量已收敛，请从 baseline 删除）：`)
    for (const entry of verdict.staleBaseline) report.push(`  - ${entry}`)
  }

  if (verdict.exceptionsHit.length > 0) {
    report.push(`INFO 已登记例外放行 ${verdict.exceptionsHit.length} 条：`)
    for (const edge of verdict.exceptionsHit) report.push(`  ~ ${edgeKey(edge)}`)
  }

  if (verdict.baselineHit.length > 0) {
    report.push(`WARN 存量违规（baseline 冻结，只减不增）${verdict.baselineHit.length} 条：`)
    for (const edge of verdict.baselineHit) report.push(`  ~ ${edgeKey(edge)}`)
  }

  if (cli.verbose) {
    const shared = result.edges.filter((edge) => edge.classification === 'shared')
    report.push(`INFO 模块 → 共享层引用 ${shared.length} 条（共享层以 manifest.sharedSurfaces 为准）：`)
    const byTarget = new Map<string, number>()
    for (const edge of shared) {
      const key = edge.resolved ?? edge.specifier
      byTarget.set(key, (byTarget.get(key) ?? 0) + 1)
    }
    for (const [target, count] of Array.from(byTarget.entries()).sort((a, b) => b[1] - a[1])) {
      report.push(`  · ${target} (${count})`)
    }
  }

  if (report.length > 0) {
    console.log(report.join('\n'))
    console.log('')
  }

  if (cli.jsonPath) {
    const payload = {
      generatedAt: new Date().toISOString(),
      root: result.root,
      counts: result.counts,
      verdict: {
        ok: verdict.ok,
        exceptions: verdict.exceptionsHit.map(edgeKey),
        baseline: verdict.baselineHit.map(edgeKey),
        fresh: verdict.fresh.map(edgeKey),
        staleExceptions: verdict.staleExceptions.map(edgeKey),
        staleBaseline: verdict.staleBaseline,
        scanErrors: verdict.scanErrors,
      },
      modules: result.modules,
      edges: result.edges,
    }
    fs.mkdirSync(path.dirname(cli.jsonPath), { recursive: true })
    fs.writeFileSync(cli.jsonPath, `${JSON.stringify(payload, null, 2)}\n`)
    console.log(`inventory written: ${cli.jsonPath}`)
  }

  if (verdict.ok) {
    console.log('PASS 模块边界门禁通过：无新增跨模块深导入，扫描完整。')
    process.exit(0)
  }
  console.log('FAIL 模块边界门禁未通过。')
  process.exit(1)
}

main()
