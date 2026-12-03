/**
 * Secret 一次性展示仓（Admin 第三方系统集成治理面）。
 *
 * **不实现第二份内存仓**：直接复用 enterprise_apps/api/secretOnetime.ts 的
 * 纯内存仓（纯内存、绝不持久化、墓碑语义、armOnce 顶替旧窗口）。
 * ibs_ 域 secret 与 App 域同仓混存无碍——窗口以 credentialId 为主键，且
 * 域间 ID 空间由前缀（ibs_ / ib_int_）天然隔离（合同 v0.9 §D-7 对齐点）。
 *
 * 禁止 import 任何持久化设施；约束由被复用实现的自测钉住。
 */
export {
  armOnce,
  readOnce,
  dismissOnce,
  isDismissed,
  hasVisibleSecret,
  clearAllSecrets,
  secretReadCount,
  armedWindowCount,
  maskSecretPrefix,
  type SecretRevealMode,
} from '@/modules/enterprise_apps/api/secretOnetime'
