/**
 * AD02/AD03 接线断言（源码级）：路由 / 侧边栏 / 模块边界 / 认证域边界。
 *
 * 钉住的四件事（镜像 enterprise_apps/wiring.test.ts）：
 *  1. 新前端路由都挂在 `PermissionRoute`（`enterprise_business:read`）之下，
 *     且 App.tsx 只从模块 barrel 导入（不穿透模块内部）；
 *  2. 侧边栏入口与路由同权限族（UI 可见性 ≠ 安全，但两者不得互相矛盾）；
 *  3. 模块内不出现内部凭证域实材（`ibs_<real>` / `allowed_prefix` /
 *     `application_credential`），即「不把内部 HMAC 凭证域的权限转移到 Admin」；
 *  4. 模块 barrel 导出页面（App.tsx 的 lazy 导入目标存在）。
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', '..')
const MODULE_ROOT = join(SRC, 'modules', 'enterprise_integration')

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8')
}

/**
 * 列模块源码（**排除测试文件**）：扫描对象是交付代码，扫描文件自身
 * 必然包含被禁字面量（它就是断言这些字面量的代码）。
 */
function listSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      out.push(...listSourceFiles(full))
      continue
    }
    if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) continue
    if (entry.endsWith('.ts') || entry.endsWith('.tsx')) out.push(full)
  }
  return out
}

const APP_ROUTES = [
  { path: '/enterprise/integration-systems', component: 'IntegrationSystemsPage' },
  { path: '/enterprise/integration-systems/:id', component: 'IntegrationSystemDetailPage' },
] as const

describe('enterprise_integration 路由接线（AD02）', () => {
  const app = read('App.tsx')

  it('路由都在册，路径逐字冻结', () => {
    for (const route of APP_ROUTES) {
      expect(app).toContain(`path="${route.path}"`)
    }
  })

  it('每个路由都由 PermissionRoute 包裹，且权限为 enterprise_business:read + roles [1,2]', () => {
    for (const route of APP_ROUTES) {
      const block = app.slice(app.indexOf(`path="${route.path}"`))
      const elementStart = block.indexOf('element={(')
      const element = block.slice(elementStart, elementStart + 400)
      expect(element).toContain('PermissionRoute')
      expect(element).toContain('permission="enterprise_business:read"')
      expect(element).toContain("roles={['1', '2']}")
      expect(element).toContain(`<${route.component} />`)
      // 受保护路由必须在 ProtectedRoute 段内（Admin Cookie 会话）
      expect(app.indexOf(`path="${route.path}"`)).toBeGreaterThan(app.indexOf('<ProtectedRoute />'))
    }
  })

  it('App.tsx 只从模块 barrel 导入（不穿透 @/modules/enterprise_integration/*）', () => {
    expect(app).toContain("import('@/modules/enterprise_integration')")
    expect(app).not.toContain('@/modules/enterprise_integration/')
  })

  it('模块 barrel 导出页面（lazy 导入目标存在）', () => {
    const barrel = read('modules/enterprise_integration/public.ts')
    for (const route of APP_ROUTES) {
      expect(barrel).toContain(route.component)
    }
  })

  it('侧边栏入口与路由同权限族（roles 1/2 + enterprise_business:read）', () => {
    const sidebar = read('components/layout/sidebarSchema.ts')
    const line = sidebar
      .split('\n')
      .find((row) => row.includes("path: '/enterprise/integration-systems'"))
    expect(line).toBeDefined()
    expect(line!).toContain("permission: 'enterprise_business:read'")
    expect(line!).toContain("roles: ['1', '2']")
    // 图标必须在 iconMap 中登记（否则侧边栏渲染为占位）
    expect(line!).toContain("icon: 'KeyRound'")
  })
})

