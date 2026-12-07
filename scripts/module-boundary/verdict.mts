/**
 * 模块边界判决策略（#177）——与扫描器分离，便于负向测试直接驱动。
 *
 * 三条判据（缺一即 FAIL）：
 *   1. 无新增违规：每条跨模块深导入必须精确命中 exceptions 或 baseline 的键。
 *   2. 扫描完整：scanErrors 非空即 FAIL（不完整扫描不得报 PASS）。
 *   3. 声明未过期：exceptions / baseline 每条都必须仍命中真实违规，否则 FAIL。
 */
import { edgeKey, type AuditResult, type Edge, type Manifest } from './audit.mts'

export interface Verdict {
  exceptionsHit: Edge[]
  baselineHit: Edge[]
  fresh: Edge[]
  staleExceptions: Manifest['exceptions']
  staleBaseline: string[]
  scanErrors: string[]
  ok: boolean
}

export function judge(result: AuditResult, manifest: Manifest): Verdict {
  const pending = new Map<string, Edge>()
  for (const edge of result.edges) {
    if (edge.classification === 'violation') pending.set(edgeKey(edge), edge)
  }

  const exceptionsHit: Edge[] = []
  const staleExceptions: Manifest['exceptions'] = []
  for (const exception of manifest.exceptions) {
    const key = edgeKey(exception)
    const edge = pending.get(key)
    if (edge) {
      exceptionsHit.push(edge)
      pending.delete(key)
    } else {
      staleExceptions.push(exception)
    }
  }

  const baselineHit: Edge[] = []
  const staleBaseline: string[] = []
  for (const raw of manifest.baseline.violations) {
    const edge = pending.get(raw)
    if (edge) {
      baselineHit.push(edge)
      pending.delete(raw)
    } else {
      staleBaseline.push(raw)
    }
  }

  const fresh = Array.from(pending.values())
  const scanErrors = result.scanErrors
  return {
    exceptionsHit,
    baselineHit,
    fresh,
    staleExceptions,
    staleBaseline,
    scanErrors,
    ok: fresh.length === 0 && scanErrors.length === 0 && staleExceptions.length === 0 && staleBaseline.length === 0,
  }
}
