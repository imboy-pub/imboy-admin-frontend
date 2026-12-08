/**
 * 模块边界审计器（Module Boundary Auditor）— #177
 *
 * 用 **TypeScript Compiler API** 解析全仓 TS/TSX 的三类可达关系：
 *   1. 静态导入      import x from '@/modules/a/b'
 *   2. 重导出        export * from '@/modules/a/b' / export { x } from ...
 *   3. 动态导入      import('@/modules/a/b')、import(`@/modules/a/b`)、import('x').T
 * 外加 require('...')（本仓无，仍覆盖以防回流）。
 *
 * ⚠️ 关键环境事实（实测，勿改回 `typescript`）：
 *    本仓根 `typescript` = 7.0.2，是原生（Go）编译器，**不再随包提供完整 JS API**
 *    （node_modules/typescript/lib 只有 getExePath/tsc 壳）。因此必须经
 *    `typescript6` 别名（typescript@6.0.3，见 scripts/ts6-sidecar.sh）调用
 *    createSourceFile / resolveModuleName。
 *
 * 设计要点：
 *  - 不做类型检查，只做语法 + 模块解析：`ts.createSourceFile` 建 AST，
 *    `ts.resolveModuleName` 复用 tsc 的 paths/baseUrl/moduleResolution 语义，
 *    因此 `@/` 别名与相对路径 `../../` 走的是同一套解析，不存在"只查别名"的盲区。
 *  - 只审计落在 `src/` 内部的边；node_modules 外部依赖不属本门禁范畴。
 *  - 判定为"无法完整扫描"的情形（模块声明缺失、入口文件缺失、内部 specifier 解析
 *    失败、无法静态求值的动态导入）一律记入 scanErrors，由调用方判失败，
 *    **绝不允许把不完整扫描当成 PASS**。
 */
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'

const IMPORT_KINDS = ['static', 'reexport', 'dynamic', 'import-type', 'require'] as const
type ImportKind = (typeof IMPORT_KINDS)[number]

/** 单条导入边的归类结果。 */
type Classification =
  | 'external' // 解析到 node_modules 或裸包名：不在门禁范围
  | 'asset' // 非代码资源（css/svg/图片/json）：由 bundler 处理，无模块语义
  | 'same-module' // 同模块内部实现引用：合法
  | 'public-api' // 跨模块但落在对方声明的公共入口：合法
  | 'shared' // 目标是模块外的共享层（components/services/lib/...）：合法但登记
  | 'violation' // 跨模块深导入：违规
  | 'unresolved' // 内部 specifier 解析失败：扫描不完整
  | 'exempt' // 作用域外文件（测试等）：只登记不判定

interface ManifestModule {
  /** 该模块的职责一句话（给人看，review 用）。 */
  purpose: string
  /** 公共入口文件，相对模块根；目录内的 `index.ts`/`public.ts` 等。 */
  publicEntrypoints: string[]
  /** 允许外部使用的规范 specifier（用于报告与修复提示）。 */
  publicSpecifiers: string[]
}

interface BoundaryException {
  /** 违规方的仓内相对路径（posix）。 */
  importer: string
  /** 原始 specifier。 */
  specifier: string
  kind: ImportKind
  /** 为什么这条跨模块深导入是刻意保留的。 */
  reason: string
  /** 关联单号。 */
  issue: string
  /** 该例外的复核 owner。 */
  owner: string
}

export interface Manifest {
  schemaVersion: number
  moduleRoot: string
  scope: {
    include: string[]
    exemptFilePatterns: string[]
  }
  sharedSurfaces: string[]
  allowUnresolved: { specifier: string; importer?: string; reason: string }[]
  allowUnanalyzable: { importer: string; reason: string }[]
  modules: Record<string, ManifestModule>
  exceptions: BoundaryException[]
  baseline: { note: string; violations: string[] }
}

export interface Edge {
  importer: string
  importerModule: string | null
  specifier: string
  kind: ImportKind
  line: number
  resolved: string | null
  targetModule: string | null
  classification: Classification
  /** 违规/未解析时给出的可读原因。 */
  detail?: string
}

interface ModuleSurface {
  name: string
  declared: boolean
  present: boolean
  entrypoints: { file: string; exists: boolean }[]
  /** 该模块内被外部（模块外或其他模块）引用的文件，用于识别"事实公共面"。 */
  observedExternalTargets: string[]
}

