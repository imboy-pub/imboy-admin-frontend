#!/usr/bin/env node
// 校验管理后台 E2E 场景清单。
//
// 两种模式：
// 1) 固定数据清单（TSID fixture，IMBOY_TEST_SCENARIO_MANIFEST 指向的 JSON）：
//      node tests/e2e/scripts/check_scenario_manifest.mjs [--strict] <manifest.json>
//    - 默认模式: 校验结构（缺字段时警告，退出码 0），便于先跑 test.skip 流程。
//    - --strict : 缺字段或仍含 <...> 占位符时报错并退出码 1，用于 CI / 正式回归前 preflight。
//    结构契约见 tests/e2e/support/scenarioManifest.ts。
//
// 2) 业务流清单（ADM-08 critical business-flow inventory，树内 tests/e2e/scenarios/business-flows.json）：
//      node tests/e2e/scripts/check_scenario_manifest.mjs --inventory <manifest.json>
//    - 始终严格：缺字段 / 未知 status / entrypoint 指向不存在的 spec / blocked 未写明原因
//      均报错并退出码 1（缺清单文件退出码 2）。清单缺失、静默跳过在 CI 不允许。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const isPlaceholder = (value) =>
  typeof value === 'string' && /^<.*>$/.test(value.trim())

// ---------------------------------------------------------------------------
// 模式 1：TSID fixture 清单（既有契约，保持不变）
// ---------------------------------------------------------------------------

function checkId(scenarioId, fieldPath, value, problems) {
  if (value === undefined || value === null || value === '') {
    problems.push(`${scenarioId}: 缺少 ${fieldPath}`)
    return
  }
  if (isPlaceholder(value)) {
    problems.push(`${scenarioId}: ${fieldPath} 仍是占位符 ${value}，请替换为真实 TSID`)
  }
}

function checkIdList(scenarioId, fieldPath, value, problems) {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(`${scenarioId}: 缺少 ${fieldPath}（应为非空数组）`)
    return
  }
  value.forEach((item, i) => checkId(scenarioId, `${fieldPath}[${i}]`, item, problems))
}

/** 校验 TSID fixture 清单（IMBOY_TEST_SCENARIO_MANIFEST 契约），返回问题数组。 */
export function validateFixtureManifest(manifest) {
  const problems = []

  const scenarios = manifest?.scenarios
  if (typeof scenarios !== 'object' || scenarios === null) {
    return ['场景清单缺少顶层 scenarios 对象']
  }

  const RESOLVE = 'adm_e2e_02_report_center_resolve'
  const BATCH = 'adm_e2e_03_report_center_batch'
  const GOVERN = 'adm_e2e_05_channel_message_govern'
  const TARGETS = ['group', 'channel', 'user']

  const resolve = scenarios[RESOLVE]
  if (!resolve) {
    problems.push(`缺少场景 ${RESOLVE}`)
  } else {
    for (const t of TARGETS) checkId(RESOLVE, `${t}.reportId`, resolve[t]?.reportId, problems)
  }

  const batch = scenarios[BATCH]
  if (!batch) {
    problems.push(`缺少场景 ${BATCH}`)
  } else {
    for (const t of TARGETS) checkIdList(BATCH, `${t}.reportIds`, batch[t]?.reportIds, problems)
  }

  const govern = scenarios[GOVERN]
  if (!govern) {
    problems.push(`缺少场景 ${GOVERN}`)
  } else {
    checkId(GOVERN, 'channelId', govern.channelId, problems)
  }

  return problems
}

// ---------------------------------------------------------------------------
// 模式 2：业务流清单（ADM-08 inventory）
// ---------------------------------------------------------------------------

const INVENTORY_STATUSES = ['ci-pr', 'ci-nightly', 'blocked']
const REQUIRED_TEXT_FIELDS = ['title', 'owner', 'risk', 'setup', 'oracle']

/**
 * 校验业务流清单。rootDir 用于解析 entrypoint.spec/config 的仓库相对路径，
 * 传入 path.parse(import.meta.url) 不可用时的显式根目录；测试可注入临时目录。
 */
