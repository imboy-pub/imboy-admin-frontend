> [imboy.pub 根目录](../AGENTS.md) > **imboy-admin-frontend（React 管理后台）**

# IMBoy Admin Frontend - AI 上下文文档 / AI Context Document

> **最后更新 / Last updated**: 2026-12-07（增加三端统一文件大小门禁 1200/2000）
> **技术栈 / Stack**: React 19.3 + TypeScript + Vite + Radix UI + Zustand + TanStack Query/Table
> **包管理 / Package manager**: bun
> **测试 / Testing**: `bun run test`（= `bun test --isolate`，unit）+ Playwright (E2E)
>   ⚠️ 单测必须带 `--isolate`：bun 默认所有测试文件共享同一全局对象（同一
>   `document` + 同一份模块表），跨文件的 mock/DOM 泄漏会造成 "Found multiple
>   elements" 等假失败（review-2 实证：裸 `bun test` 2360/5，`--isolate` 2365/0）。
>   一律通过 `bun run test` 调用；bunfig 不支持 `isolate = true`，进程内也无法
>   探测该开关，CLI 标志是唯一 lever。
> **术语与三端对齐 / Terminology**: 后端仓 `docs/glossary.md`（正式术语）· `docs/api-contracts/three-platform-alignment.md`（API 对齐与契约漂移登记）

---

## 文档双语规则 (MANDATORY)