export interface AuditResult {
  root: string
  scannedFiles: number
  exemptFiles: number
  edges: Edge[]
  modules: ModuleSurface[]
  scanErrors: string[]
  counts: {
    files: number
    edgesTotal: number
    byKind: Record<ImportKind, number>
    byClassification: Record<Classification, number>
  }
}

/** manifest 中给出的 baseline/exceptions 键。 */
export function edgeKey(edge: Pick<Edge, 'importer' | 'specifier' | 'kind'>): string {
  return `${edge.importer} -> ${edge.specifier} [${edge.kind}]`
}

/** `**` / `*` / `?` 的极简 glob → RegExp（只用于仓内相对路径匹配）。 */
function globToRegExp(glob: string): RegExp {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*' && glob[i + 1] === '*') {
      out += '.*'
      i += 1
      if (glob[i + 1] === '/') i += 1
    } else if (ch === '*') {
      out += '[^/]*'
    } else if (ch === '?') {
      out += '[^/]'
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  return new RegExp(`^${out}$`)
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}

function listSourceFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        if (entry.name.endsWith('.d.ts')) continue
        out.push(full)
      }
    }
  }
  walk(root)
  return out.sort()
}

/** 从 tsconfig 读取编译选项；缺失即视为扫描失败（不能假设默认别名）。 */
function readCompilerOptions(root: string, tsconfigPath: string): ts.CompilerOptions {
  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile)
  if (configFile.error) {
    const msg = ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n')
    throw new Error(`无法读取 ${toPosix(path.relative(root, tsconfigPath))}: ${msg}`)
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(tsconfigPath))
  // TS18003（No inputs were found）与审计无关：本器自行遍历文件，不依赖 tsconfig 的 include。
  const errors = parsed.errors.filter((d) => d.code !== 18003)
  if (errors.length > 0) {
    const msg = errors
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
      .join('; ')
    throw new Error(`tsconfig 解析失败: ${msg}`)
  }
  return { ...parsed.options, noEmit: true }
}

function owningModule(relPath: string, moduleRoot: string): { name: string; rest: string } | null {
  const prefix = `${moduleRoot}/`
  if (!relPath.startsWith(prefix)) return null
  const rest = relPath.slice(prefix.length)
  const slash = rest.indexOf('/')
  if (slash === -1) return null // src/modules/*.test.ts 之类，不是模块
  return { name: rest.slice(0, slash), rest: rest.slice(slash + 1) }
}