export function validateBusinessFlowInventory(manifest, rootDir) {
  const problems = []

  if (typeof manifest !== 'object' || manifest === null) {
    return ['业务流清单不是 JSON 对象']
  }

  const scenarios = manifest.scenarios
  if (!Array.isArray(scenarios) || scenarios.length === 0) {
    return ['业务流清单缺少非空 scenarios 数组']
  }

  const seenIds = new Set()
  scenarios.forEach((entry, index) => {
    const label = typeof entry?.id === 'string' && entry.id.length > 0
      ? entry.id
      : `scenarios[${index}]`

    if (typeof entry !== 'object' || entry === null) {
      problems.push(`${label}: 场景条目必须是对象`)
      return
    }

    // id：非空、唯一、无占位符
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) {
      problems.push(`${label}: 缺少 id`)
    } else if (isPlaceholder(entry.id)) {
      problems.push(`${label}: id 仍是占位符 ${entry.id}`)
    } else if (seenIds.has(entry.id)) {
      problems.push(`${label}: id 重复`)
    }
    seenIds.add(typeof entry.id === 'string' ? entry.id : label)

    // 必填文本字段：title/owner/risk/setup/oracle
    for (const field of REQUIRED_TEXT_FIELDS) {
      const value = entry[field]
      if (typeof value !== 'string' || value.trim().length === 0) {
        problems.push(`${label}: 缺少 ${field}`)
      } else if (isPlaceholder(value)) {
        problems.push(`${label}: ${field} 仍是占位符 ${value}`)
      }
    }

    // entrypoint：spec 必须真实存在且位于 tests/e2e 下；config 可选但存在性同样校验
    const entrypoint = entry.entrypoint
    if (typeof entrypoint !== 'object' || entrypoint === null) {
      problems.push(`${label}: 缺少 entrypoint（{ spec, config? }）`)
    } else {
      const spec = entrypoint.spec
      if (typeof spec !== 'string' || spec.trim().length === 0) {
        problems.push(`${label}: 缺少 entrypoint.spec`)
      } else if (isPlaceholder(spec)) {
        problems.push(`${label}: entrypoint.spec 仍是占位符 ${spec}`)
      } else {
        if (!spec.startsWith('tests/e2e/') || !spec.endsWith('.spec.ts')) {
          problems.push(`${label}: entrypoint.spec 必须是 tests/e2e/ 下的 *.spec.ts（当前 ${spec}）`)
        }
        const specPath = path.resolve(rootDir, spec)
        if (!fs.existsSync(specPath)) {
          problems.push(`${label}: entrypoint.spec 指向不存在的文件 ${spec}`)
        }
      }
      const config = entrypoint.config
      if (config !== undefined) {
        if (typeof config !== 'string' || config.trim().length === 0) {
          problems.push(`${label}: entrypoint.config 为空（省略该字段或填写配置文件路径）`)
        } else if (!fs.existsSync(path.resolve(rootDir, config))) {
          problems.push(`${label}: entrypoint.config 指向不存在的文件 ${config}`)
        }
      }
    }

    // status：枚举内；blocked 必须写明缺失环境（不得静默）
    const status = entry.status
    if (typeof status !== 'string' || status.trim().length === 0) {
      problems.push(`${label}: 缺少 status（${INVENTORY_STATUSES.join(' | ')}）`)
    } else if (!INVENTORY_STATUSES.includes(status)) {
      problems.push(`${label}: 未知 status "${status}"（允许值：${INVENTORY_STATUSES.join(' | ')}）`)
    } else if (status === 'blocked') {
      const reason = entry.blocked_reason
      if (typeof reason !== 'string' || reason.trim().length === 0) {
        problems.push(`${label}: status=blocked 必须提供 blocked_reason 写明缺失的环境（不得静默）`)
      } else if (isPlaceholder(reason)) {
        problems.push(`${label}: blocked_reason 仍是占位符 ${reason}`)
      }
    }
  })

  return problems
}

/** 当前文件所在仓库根目录（tests/e2e/scripts/ 的上三级）。 */
export function repoRootFromScript() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function readManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) {
    console.error(`场景清单不存在: ${manifestPath}`)
    process.exit(2)
  }

  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (e) {
    console.error(`场景清单不是合法 JSON: ${e.message}`)
    process.exit(2)
  }
}

function reportAndExit(problems, { strict, modeLabel, manifestPath }) {
  if (problems.length === 0) {
    console.log(`✔ ${modeLabel}校验通过: ${manifestPath}`)
    process.exit(0)
  }

  const label = strict ? 'ERROR' : 'WARN'
  for (const p of problems) console.error(`[${label}] ${p}`)
  if (strict) {
    console.error(`✖ 严格模式下场景清单未就绪（${problems.length} 项），请补全后重试。`)
    process.exit(1)
  }
  console.error(`⚠ 场景清单存在 ${problems.length} 项缺失，相关用例将被 test.skip。`)
  process.exit(0)
}

function main(argv) {
  const strict = argv.includes('--strict')
  const inventory = argv.includes('--inventory')
  const manifestPath = argv.find((a) => !a.startsWith('--'))

  if (!manifestPath) {
    console.error('用法: node tests/e2e/scripts/check_scenario_manifest.mjs [--strict] <manifest.json>')
    console.error('      node tests/e2e/scripts/check_scenario_manifest.mjs --inventory <business-flows.json>')
    process.exit(2)
  }

  if (inventory) {
    // 业务流清单：始终严格（缺清单/未知 entrypoint/缺失 spec 文件必须失败）
    const manifest = readManifest(manifestPath)
    reportAndExit(validateBusinessFlowInventory(manifest, repoRootFromScript()), {
      strict: true,
      modeLabel: '业务流清单（ADM-08 inventory）',
      manifestPath,
    })
  }

  const manifest = readManifest(manifestPath)
  reportAndExit(validateFixtureManifest(manifest), {
    strict,
    modeLabel: '场景清单结构与必填字段',
    manifestPath,
  })
}

// 仅直接运行时执行 CLI；被 node --test 导入时只暴露校验函数
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}
