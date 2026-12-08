/**
 * 模块边界门禁负向测试（#177）
 *
 * 目的：证明门禁**真的会红**，而不是"永远是 PASS"的空门禁。
 * 覆盖：静态导入 / 动态导入（含无插值模板）/ 重导出 / import() 类型 / 路径别名 /
 *       同模块内部引用 / 跨模块公共面 / 资源导入 / 未声明模块 / 入口缺失 /
 *       无法静态求值的动态导入 / 例外过期 / baseline 只减不增。
 *
 * 夹具在系统临时目录里现场生成（不落仓）：避免夹具被 tsc/knip/eslint 扫描，
 * 也避免夹具与真实 tsconfig 漂移。
 */
import { afterAll, describe, expect, it } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { audit, edgeKey, isAssetSpecifier, type AuditResult, type Manifest } from '../module-boundary/audit.mts'
import { judge } from '../module-boundary/verdict.mts'

const tempRoots: string[] = []

afterAll(() => {
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true })
})

const TSCONFIG = {
  compilerOptions: {
    target: 'ESNext',
    module: 'ESNext',
    moduleResolution: 'bundler',
    strict: true,
    noEmit: true,
    jsx: 'react-jsx',
    paths: { '@/*': ['./src/*'] },
  },
  include: ['src'],
}

function baseManifest(): Manifest {
  return {
    schemaVersion: 1,
    moduleRoot: 'src/modules',
    scope: {
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exemptFilePatterns: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    },
    sharedSurfaces: ['src/components', 'src/pages'],
    allowUnresolved: [],
    allowUnanalyzable: [],
    modules: {
      alpha: {
        purpose: 'fixture module alpha',
        publicEntrypoints: ['index.ts', 'api/index.ts'],
        publicSpecifiers: ['@/modules/alpha', '@/modules/alpha/api'],
      },
      beta: {
        purpose: 'fixture module beta',
        publicEntrypoints: ['index.ts'],
        publicSpecifiers: ['@/modules/beta'],
      },
    },
    exceptions: [],
    baseline: { note: 'fixture', violations: [] },
  }
}

/** 每个夹具都具备的最小可解析骨架：两个模块 + 各自的公共面与内部实现。 */
function baseFiles(): Record<string, string> {
  return {
    'src/modules/alpha/index.ts': "export * from './api'\n",
    'src/modules/alpha/api/index.ts': "export { alphaHelper } from '../internal/inner'\n",
    'src/modules/alpha/internal/inner.ts': 'export const alphaHelper = 1\nexport type AlphaType = { a: number }\n',
    'src/modules/alpha/feature/page.ts': "import { alphaHelper } from '../internal/inner'\nexport const v = alphaHelper\n",
    'src/modules/beta/index.ts': 'export const betaValue = 2\n',
    'src/components/shared.ts': 'export const sharedValue = 3\n',
    'src/pages/Home.tsx': "import { betaValue } from '@/modules/beta'\nexport const home = betaValue\n",
  }
}