function collectSpecifiers(sourceFile: ts.SourceFile): { specifier: string; kind: ImportKind; line: number }[] {
  const found: { specifier: string; kind: ImportKind; line: number }[] = []
  const pos = (node: ts.Node) =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      found.push({ specifier: node.moduleSpecifier.text, kind: 'static', line: pos(node) })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      found.push({ specifier: node.moduleSpecifier.text, kind: 'reexport', line: pos(node) })
    } else if (ts.isImportTypeNode(node)) {
      const arg = node.argument
      if (ts.isLiteralTypeNode(arg) && ts.isStringLiteralLike(arg.literal)) {
        found.push({ specifier: arg.literal.text, kind: 'import-type', line: pos(node) })
      } else {
        found.push({ specifier: '<non-literal>', kind: 'import-type', line: pos(node) })
      }
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'
      if (isDynamicImport || isRequire) {
        const first = node.arguments[0]
        const kind: ImportKind = isRequire ? 'require' : 'dynamic'
        if (first && ts.isStringLiteralLike(first)) {
          found.push({ specifier: first.text, kind, line: pos(node) })
        } else if (first && ts.isNoSubstitutionTemplateLiteral(first)) {
          found.push({ specifier: first.text, kind, line: pos(node) })
        } else {
          found.push({ specifier: '<non-literal>', kind, line: pos(node) })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

function isInternalSpecifier(specifier: string): boolean {
  return specifier.startsWith('@/') || specifier.startsWith('./') || specifier.startsWith('../')
}

/** vite 侧的资源导入（css/svg/图片/json/`?raw` 查询串）不是模块边界语义。 */
export function isAssetSpecifier(specifier: string): boolean {
  return /\.(css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|json|txt|md)(\?.*)?$/i.test(specifier)
}

export function loadManifest(manifestPath: string): Manifest {
  const raw = fs.readFileSync(manifestPath, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`manifest 不是合法 JSON: ${(error as Error).message}`)
  }
  const manifest = parsed as Manifest
  if (manifest.schemaVersion !== 1) {
    throw new Error(`manifest schemaVersion 不支持: ${String(manifest.schemaVersion)}`)
  }
  if (!manifest.moduleRoot || !manifest.modules || !manifest.scope) {
    throw new Error('manifest 缺少 moduleRoot / modules / scope')
  }
  return manifest
}

export interface AuditOptions {
  /** 仓库根（绝对路径）。 */
  root: string
  manifest: Manifest
  /** tsconfig 路径（相对 root），默认 tsconfig.app.json。 */
  tsconfig?: string
  /** 覆盖扫描目录（相对 root），默认按 manifest.scope.include 的首段推断为 src。 */
  scanDir?: string
}

export function audit(options: AuditOptions): AuditResult {
  const root = path.resolve(options.root)
  const manifest = options.manifest
  const moduleRoot = manifest.moduleRoot.replace(/\/$/, '')
  const compilerOptions = readCompilerOptions(root, path.resolve(root, options.tsconfig ?? 'tsconfig.app.json'))
  const scanDir = options.scanDir ?? manifest.scope.include[0].split('/')[0]

  const exemptPatterns = manifest.scope.exemptFilePatterns.map(globToRegExp)
  const isExempt = (rel: string) => exemptPatterns.some((re) => re.test(rel))

  const files = listSourceFiles(path.resolve(root, scanDir))
  const scanErrors: string[] = []

  // 1) 模块面：声明 ⇄ 实际落地 双向核对
  const presentModules = new Set<string>()
  const moduleRootAbs = path.resolve(root, moduleRoot)
  if (fs.existsSync(moduleRootAbs)) {
    for (const entry of fs.readdirSync(moduleRootAbs, { withFileTypes: true })) {
      if (entry.isDirectory()) presentModules.add(entry.name)
    }
  } else {
    scanErrors.push(`模块根不存在: ${moduleRoot}`)
  }

  const declared = manifest.modules
  const moduleNames = Array.from(new Set([...Object.keys(declared), ...presentModules])).sort()

  const surfaces: ModuleSurface[] = moduleNames.map((name) => {
    const spec = declared[name]
    const present = presentModules.has(name)
    if (!spec) {
      scanErrors.push(`模块 src/modules/${name} 未在 manifest 声明公共面（新增模块必须登记入口与例外）`)
      return { name, declared: false, present, entrypoints: [], observedExternalTargets: [] }
    }
    if (!present) {
      scanErrors.push(`manifest 声明了模块 ${name}，但 src/modules/${name} 不存在（manifest 陈旧）`)
    }
    const entrypoints = spec.publicEntrypoints.map((rel) => {
      const abs = path.resolve(moduleRootAbs, name, rel)
      const exists = fs.existsSync(abs)
      if (present && !exists) {
        scanErrors.push(`模块 ${name} 声明了公共入口 ${rel}，但文件不存在`)
      }
      return { file: `${moduleRoot}/${name}/${rel}`, exists }
    })
    return { name, declared: true, present, entrypoints, observedExternalTargets: [] }
  })

  // 公共入口绝对路径集合（按模块分组）
  const publicEntryByModule = new Map<string, Set<string>>()
  for (const surface of surfaces) {
    const set = new Set<string>()
    for (const ep of surface.entrypoints) set.add(path.resolve(root, ep.file))
    publicEntryByModule.set(surface.name, set)
  }

  // 2) 逐文件解析导入边
  const edges: Edge[] = []
  let exemptFiles = 0
  const observed = new Map<string, Set<string>>()

  for (const file of files) {
    const rel = toPosix(path.relative(root, file))
    const exempt = isExempt(rel)
    if (exempt) exemptFiles += 1

    const source = fs.readFileSync(file, 'utf8')
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const owner = owningModule(rel, moduleRoot)

    for (const found of collectSpecifiers(sourceFile)) {
      if (found.specifier === '<non-literal>') {
        const allowed = manifest.allowUnanalyzable.some((entry) => entry.importer === rel)
        if (!allowed) {
          scanErrors.push(
            `${rel}:${found.line} 存在无法静态求值的 ${found.kind} 目标（非字符串字面量），边界无法判定；` +
              `请在 manifest.allowUnanalyzable 显式登记或改为字面量`,
          )
        }
        continue
      }

      const resolvedModule = ts.resolveModuleName(found.specifier, file, compilerOptions, ts.sys).resolvedModule
      const resolvedAbs = resolvedModule?.resolvedFileName ?? null
      const resolvedRel = resolvedAbs ? toPosix(path.relative(root, resolvedAbs)) : null
      const insideRepo = resolvedRel !== null && !resolvedRel.startsWith('..') && !resolvedRel.includes('node_modules')

      let classification: Classification
      let targetModule: string | null = null
      let detail: string | undefined

      if (isAssetSpecifier(found.specifier)) {
        classification = 'asset'
      } else if (!isInternalSpecifier(found.specifier) && !(insideRepo && resolvedRel?.startsWith(`${scanDir}/`))) {
        // 裸包名、node_modules 内文件：不在门禁范围
        classification = 'external'
      } else if (!insideRepo) {
        classification = 'unresolved'
        detail = '内部 specifier 解析不到仓内文件'
      } else {
        const targetOwner = owningModule(resolvedRel as string, moduleRoot)
        targetModule = targetOwner?.name ?? null

        if (exempt) {
          classification = 'exempt'
        } else if (!targetOwner) {
          // 目标是模块外的共享层
          const sharedHit = manifest.sharedSurfaces.some(
            (s) => resolvedRel === s || (resolvedRel as string).startsWith(`${s}/`),
          )
          classification = 'shared'
          if (!sharedHit) {
            scanErrors.push(
              `${rel}:${found.line} 引用了未登记的共享层 ${resolvedRel}（manifest.sharedSurfaces 未覆盖）`,
            )
          }
        } else if (owner && owner.name === targetOwner.name) {
          classification = 'same-module'
        } else {
          const allowedTargets = publicEntryByModule.get(targetOwner.name) ?? new Set<string>()
          classification = allowedTargets.has(path.resolve(root, resolvedRel as string)) ? 'public-api' : 'violation'
          if (classification === 'violation') {
            const spec = declared[targetOwner.name]
            detail = spec
              ? `跨模块深导入；应改为 ${spec.publicSpecifiers.join(' 或 ')}`
              : `跨模块深导入；模块 ${targetOwner.name} 未声明公共面`
          }
          if (targetOwner.name) {
            const key = targetOwner.name
            if (!observed.has(key)) observed.set(key, new Set())
            observed.get(key)!.add(resolvedRel as string)
          }
        }

        if (exempt && classification === 'exempt') {
          // 记录存量但不判定
        }
      }

      if (classification === 'unresolved') {
        const allowed = manifest.allowUnresolved.some(
          (entry) => entry.specifier === found.specifier && (!entry.importer || entry.importer === rel),
        )
        if (allowed) {
          classification = 'external'
          detail = '已在 manifest.allowUnresolved 登记'
        } else {
          // 内部 specifier 解析不到 = 扫描不完整，必须让门禁红（不能当 external 静默跳过）
          scanErrors.push(
            `${rel}:${found.line} ${found.kind} '${found.specifier}' 解析不到仓内文件；` +
              `若是刻意保留的运行时字符串引用，请在 manifest.allowUnresolved 登记理由`,
          )
        }
      }

      edges.push({
        importer: rel,
        importerModule: owner?.name ?? null,
        specifier: found.specifier,
        kind: found.kind,
        line: found.line,
        resolved: resolvedRel,
        targetModule,
        classification,
        detail,
      })
    }
  }

  // 3) 汇总
  const byKind = Object.fromEntries(IMPORT_KINDS.map((k) => [k, 0])) as Record<ImportKind, number>
  const byClassification: Record<Classification, number> = {
    external: 0,
    asset: 0,
    'same-module': 0,
    'public-api': 0,
    shared: 0,
    violation: 0,
    unresolved: 0,
    exempt: 0,
  }
  for (const edge of edges) {
    byKind[edge.kind] += 1
    byClassification[edge.classification] += 1
  }

  for (const surface of surfaces) {
    surface.observedExternalTargets = Array.from(observed.get(surface.name) ?? []).sort()
  }

  return {
    root,
    scannedFiles: files.length,
    exemptFiles,
    edges,
    modules: surfaces,
    scanErrors,
    counts: {
      files: files.length,
      edgesTotal: edges.length,
      byKind,
      byClassification,
    },
  }
}