describe('enterprise_integration 认证域边界（Admin 不接管内部 HMAC 凭证域）', () => {
  const moduleFiles = listSourceFiles(MODULE_ROOT)

  it('模块内不持有任何内部凭证实材（真实凭证串形态即违规）', () => {
    const offenders: string[] = []
    for (const path of moduleFiles) {
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      // 真实凭证串（ibs_<digits>.<secret> 形态）不得出现；`ibs_` 前缀常量本身合法
      if (/ibs_[0-9]+\.[A-Za-z0-9]/.test(code)) offenders.push(`${path.split('/').pop()}: ibs_<real-credential>`)
      if (code.includes('application_credential')) offenders.push(`${path.split('/').pop()}: application_credential`)
      if (code.includes('allowed_prefix')) offenders.push(`${path.split('/').pop()}: allowed_prefix`)
    }
    expect(offenders).toEqual([])
  })

  it('模块不引入 OA/Seat 认证域（只走既有 Admin client）', () => {
    for (const path of moduleFiles) {
      const code = readFileSync(path, 'utf8')
      expect(code).not.toContain('seatAuthStore')
      expect(code).not.toContain('OaAuth')
      expect(code).not.toContain('oaBridge')
    }
  })

  it('所有 API 调用都走 services/api/client（唯一 Admin 会话客户端）', () => {
    const service = readFileSync(join(MODULE_ROOT, 'api', 'public.ts'), 'utf8')
    expect(service).toContain("import client from '@/services/api/client'")
    for (const path of moduleFiles) {
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      expect(code).not.toContain('axios.create')
      // 词边界：避免误伤 `query.refetch()`（含 `fetch(` 子串）
      expect(/(^|[^A-Za-z0-9_.])fetch\s*\(/.test(code)).toBe(false)
      expect(code).not.toContain('XMLHttpRequest')
    }
  })

  it('secretOnetime 复用 enterprise_apps 内存仓（不实现第二份持久化仓）', () => {
    const store = readFileSync(join(MODULE_ROOT, 'api', 'secretOnetime.ts'), 'utf8')
    expect(store).toContain("from '@/modules/enterprise_apps/api/secretOnetime'")
    expect(store).not.toContain('localStorage')
    expect(store).not.toContain('sessionStorage')
    expect(store).not.toContain('Map<')
    expect(store).not.toContain('Set<')
  })
})

// ---------------------------------------------------------------------------
// AD07 一致性收口：权限词二元（E-11）+ i18n 口径裁决（新模块 t(key)）
// ---------------------------------------------------------------------------

/** 权限码字面量（E-11 二元词表：模块只允许这两个码，出现任何其他码即挂）。 */
const ALLOWED_PERMISSION_CODES = ['enterprise_business:read', 'enterprise_business:write']

/** 权限动作词族（PermissionRoute / useAdminPermission / 权限码字面量的可携带动作段）。 */
const PERMISSION_ACTION_WORDS = 'read|write|view|update|delete|create|manage|assign|handle|reply|close|cancel|restore|review|issue'

describe('enterprise_integration 权限一致性（AD07 收口，E-11 不新设权限码）', () => {
  const moduleFiles = listSourceFiles(MODULE_ROOT)

  it('模块源码中出现的权限码字面量恰为 enterprise_business:read|write 二元词表', () => {
    const offenders: string[] = []
    const pattern = new RegExp(`'([a-z_]+):(${PERMISSION_ACTION_WORDS})'`, 'g')
    for (const path of moduleFiles) {
      const code = readFileSync(path, 'utf8')
      for (const match of code.matchAll(pattern)) {
        const literal = match[0].replace(/'/g, '')
        if (!ALLOWED_PERMISSION_CODES.includes(literal)) offenders.push(`${path.split('/').pop()}: ${literal}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('组件/页面只允许经 READ_PERMISSION / WRITE_PERMISSION 常量取码（零内联权限码）', () => {
    const offenders: string[] = []
    for (const path of moduleFiles) {
      const rendered = path.includes(`${join('components')}`) || path.includes(join('pages'))
      if (!rendered) continue
      const code = readFileSync(path, 'utf8')
      if (/'enterprise_business:(read|write)'/.test(code)) {
        offenders.push(path.split('/').pop()!)
      }
    }
    expect(offenders, `组件/页面出现内联权限码字面量（须引常量）：${offenders.join(', ')}`).toEqual([])
  })
})

/**
 * AD07 i18n 口径裁决落地：**新模块（enterprise_integration）UI 静态文案一律 t(key)**。
 * 扫描面 = components/pages 非 test .tsx（镜像 wiring 禁实材扫描范式）：
 *  - 豁免类①：注释（// 行注释与块注释，含 JSX 多行注释延续，状态机判定）；
 *  - 豁免类②：纯函数域错误字符串（new Error('…') —— 由单测逐字断言的域内契约，
 *    非 UI 文案；precedent = claimPureFunctions/displayNamePureFunctions 中文错误）；
 *  - 其余任何含 CJK 的源行（按钮/列头/占位/降级文案/字符串字面量）一律禁止。
 * enterprise_apps 存量内联中文 = 挂账（T03 §D.4 漂移点），不在本扫描面。
 */
describe('enterprise_integration i18n 口径（AD07 裁决：新模块 t(key)，禁硬编码中文 UI 文案）', () => {
  const UI_DIRS = [join(MODULE_ROOT, 'components'), join(MODULE_ROOT, 'pages')]

  function listUiFiles(): string[] {
    const out: string[] = []
    for (const dir of UI_DIRS) {
      for (const entry of readdirSync(dir)) {
        if (entry.endsWith('.test.tsx') || !entry.endsWith('.tsx')) continue
        out.push(join(dir, entry))
      }
    }
    return out
  }

  it('组件/页面源码零硬编码中文 UI 文案（注释与域错误字符串豁免）', () => {
    const offenders: string[] = []
    for (const path of listUiFiles()) {
      const lines = readFileSync(path, 'utf8').split('\n')
      let inBlockComment = false
      lines.forEach((line, index) => {
        const trimmed = line.trim()
        if (inBlockComment) {
          if (trimmed.includes('*/')) inBlockComment = false
          return
        }
        if (trimmed.startsWith('//')) return
        if (line.includes('/*')) {
          // 块注释开启行：整行豁免并进入块注释态（延续行由状态机豁免）
          if (!trimmed.includes('*/') || trimmed.indexOf('/*') < trimmed.indexOf('*/')) inBlockComment = true
          return
        }
        if (/[一-鿿]/.test(line)) {
          // 唯一非注释豁免：域错误字符串构造行（单测逐字断言的纯函数域契约）
          if (/new Error\(/.test(line)) return
          offenders.push(`${path.split('/').pop()}:${index + 1}`)
        }
      })
    }
    expect(offenders, `组件/页面出现硬编码中文 UI 文案（须走 t(key)）：${offenders.join(', ')}`).toEqual([])
  })

  it('UI 静态文案真源齐备：本模块 t(key) 键全部落在 zh-CN 冻结键表（数量下限 + 无重复）', () => {
    const zhSource = readFileSync(join(SRC, 'i18n', 'zh-CN.ts'), 'utf8')
    const integrationKeys = [...zhSource.matchAll(/'(ent\.integration\.[A-Za-z.]+)'/g)].map((m) => m[1])
    // AD02..AD07 累计：基础/密钥/绑定/webhook/claim/displayName/收口 键族
    expect(integrationKeys.length).toBeGreaterThanOrEqual(120)
    expect(new Set(integrationKeys).size).toBe(integrationKeys.length)
  })
})
