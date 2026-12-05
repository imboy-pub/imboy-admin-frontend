/**
 * System 发送者展示名受控配置（GI-15）— 草案合同。
 *
 * 合同版本：**INT01 FROZEN（GI-15 转正式冻结号，int01-frozen.md b2/F-11）**。
 * 原始出处：be07-be08-contract-draft.md §D + A0 冻结批注改号（GI-14→GI-15）。
 * INT03 对照：backend `system_display_name_action` 已实现且逐字匹配本合同——
 * POST `{display_name, expected_version}` → `{ok, configuration_version}`，
 * 400 缺字段 / 409 version_conflict。接线状态：AD08 真实栈联验后已翻 true
 * （292040e）。
 *
 * 产品语义（ADR-05 / PRD §3.6 / BE08 §D）：
 *  - display_name **创建即登记**（GI-02 必填 1..256，DDL NOT NULL），
 *    无「未配置」态（BE08 §E #11：不存在 `display_name 未配置` 错误码）；
 *  - 修改仅此一处 adm 端点（`POST /systems/{system_id}/display-name`，
 *    动词尾段范式镜像 GI-04 `/status`）；CAS 必填（`expected_version`，
 *    缺/错 → 409 `version_conflict`，镜像 GI-04 纪律）；
 *  - **仅 adm 可改**：display_name 无任何 internal HMAC 写路径；
 *  - **禁字段五别名（R1-b-A）**：发送面（INT-09/10/50）请求体五别名一律拒绝；
 *    本治理面的唯一合法请求体 = `{ display_name, expected_version }`——
 *    UI 结构上不可能发出 display_name 之外的任何发送者身字段
 *    （`assertNoSenderIdentityFields` 熔断兜底，含 `system_display_name`）；
 *  - 审计：`integration_system_display_name_changed`，diff 仅 `display_name`
 *    （DISPLAY_NAME_AUDIT_DIFF_FIELDS，AUDIT_DIFF_FIELDS 族模式）。
 *
 * 后端状态：BE08 已实现并注册 GI-15，AD08 联验后
 * `SYSTEM_DISPLAY_BACKEND_WIRED = true`。该常量保留为**回滚开关**：置回
 * false 时一切 404/501 归类为 `aggregationUnavailable`，面板诚实失败，
 * 不伪造任何数据。
 */
import type { EntityId } from '@/types/common'
import { ENTERPRISE_INTEGRATION_BASE } from './contracts'

/** BE08 接线开关（接线下不真实发请求；先例=INTEGRATION/WEBHOOK/OWNER_CLAIM_BACKEND_WIRED）。 */
export const SYSTEM_DISPLAY_BACKEND_WIRED = true

/** GI-15 审计动作码（BE08 §D 字面量；INT01 终核）。 */
export const DISPLAY_NAME_AUDIT_ACTION = 'integration_system_display_name_changed'

/** 审计 diff 允许字段（BE08 §D：diff 仅 display_name）。 */
export const DISPLAY_NAME_AUDIT_DIFF_FIELDS = ['display_name'] as const

/**
 * GI-15 请求体禁止键（R1-b-A 五别名 + 发送者身份族；出现即前端 fail-loud）。
 * `display_name` 与 `expected_version` 是仅有的两个合法键——
 * `display_name` **不在**本禁表（它是 GI-15 唯一合法的身字段）。
 */
export const DISPLAY_NAME_REQUEST_FORBIDDEN_KEYS = [
  'system_display_name',
  'sender_display_name',
  'sender_name',
  'system_name',
  'sender_user_id',
  'sender_mode',
  'status',
  'as_user_id',
  'actor_user_id',
] as const

/** GI-15 响应体白名单（BE08 §D：`{ ok: true, configuration_version }`）。 */
export const DISPLAY_NAME_RESPONSE_SAFE_KEYS = ['ok', 'configuration_version'] as const

/** GI-15 响应体禁止回显键（R1-b-A 同族：响应面不回显任何展示名/身字段）。 */
export const DISPLAY_NAME_RESPONSE_FORBIDDEN_KEYS = [
  'display_name',
  'system_display_name',
  'sender_display_name',
  'sender_name',
  'system_name',
] as const

/**
 * 草案端点表（单测逐字断言字符串，防路径漂移）。
 * GI-15 号来自 be08-be11-runtime-freeze.md A0 冻结批注（唯一空闲号段）；
 * INT01 冻结如改号，以冻结文本为准（delta → INT03 调和）。
 */
export const DISPLAY_NAME_ENDPOINTS = {
  /** GI-15 修改系统显示名（CAS 必填；镜像 GI-04 `/status` 动词尾段范式） */
  updateDisplayName: (systemId: EntityId) => {
    const id = typeof systemId === 'string' ? systemId.trim() : ''
    if (id.length === 0) throw new Error('缺少必填 ID：system_id')
    return `${ENTERPRISE_INTEGRATION_BASE}/systems/${encodeURIComponent(id)}/display-name`
  },
} as const
