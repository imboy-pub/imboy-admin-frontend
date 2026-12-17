/**
 * Secret 一次性展示仓（Admin 第三方系统集成治理面）。
 *
 * **不实现第二份内存仓**：直接复用 enterprise_apps/api/secretOnetime.ts 的
 * 纯内存仓（纯内存、绝不持久化、墓碑语义、armOnce 顶替旧窗口）。
 * 系统接入密钥 secret 同仓管理——窗口以 credentialId 为主键，ID 空间天然隔离。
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
