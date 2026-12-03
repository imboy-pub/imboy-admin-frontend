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
  'requested_at',
  'created_by_adm_user_id',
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
] as const

// ---------------------------------------------------------------------------
// 后端真源定位（BE01 迁移落库前 skip；落库后自动激活）
// ---------------------------------------------------------------------------

const BACKEND_REPO_DIR = resolve(process.env.IMBOY_INTEGRATION_REPO_DIR || '../imboy')

/** 在后端仓内定位迁移文件（迁移目录约定：apps/db_migrate/upgrade，按表名匹配）。 */
function findBackendMigrationFile(tableName: string): string | null {
  const candidates = [join(BACKEND_REPO_DIR, 'apps', 'db_migrate', 'upgrade')]
  for (const dir of candidates) {
    if (!existsSync(dir)) continue
    try {
      const hit = readdirSync(dir)
        .filter((name) => name.includes(tableName))
        .sort()
      if (hit.length > 0) return join(dir, hit[hit.length - 1]!)
    } catch {
      return null
    }
  }
  return null
}

const systemMigrationFile = findBackendMigrationFile('enterprise_integration_system')
const bindingMigrationFile = findBackendMigrationFile('enterprise_integration_org_binding')
const backendMigrationRequired = process.env.IMBOY_CROSS_REPO_REQUIRED === '1'
const skipBackendSql = systemMigrationFile === null && !backendMigrationRequired
const skipBindingSql = bindingMigrationFile === null && !backendMigrationRequired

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
      const sqlText = readFileSync(systemMigrationFile!, 'utf8')
      const missing = BACKEND_ACCESS_KEY_META_COLUMNS.filter(
        (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
      )
      expect(missing, `access_key 元数据列漂移：${missing.join(', ')}`).toEqual([])
    })

    describe.skipIf(skipBindingSql)('绑定表真源文本绑定（BE02 迁移落库后自动激活）', () => {
      it('登记的 binding 列全部出现在 BE02 迁移 SQL 文本中', () => {
        const sqlText = readFileSync(bindingMigrationFile!, 'utf8')
        const missing = BACKEND_BINDING_COLUMNS.filter(
          (key) => !new RegExp(`(^|[^a-z_])${key}([^a-z_]|$)`).test(sqlText),
        )
        expect(missing, `binding 列漂移：${missing.join(', ')}`).toEqual([])
      })
    })
  })
})