function makeRepo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'module-boundary-'))
  tempRoots.push(root)
  const all = { 'tsconfig.json': JSON.stringify(TSCONFIG, null, 2), ...files }
  for (const [rel, content] of Object.entries(all)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

function run(files: Record<string, string>, manifest: Manifest = baseManifest()): AuditResult {
  const root = makeRepo(files)
  return audit({ root, manifest, tsconfig: 'tsconfig.json' })
}

function violations(result: AuditResult) {
  return result.edges.filter((edge) => edge.classification === 'violation')
}

describe('扫描完整性基线', () => {
  it('无违规夹具本身必须 PASS（否则后续负向断言无意义）', () => {
    const result = run(baseFiles())
    const verdict = judge(result, baseManifest())
    expect(result.scanErrors).toEqual([])
    expect(violations(result)).toEqual([])
    expect(verdict.ok).toBe(true)
  })

  it('统计口径覆盖静态/重导出/动态三类，且边数非零', () => {
    const result = run(baseFiles())
    expect(result.counts.files).toBeGreaterThan(0)
    expect(result.counts.edgesTotal).toBeGreaterThan(0)
    expect(result.counts.byKind.static).toBeGreaterThan(0)
    expect(result.counts.byKind.reexport).toBeGreaterThan(0)
  })
})

describe('违规判定：跨模块深导入', () => {
  it('（静态 · 路径别名）模块外代码深导入 → 违规且门禁 FAIL', () => {
    const result = run({ ...baseFiles(), 'src/pages/Deep.tsx': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const d = alphaHelper\n" })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('static')
    expect(found[0].targetModule).toBe('alpha')
    expect(found[0].importer).toBe('src/pages/Deep.tsx')
    expect(judge(result, baseManifest()).ok).toBe(false)
    expect(judge(result, baseManifest()).fresh).toHaveLength(1)
  })

  it('（静态 · 相对路径）跨模块 `../` 深导入同样被抓（不靠别名兜底）', () => {
    const result = run({ ...baseFiles(), 'src/modules/beta/leak.ts': "import { alphaHelper } from '../alpha/internal/inner'\nexport const l = alphaHelper\n" })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].importerModule).toBe('beta')
    expect(found[0].targetModule).toBe('alpha')
  })

  it('（动态 · 字面量）import() 深导入 → 违规', () => {
    const result = run({ ...baseFiles(), 'src/pages/Lazy.tsx': "export const load = () => import('@/modules/alpha/internal/inner')\n" })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('dynamic')
  })

  it('（动态 · 无插值模板）import(`...`) 深导入 → 违规', () => {
    const result = run({ ...baseFiles(), 'src/pages/LazyTpl.tsx': 'export const load = () => import(`@/modules/alpha/internal/inner`)\n' })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('dynamic')
  })

  it('（重导出）export * from 深路径 → 违规', () => {
    const result = run({ ...baseFiles(), 'src/pages/Reexport.ts': "export * from '@/modules/alpha/internal/inner'\n" })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('reexport')
  })

  it('（重导出 · 命名）export { x } from 深路径 → 违规', () => {
    const result = run({ ...baseFiles(), 'src/pages/ReexportNamed.ts': "export { alphaHelper } from '@/modules/alpha/internal/inner'\n" })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('reexport')
  })

  it('（类型）import("...") 类型深导入 → 违规', () => {
    const result = run({
      ...baseFiles(),
      'src/pages/TypeOnly.ts': "export type T = import('@/modules/alpha/internal/inner').AlphaType\n",
    })
    const found = violations(result)
    expect(found).toHaveLength(1)
    expect(found[0].kind).toBe('import-type')
  })

  it('模块间经公共入口（index/api）引用 → public-api，不是违规', () => {
    const result = run({
      ...baseFiles(),
      'src/modules/beta/index.ts': "import { alphaHelper } from '@/modules/alpha/api'\nexport const betaValue = alphaHelper\n",
    })
    expect(violations(result)).toEqual([])
    expect(result.counts.byClassification['public-api']).toBeGreaterThan(0)
  })

  it('同模块内部深导入 → same-module，不是违规', () => {
    const result = run(baseFiles())
    const sameModule = result.edges.filter((edge) => edge.classification === 'same-module')
    expect(sameModule.length).toBeGreaterThan(0)
    expect(sameModule.every((edge) => edge.importerModule === edge.targetModule)).toBe(true)
  })

  it('模块 → 共享层（components/pages）→ shared，不是违规', () => {
    const result = run({
      ...baseFiles(),
      'src/modules/beta/index.ts': "import { sharedValue } from '@/components/shared'\nexport const betaValue = sharedValue\n",
    })
    expect(violations(result)).toEqual([])
    expect(result.counts.byClassification.shared).toBeGreaterThan(0)
  })

  it('测试文件里的深导入只登记（exempt），不产生违规', () => {
    const result = run({
      ...baseFiles(),
      'src/pages/Deep.test.ts': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const t = alphaHelper\n",
    })
    expect(violations(result)).toEqual([])
    expect(result.counts.byClassification.exempt).toBeGreaterThan(0)
  })
})

describe('扫描不完整一律 FAIL（不得报 PASS）', () => {
  it('新增模块未在 manifest 声明 → scanError', () => {
    const result = run({ ...baseFiles(), 'src/modules/gamma/index.ts': 'export const g = 1\n' })
    expect(result.scanErrors.some((e) => e.includes('未在 manifest 声明'))).toBe(true)
    expect(judge(result, baseManifest()).ok).toBe(false)
  })

  it('manifest 声明了模块但目录不存在 → scanError', () => {
    const manifest = baseManifest()
    manifest.modules.ghost = { purpose: 'x', publicEntrypoints: ['index.ts'], publicSpecifiers: [] }
    const result = run(baseFiles(), manifest)
    expect(result.scanErrors.some((e) => e.includes('manifest 声明了模块 ghost'))).toBe(true)
    expect(judge(result, manifest).ok).toBe(false)
  })

  it('声明的公共入口文件不存在 → scanError', () => {
    const manifest = baseManifest()
    manifest.modules.alpha.publicEntrypoints.push('public.ts')
    const result = run(baseFiles(), manifest)
    expect(result.scanErrors.some((e) => e.includes('公共入口 public.ts'))).toBe(true)
    expect(judge(result, manifest).ok).toBe(false)
  })

  it('内部 specifier 解析失败 → scanError（不允许当作 external 静默跳过）', () => {
    const result = run({ ...baseFiles(), 'src/pages/Ghost.ts': "import { x } from '@/modules/ghost/nope'\nexport const g = x\n" })
    expect(result.scanErrors.length).toBeGreaterThan(0)
    expect(result.edges.some((edge) => edge.classification === 'unresolved')).toBe(true)
    expect(judge(result, baseManifest()).ok).toBe(false)
  })

  it('无法静态求值的动态导入 → scanError', () => {
    const result = run({
      ...baseFiles(),
      'src/pages/Dyn.ts': 'const name = "inner"\nexport const load = () => import(`@/modules/alpha/internal/${name}`)\n',
    })
    expect(result.scanErrors.some((e) => e.includes('无法静态求值'))).toBe(true)
    expect(judge(result, baseManifest()).ok).toBe(false)
  })
})

describe('例外清单与 baseline 的精确性', () => {
  it('命中精确例外的违规放行（exceptionsHit=1，ok=true）', () => {
    const files = {
      ...baseFiles(),
      'src/pages/Deep.tsx': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const d = alphaHelper\n",
    }
    const manifest = baseManifest()
    manifest.exceptions.push({
      importer: 'src/pages/Deep.tsx',
      specifier: '@/modules/alpha/internal/inner',
      kind: 'static',
      reason: 'fixture',
      issue: '#177',
      owner: 'test',
    })
    const verdict = judge(run(files, manifest), manifest)
    expect(verdict.exceptionsHit).toHaveLength(1)
    expect(verdict.fresh).toEqual([])
    expect(verdict.ok).toBe(true)
  })

  it('例外只对精确键生效：同一 specifier 换 kind 不放行', () => {
    const files = {
      ...baseFiles(),
      'src/pages/Deep2.tsx': "export const load = () => import('@/modules/alpha/internal/inner')\n",
    }
    const manifest = baseManifest()
    manifest.exceptions.push({
      importer: 'src/pages/Deep2.tsx',
      specifier: '@/modules/alpha/internal/inner',
      kind: 'static',
      reason: 'fixture',
      issue: '#177',
      owner: 'test',
    })
    const verdict = judge(run(files, manifest), manifest)
    expect(verdict.fresh).toHaveLength(1)
    expect(verdict.staleExceptions).toHaveLength(1)
    expect(verdict.ok).toBe(false)
  })

  it('例外过期（对应违规已消失）→ FAIL，防止例外清单腐化', () => {
    const manifest = baseManifest()
    manifest.exceptions.push({
      importer: 'src/pages/Gone.tsx',
      specifier: '@/modules/alpha/internal/inner',
      kind: 'static',
      reason: 'fixture',
      issue: '#177',
      owner: 'test',
    })
    const verdict = judge(run(baseFiles(), manifest), manifest)
    expect(verdict.staleExceptions).toHaveLength(1)
    expect(verdict.ok).toBe(false)
  })

  it('baseline 命中：放行但单独报告（不计入 fresh）', () => {
    const files = {
      ...baseFiles(),
      'src/pages/Legacy.tsx': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const l = alphaHelper\n",
    }
    const manifest = baseManifest()
    manifest.baseline.violations.push('src/pages/Legacy.tsx -> @/modules/alpha/internal/inner [static]')
    const verdict = judge(run(files, manifest), manifest)
    expect(verdict.baselineHit).toHaveLength(1)
    expect(verdict.fresh).toEqual([])
    expect(verdict.ok).toBe(true)
  })

  it('baseline 不放行未登记的新违规（不得静默 grandfather）', () => {
    const files = {
      ...baseFiles(),
      'src/pages/Legacy.tsx': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const l = alphaHelper\n",
      'src/pages/New.tsx': "import { alphaHelper } from '@/modules/alpha/internal/inner'\nexport const n = alphaHelper\n",
    }
    const manifest = baseManifest()
    manifest.baseline.violations.push('src/pages/Legacy.tsx -> @/modules/alpha/internal/inner [static]')
    const verdict = judge(run(files, manifest), manifest)
    expect(verdict.baselineHit).toHaveLength(1)
    expect(verdict.fresh).toHaveLength(1)
    expect(verdict.fresh[0].importer).toBe('src/pages/New.tsx')
    expect(verdict.ok).toBe(false)
  })
})

describe('辅助判据', () => {
  it('edgeKey 稳定（importer -> specifier [kind]）', () => {
    expect(edgeKey({ importer: 'a.ts', specifier: '@/x', kind: 'dynamic' })).toBe('a.ts -> @/x [dynamic]')
  })

  it('资源导入（css/svg/图片）识别为资源而非模块', () => {
    expect(isAssetSpecifier('./index.css')).toBe(true)
    expect(isAssetSpecifier('@/index.css')).toBe(true)
    expect(isAssetSpecifier('@/assets/logo.svg')).toBe(true)
    expect(isAssetSpecifier('@/modules/alpha')).toBe(false)
  })

  it('资源导入不产生 unresolved', () => {
    const result = run({ ...baseFiles(), 'src/pages/Style.tsx': "import './styles.css'\nexport const s = 1\n" })
    expect(result.scanErrors).toEqual([])
    expect(result.counts.byClassification.asset).toBeGreaterThan(0)
  })
})
