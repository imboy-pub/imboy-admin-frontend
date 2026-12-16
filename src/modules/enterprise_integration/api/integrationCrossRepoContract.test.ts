/**
 * 集成治理域三方一致性交叉格（AC15-X-01 姊妹文件）— 静态契约比对。
 *
 * 与 `src/modules/enterprise_business/api/crossRepoContract.test.ts` 同款三段式，
 * 但登记矩阵属 **enterprise_integration 域**（不与 enterprise_business 域混表，
 * 两门并列注册而非合并）：
 *
 *   ① 后端：BE01/BE02 DDL（be01-be02-surgery.md B.1/B.2/B.3 草案；迁移占位
 *      00000297..00000299）——`enterprise_integration_system` /
 *      `enterprise_integration_access_key` / `enterprise_integration_org_binding`
 *      表。后端迁移尚未落库，登记矩阵先按 v0.9 合同冻结；后端 SQL 真源落库后
 *      由 skipIf 门自动激活文本包含性检查（IMBOY_INTEGRATION_REPO_DIR / ../imboy）。
 *   ② Admin：本模块 `pureFunctions.ts` / `contracts.ts` 的 SAFE_KEYS —— 运行时
 *      import 真源提取。
 *   ③ App：**零消费（显式登记为空）** —— 接入密钥 / 系统主数据不进移动端包体
 *      （ib_int_/ibs_ HMAC 凭证域与 App 治理面无交集；T02 §E 结论）。三侧降级
 *      为两侧 + 本注记；若未来 App 需要消费，必须先扩本矩阵再接线。
 *
 * 修任何一侧真源时必须同步本表并跑绿（漂移即挂）。
 */
import { describe, expect, it } from 'bun:test'

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  ACCESS_KEY_SAFE_KEYS,
  BINDING_SAFE_KEYS,
  isSensitiveKey,
  SYSTEM_SAFE_KEYS,
} from './contracts'
import { WEBHOOK_CONFIG_SAFE_KEYS } from './webhookContracts'

// ---------------------------------------------------------------------------
// 登记矩阵（后端 DDL 草案冻结快照：be01-be02-surgery.md B.1 :169-182 / B.2 :216-235）
// ---------------------------------------------------------------------------

/** enterprise_integration_system 出站列（GI-01/GI-03 投影来源；平台级实体无 org 列）。 */
const BACKEND_SYSTEM_COLUMNS = [
  'id',
  'name',
  'display_name',
  'status',
  'configuration_version',
  'created_by_adm_user_id',
  'created_at',
  'updated_at',
] as const

/** enterprise_integration_access_key 元数据出站列（GI-05；无 secret_sha256/signing_secret_enc）。 */
const BACKEND_ACCESS_KEY_META_COLUMNS = [
  'id',
  'integration_system_id',
  'credential_prefix',
  'status',
  'expires_at',
  'last_used_at',
  'revoked_at',
  'created_by_adm_user_id',
  'created_at',
] as const

/**
 * enterprise_integration_org_binding 出站列（AD03，BE02 建表；
 * be01-be02-surgery.md B.3 :266-299 草案；无敏感列——enabled/confirmed 族纯授权元数据）。
 */
const BACKEND_BINDING_COLUMNS = [
  'integration_system_id',
  'external_organization_id',
  'organization_id',
  'enabled',
  'confirmed_owner_user_id',
  'confirmed_at',
  'authorization_expires_at',
  'configuration_version',
] as const

/**
 * Admin 白名单 ⊆ 后端列：允许投影列是后端出站列的子集（derived 计数键
 * key_count/binding_count/version/system_id/org_display_name/binding_state 属
 * 聚合/派生投影（binding_state 为 GUARD 派生态），单独登记，不要求出现在 DDL）。
 */
const ADMIN_DERIVED_KEYS = [
  'key_count',
  'binding_count',
  'version',
  'system_id',
  'org_display_name',
  'binding_state',
  'requested_at',
] as const