> 见根级 [CLAUDE.md](../CLAUDE.md#双语文档规则--bilingual-documentation-rule-mandatory)

---

## 项目结构 / Project Structure

```
imboy-admin-frontend/
├── src/
│   ├── components/    # 通用 UI 组件
│   ├── hooks/         # 自定义 Hooks
│   ├── lib/           # 工具函数
│   ├── modules/       # 业务模块
│   ├── pages/         # 页面组件
│   ├── services/      # API 服务层
│   │   └── api/       # API 请求封装
│   ├── stores/        # Zustand 状态管理
│   ├── test/          # 测试文件
│   └── types/         # TypeScript 类型定义
│       ├── admin.ts
│       ├── api.ts
│       ├── billing.ts
│       ├── common.ts
│       ├── group.ts
│       ├── logoutApplication.ts
│       ├── message.ts
│       ├── systemHealth.ts
│       └── user.ts
├── package.json
└── vite.config.ts
```

---

## 关键规范

### 分页规则

所有管理列表页分页 UI 必须与 `/users` 页面保持一致：
- 统一使用 `DataTablePagination` 组件
- 必须传入 `onPageSizeChange`，启用「每页条数」切换
- 默认分页大小: `size = 10`
- 搜索/筛选/每页条数变化时，`page` 重置为 `1`

### ID 类型处理 — TSID 约定

**关键风险**: JavaScript `Number` 类型精度为 **2^53** (9,007,199,254,740,992)，而后端 TSID 最大值为 **2^63-1** (9,223,372,036,854,775,807)。直接用 `number` 类型接收 TSID **会丢失精度**。

**已实现的解决方案**（`src/services/api/client.ts`）:

后端 API 以 **JSON integer** 返回 TSID。`axios` 的 `transformResponse` 中注册了 `safeParseBigIntJson`（`src/lib/safeParseBigIntJson.ts`），在 JSON 解析阶段把**会丢失精度的整数**自动转为 `string`，前端代码无感知。

实现要点（**不要改回正则**）：

- **带状态的线性扫描**，逐字符跟踪是否位于字符串字面量内（含 `\"` 转义处理），只对**结构区**的数字加引号。
- **判据是 `Number.isSafeInteger`**，不是位数。

两条都是踩过坑之后定下来的：

```typescript
// ❌ 历史实现（已废弃）：正则无法表达「当前位置在不在字符串内」
const safeText = trimmed.replace(/(?<=[:,[\s])(-?\d{16,})(?=[,\]}\s])/g, '"$1"')

// 后顾与前瞻都含 \s，于是字符串**值内部**的长数字也被加引号：
//   {"remark":"备注 1838294017982464000, 完"}
//     -> {"remark":"备注 "1838294017982464000", 完"}   // JSON.parse 抛错
// 而审计日志正文 / 消息内容 / 用户反馈里出现 TSID 是常态。抛错后 client.ts
// catch 住返回原始字符串，被判定为 HTML 放行，最终 requireApiPayload 抛
// "Missing payload" —— 表现为整页白屏。
//
// 另：MAX_SAFE_INTEGER = 9007199254740991 本身就是 16 位，按「≥16 位」一刀切
// 会把 16 位的微秒时间戳（如 1785000000000000）转成 string，下游
// new Date(number) 与算术全部失效。
```

回归用例见 `src/lib/safeParseBigIntJson.test.ts`（19 个，含字符串内长数字、转义引号、安全边界 ±1）。

**TypeScript 类型规范**:

```typescript
// src/types/common.ts
/**
 * TSID 实体 ID。后端以 JSON integer 传输，safeParseBigIntJson 转为 string。
 * 统一使用此类型，不直接写 string。
 */
export type EntityId = string

// ✅ 正确：使用 EntityId 类型别名
interface User {
  id: EntityId        // TSID 字段
  account: string     // 非 TSID 字段直接用 string
}

// ❌ 错误：直接写 string（失去语义）
interface User {
  id: string          // 看不出是否是 TSID
}
```

**规则**:
- 所有 TSID 字段必须使用 `EntityId`，不直接写 `string`
- 不要用 `Number(id)` 或 `parseInt(id)` 处理 TSID
- 详见：`../imboy/docs/reference/tsid-field-convention.md`

### 文件大小门禁（跨端统一）

- 生产代码：单文件最多 **1200 行**。
- 测试代码：单文件最多 **2000 行**。
- 测试文件按 `.test.*` / `.spec.*`、`test/`、`tests/`、`__tests__/`、`e2e/`、`playwright/` 分类。
- CI 对 PR / push 的变更文件执行逐文件 ratchet：新增超限文件阻断；历史已超限文件只允许减少，不允许增长；未变更的历史债务不要求在本 PR 一次性清偿。
- PR 比较测试合并提交与其第一父提交。Git 识别的同类别改名沿用旧文件行数，跨类别改名按目标类别的新文件检查。 / PRs compare the test merge against its first parent. A detected rename inherits the prior count only within the same limit class.
- `src/generated/`、声明文件、vendor、构建产物不纳入手写源码门禁。
- 行数只是复杂度信号；超过职责边界、状态复杂度或依赖复杂度的文件，即使未超限也应拆分评审。

规则实现：`scripts/ci/check_file_size_gate.py`；边界测试：`scripts/test/test_file_size_gate.py`；CI：`.github/workflows/quality.yml`。

### 命令参考

> 见 [README.md](./README.md) — 常用命令章节。

---

## 变更记录

### 2026-06-11
- URL state 迁移进度：18/18（T17 step3 完成）
  - 全部列表页已从本地 `useState(page/size/filters)` 迁移到 `useListQueryState`
  - 迁移范围：announcements / logs / settings(DDL/Version/PushToken) / storage / groups(11页) / plugin_management

### 2026-05-28
- 添加面包屑导航（链接到根级 CLAUDE.md）

### 2026-04-04
- 创建 CLAUDE.md
- 记录 TSID 迁移的 JavaScript 精度风险和解决方案
- 记录分页规范

## 工程交付边界 / Engineering delivery boundaries

代码优先复用，保持简洁，避免无需求抽象、重复实现、调试残留和假通过。优先更新权威文档，完成总结放对话，不为每次测试或讨论生成报告。临时日志、截图、覆盖率、缓存、数据和调试脚本默认不提交；必要的脱敏 fixtures、回归测试、生成物、验收证据按项目要求保留。禁止提交秘密或真实用户数据。

开发阶段定向验证，最终集成候选统一执行适用全量检查；不跳过强制门禁，证据失效必须重验。测试/文档可选不代表免验证。仅在任务授权 commit 时提交，push/合并/部署另按授权；一次提交是完整可评审可回滚的功能或 fix，捆绑必要测试/迁移/文档，独立 docs/test/refactor 可单独提交。不按每步或每个小测试提交。审查 diff、明确路径/块暂存、审查最终暂存区，禁止盲目 git add . 或 -A。保护既有 WIP，多 agent 由主集成者控制共享分支提交，不绕过 hooks/CI。

Keep code simple and reuse existing capabilities. Update authoritative docs; summarize in conversation instead of creating routine reports. Exclude temporary artifacts, but retain required sanitized fixtures, regression tests, generated deliverables and acceptance evidence. Never commit secrets or real user data. Use focused validation during development and applicable full gates on the final integration candidate; revalidate stale evidence. Commit only when authorized, with one reviewable, reversible logical change; review explicit staging and preserve existing WIP. The integrator controls shared-branch commits. Do not bypass hooks or CI.