// ---------------------------------------------------------------------------
// 第三矩阵（AD07 收口）：webhook 族（BE11 v0.9，system 腿新表
// enterprise_webhook_config——be11-contract-draft.md §A/A.2 + ADR-08；
// A0 冻结批注：BE11 自带单迁移，迁移落库后文本绑定自动激活）。
// ---------------------------------------------------------------------------

/**
 * enterprise_webhook_config 出站列（INT03 对照修正为冻结实现真源：
 * list_by_system_tx/find_by_id_tx SELECT 列逐字——扁平行含软删列与
 * JOIN 系统投影列；`source_kind` 为草案键未实现（已从矩阵移除）；
 * `signing_secret_enc` 是后端 AEAD 密文列——**登记在出站列用于反向钉死
 * 「Admin 白名单绝不含它」**（ACC-8.6.4 签名密钥独立生成，治理面零接触）。
 */
const BACKEND_WEBHOOK_CONFIG_COLUMNS = [
  'id',
  'integration_system_id',
  'organization_id',
  'url',
  'events',
  'status',
  'endpoint_generation',
  'last_rotated_at',
  'deleted_at',
  'signing_secret_enc',
  'created_at',
  'updated_at',
  'configuration_version',
] as const

/** 系统展示字段由 webhook 仓储 JOIN 投影，不是 webhook_config 的存储列。 */
const ADMIN_WEBHOOK_DERIVED_KEYS = ['system_display_name', 'system_name', 'system_status'] as const

// ---------------------------------------------------------------------------
// 后端真源定位（BE01 迁移落库前 skip；落库后自动激活）
// ---------------------------------------------------------------------------

const BACKEND_REPO_DIR = resolve(process.env.IMBOY_INTEGRATION_REPO_DIR || '../imboy')

/** 按当前或旧版目录定位建表迁移，避免列名出现在下迁移或仅出现在后续 ALTER 中。 */
function findBackendMigrationFile(tableName: string): string | null {
  const createTable = new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:public\\.)?${tableName}\\s*\\(`, 'i')
  const modern = join(BACKEND_REPO_DIR, 'priv', 'migrations')
  const legacy = join(BACKEND_REPO_DIR, 'apps', 'db_migrate', 'upgrade')
  for (const dir of [modern, legacy]) {
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).sort()) {
      if (!(dir === modern ? name.endsWith('.up.sql') : name.endsWith('.sql'))) continue
      const path = join(dir, name)
      if (createTable.test(readFileSync(path, 'utf8'))) return path
    }
  }
  return null
}

const systemMigrationFile = findBackendMigrationFile('enterprise_integration_system')
const accessKeyMigrationFile = findBackendMigrationFile('enterprise_integration_access_key') ?? systemMigrationFile
const bindingMigrationFile = findBackendMigrationFile('enterprise_integration_org_binding')
const bindingLifecycleFile = join(BACKEND_REPO_DIR, 'priv', 'migrations', '00000302_integration_binding_lifecycle.up.sql')
const webhookMigrationFile = findBackendMigrationFile('enterprise_webhook_config')
const backendMigrationRequired = process.env.IMBOY_CROSS_REPO_REQUIRED === '1'
const skipBackendSql = systemMigrationFile === null && !backendMigrationRequired
const skipBindingSql = bindingMigrationFile === null && !backendMigrationRequired
const skipWebhookSql = webhookMigrationFile === null && !backendMigrationRequired

if (skipBackendSql) {
  console.warn(
    '[ENT-INT-X] ENV_MISSING: skipping backend DDL text checks; BE01 migration for ' +
      `enterprise_integration_system not found under ${BACKEND_REPO_DIR}. ` +
      'Set IMBOY_INTEGRATION_REPO_DIR to the backend checkout; ' +
      'set IMBOY_CROSS_REPO_REQUIRED=1 to require all tests.',
  )
}

// ---------------------------------------------------------------------------
// 断言
// ---------------------------------------------------------------------------

describe('ENT-INT-X 集成治理域字段一致性（两侧静态契约比对 + App 零消费注记）', () => {
  it('App 零消费：登记矩阵为空（接入密钥/系统主数据不进移动端包体）', () => {
    // 显式登记：App 侧消费键集合恒为空。若未来移动端需要消费本域字段，
    // 必须先在此扩登记矩阵 + 走 INT01 一致性门，而不是静默接线。
    const APP_WIRE_KEYS: readonly string[] = []
    expect(APP_WIRE_KEYS).toEqual([])
  })

  it('Admin SYSTEM_SAFE_KEYS ⊆ 后端 system 出站列 ∪ 派生键（悬空键 = 后端漂移）', () => {
    const backendColumns = new Set<string>([...BACKEND_SYSTEM_COLUMNS, ...ADMIN_DERIVED_KEYS])
    const dangling = SYSTEM_SAFE_KEYS.filter((key) => !backendColumns.has(key))
    expect(
      dangling,
      `Admin SYSTEM_SAFE_KEYS 出现后端 DDL 不存在的键（后端删列/改名漂移）：${dangling.join(', ')}`,
    ).toEqual([])
  })

  it('Admin ACCESS_KEY_SAFE_KEYS ⊆ 后端 access_key 元数据列 ∪ 派生键；且不含敏感列', () => {
    const backendColumns = new Set<string>([...BACKEND_ACCESS_KEY_META_COLUMNS, ...ADMIN_DERIVED_KEYS])
    const dangling = ACCESS_KEY_SAFE_KEYS.filter((key) => !backendColumns.has(key))
    expect(dangling, `ACCESS_KEY_SAFE_KEYS 悬空键：${dangling.join(', ')}`).toEqual([])
    // 后端的敏感列（secret_sha256 / signing_secret_enc）绝不出现在 Admin 白名单
    for (const sensitive of ['secret_sha256', 'signing_secret_enc']) {
      expect(ACCESS_KEY_SAFE_KEYS).not.toContain(sensitive as (typeof ACCESS_KEY_SAFE_KEYS)[number])
    }
  })

  it('Admin BINDING_SAFE_KEYS ⊆ 后端 binding 出站列 ∪ 派生键（AD03；expected_version 只进请求体）', () => {
    const backendColumns = new Set<string>([...BACKEND_BINDING_COLUMNS, ...ADMIN_DERIVED_KEYS])
    const dangling = BINDING_SAFE_KEYS.filter((key) => !backendColumns.has(key))
    expect(dangling, `BINDING_SAFE_KEYS 悬空键：${dangling.join(', ')}`).toEqual([])
    expect(BINDING_SAFE_KEYS).not.toContain('expected_version')
  })

  it('Admin 白名单零敏感键（SENSITIVE_KEY_PATTERN 熔断口径）', () => {
    for (const key of [...SYSTEM_SAFE_KEYS, ...ACCESS_KEY_SAFE_KEYS, ...BINDING_SAFE_KEYS]) {
      expect(isSensitiveKey(key), `${key} 不得命中敏感键熔断`).toBe(false)
    }
    // 禁表核心键可被正则兜住（credential_hash 走精确禁表，不在正则词根内）
    for (const key of ['secret', 'secret_digest', 'sha256_digest', 'signing_key', 'private_key']) {
      expect(isSensitiveKey(key), `禁表键 ${key} 必须可被正则命中`).toBe(true)
    }
  })

  it('Admin WEBHOOK_CONFIG_SAFE_KEYS ⊆ 后端 webhook_config 出站列 ∪ 派生键（AD07 第三矩阵）', () => {
    const backendColumns = new Set<string>([...BACKEND_WEBHOOK_CONFIG_COLUMNS, ...ADMIN_WEBHOOK_DERIVED_KEYS])
    const dangling = WEBHOOK_CONFIG_SAFE_KEYS.filter((key) => !backendColumns.has(key))
    expect(dangling, `WEBHOOK_CONFIG_SAFE_KEYS 悬空键：${dangling.join(', ')}`).toEqual([])
  })

  it('webhook 签名密钥列绝不出现在 Admin 白名单（ACC-8.6.4：签名密钥独立生成，治理面零接触）', () => {
    expect(WEBHOOK_CONFIG_SAFE_KEYS).not.toContain('signing_secret_enc')
    for (const key of ['secret', 'whsec', 'signing_secret']) {
      expect((WEBHOOK_CONFIG_SAFE_KEYS as readonly string[]).includes(key)).toBe(false)
    }
  })

  describe.skipIf(skipBackendSql)('后端真源文本绑定（BE01 迁移落库后自动激活）', () => {
    it('BE01 迁移文件存在（严格模式缺源失败 / required source must exist）', () => {
      expect(systemMigrationFile, `Required BE01 migration missing under ${BACKEND_REPO_DIR}`).not.toBeNull()
    })

    it('登记的 system 列全部出现在 BE01 迁移 SQL 文本中', () => {
      const sqlText = readFileSync(systemMigrationFile!, 'utf8')
      const missing = BACKEND_SYSTEM_COLUMNS.filter(
        (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
      )
      expect(
        missing,
        `登记列在 BE01 迁移真源中不存在（后端已删列/改名，须同步登记矩阵）：${missing.join(', ')}`,
      ).toEqual([])
    })

    it('登记的 access_key 元数据列全部出现在 BE01 迁移 SQL 文本中', () => {
      const sqlText = readFileSync(accessKeyMigrationFile!, 'utf8')
      const missing = BACKEND_ACCESS_KEY_META_COLUMNS.filter(
        (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
      )
      expect(missing, `access_key 元数据列漂移：${missing.join(', ')}`).toEqual([])
    })

    describe.skipIf(skipBindingSql)('绑定表真源文本绑定（BE02 迁移落库后自动激活）', () => {
      it('登记的 binding 列全部出现在 BE02 迁移 SQL 文本中', () => {
        const lifecycle = existsSync(bindingLifecycleFile) ? readFileSync(bindingLifecycleFile, 'utf8') : ''
        const sqlText = readFileSync(bindingMigrationFile!, 'utf8') + '\n' + lifecycle
        const bindingRepo = readFileSync(join(BACKEND_REPO_DIR, 'src', 'repo', 'enterprise_integration_org_binding_repo.erl'), 'utf8')
        expect(bindingRepo).toMatch(/b\.created_at\s+AS\s+requested_at/)
        const missing = BACKEND_BINDING_COLUMNS.filter(
          (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
        )
        expect(missing, `binding 列漂移：${missing.join(', ')}`).toEqual([])
      })
    })

    describe.skipIf(skipWebhookSql)('webhook 表真源文本绑定（BE11 迁移落库后自动激活；AD07 第三矩阵）', () => {
      it('登记的 webhook_config 出站列全部出现在 BE11 迁移 SQL 文本中', () => {
        const sqlText = readFileSync(webhookMigrationFile!, 'utf8')
        const missing = BACKEND_WEBHOOK_CONFIG_COLUMNS.filter(
          (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
        )
        expect(missing, `webhook_config 列漂移：${missing.join(', ')}`).toEqual([])
        const webhookRepo = readFileSync(join(BACKEND_REPO_DIR, 'src', 'repo', 'enterprise_webhook_config_repo.erl'), 'utf8')
        for (const key of ADMIN_WEBHOOK_DERIVED_KEYS) {
          expect(webhookRepo).toMatch(new RegExp(`\\bAS\\s+${key}\\b`))
        }
      })
    })
  })
})
