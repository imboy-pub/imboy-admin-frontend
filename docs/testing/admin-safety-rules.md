# Admin Safety Rules 记录（ADM-01..08）/ Admin safety rule registry entries

> 语言 / Languages: 简体中文（权威） | [English](./admin-safety-rules.en.md)
> 对应规则真源：imboy 后端仓 `docs/design/engineering-rules-v2/PRD.md` §7（ADM-01..08）。
> 本文件是 imboy-admin-frontend 仓对每条规则的登记记录，供后端 Rule Registry 引用。
> 字段口径按 PRD §3：Rule ID / Owner / Authority / Scope / Enforcement level / Entry point / Tests / Evidence 或 BLOCKED / Exceptions / Review trigger。
> Enforcement level 只允许四种如实取值：`ci_blocking` | `local_advisory` | `review_required` | `planned`。
> 本文档不做运行收据：提到的测试均以对应 workflow/job 或命令的实际绿色运行为准。

| 元信息 / Meta | 值 / Value |
|---|---|
| 记录范围 / Scope | imboy-pub/imboy-admin-frontend（React 管理后台） |
| 规则真源 / Authority | [imboy 仓 PRD §7](https://github.com/imboy-pub/imboy/blob/main/docs/design/engineering-rules-v2/PRD.md)（只读引用） |
| 登记基线 / Baseline | `test/admin-safety-gaps-and-rules` 分支（基线 origin/main `8067dee`，imboy#190 ADMIN-SAFETY 补缺口批次） |
| Owner | imboy-admin-frontend maintainers |
| 关键业务流清单 / Business-flow inventory | [tests/e2e/scenarios/business-flows.json](../../tests/e2e/scenarios/business-flows.json)（ADM-08） |

---

## ADM-01 — Module public API boundaries (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-01（见顶部 Authority 链接）
- **Scope**: 跨模块深导入必须走 manifest 声明的公共面；新增模块须注册公共入口；同模块内部导入合法；未解析导入/不完整扫描 fail-closed；过期例外/基线 fail。
- **Enforcement level**: `ci_blocking`
- **Entry point**: `.github/workflows/quality.yml` → job `react-lint` → step `Module boundary gate (#177)`（`bun run check:module-boundary`，真源 `scripts/module-boundary/manifest.json`）；本地命令 `bun run check:module-boundary`。
- **Tests**: step `Module boundary gate negative tests (#177)`（`bun run test:module-boundary`，`scripts/test/module-boundary-check.test.ts`）。
- **Evidence**: 既有门（PR #177 落地）持续在 quality.yml 执行；本批次未改动该门，无新增证据声明。
- **Exceptions**: manifest 内精确例外清单（随门禁自身校验过期失效）。
- **Review trigger**: 新增跨模块导入、模块结构重组、例外清单变更时。

## ADM-02 — Unified form validation (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-02
- **Scope**: schema/类型与服务端校验关系；required/格式/长度/范围/跨字段/异步校验行为须有测试；服务端始终权威，不一致返回可操作的字段级错误。
- **Enforcement level**: `review_required`（无统一校验覆盖率门禁；如实申报）
- **Entry point**: 无 CI 门。代码评审 checklist 项 + `bun run lint` / `bun run typecheck`（quality.yml react-lint）作为语法层兜底。
- **Tests**: 认证页表单走 zod schema（`src/pages/auth/LoginPage.tsx`、`src/pages/auth/SetupPage.tsx`）；其余业务表单的校验为页面内手工实现（如 `AdminListPage` 的账号/密码/邮箱/手机号校验），行为覆盖依附各页面测试。
- **Evidence**: 本批次核查：zod 仅用于上述两个认证页文件（`grep -rln "from 'zod'" src`）；业务表单手工校验属实。
- **Exceptions（登记）**: 统一校验框架（zod）目前仅覆盖认证页；业务表单为手工校验。补偿控制：(1) 服务端校验始终权威，前端校验仅为可用性；(2) 手工校验规则与错误提示进入页面级单测；(3) 变更走 code review。复审条件：新增表单页、或引入共享表单框架时，重新评估是否扩 zod 覆盖并升级 enforcement。
- **Review trigger**: 新增/重构业务表单、引入表单库、服务端校验契约变更时。

## ADM-03 — Authorization fail-closed (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-03
- **Scope**: 未知权限、加载中、权限查询失败、会话过期、缺资源 scope 均拒绝敏感操作；仅隐藏 UI 不够，服务端授权权威；敏感 mutation 不得在授权未决时发出。
- **Enforcement level**: `ci_blocking`（单元层）+ `ci-nightly`（E2E 层，schedule 不挡 PR，如实申报）
- **Entry point**: 单元层：`ci.yml` lint-and-build job `Test` step 覆盖 `src/hooks/useAdminPermission.rbac404.test.tsx` 等授权测试；E2E 层：`.github/workflows/admin-nightly-hybrid.yml`（真后端）→ `tests/e2e/admin-rbac.spec.ts`、`tests/e2e/eadm-readonly-access.spec.ts`、`tests/e2e/feature-composition-rbac.spec.ts`。
- **Tests**: `src/hooks/useAdminPermission.rbac404.test.tsx`（rbac 404/失败路径 fail-closed）；nightly 混合池 RBAC/只读矩阵 spec（清单 ID：`adm_rbac_menu_permission_gate`、`adm_rbac_readonly_deny`，见 business-flows.json）。
- **Evidence**: useAdminPermission 源码路径 deny + unavailable + retry（`src/hooks/useAdminPermission.ts:100-148`）；本机未跑全量 CI，nightly E2E 以 workflow 实际运行为准（不在此虚构绿色）。
- **Exceptions（登记，窄域降级）**: `/rbac/me` profile 查询确定失败（rbacError）时，权限判定降级为 sidebar 角色模板权限集（备用数据源）参与 `roleAllowed`，整体仍 fail-closed（deny + unavailable + retry 入口）。补偿控制：降级仅在 profile 缺失且模板可用时生效；`unavailable` 态提供显式 retry；降级路径有专门注释与测试。复审条件：rbac profile 可用性提升（如缓存兜底）后收窄此降级。
- **Review trigger**: RBAC API 契约变更、权限模型改动、`useAdminPermission` 行为修改时。

## ADM-04 — Destructive action confirmation (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-04
- **Scope**: 删除/吊销/封禁/归档/解散/强制下线/凭据轮换/批量破坏性操作必须显式确认；确认须标识目标与后果；destructive 变体与 in-flight 防重复提交必须存在；可逆/低风险操作登记例外。
- **Enforcement level**: `ci_blocking`（单元/组件层，经 `ci.yml` lint-and-build `Test` step 全量跑）
- **Entry point**: `bun run test src/components/shared/shared.test.tsx`（ConfirmDialog：destructive 样式语义、loading 双按钮禁用、in-flight 双击仅触发一次、未确认不触发、sr-only 后果兜底）；页面确认流：`bun run test src/pages/admins/AdminListPage.test.tsx src/pages/feedback/FeedbackListPage.test.tsx`（取消不发请求、确认恰一次 mutation、destructive 样式、目标标识文案）。
- **Tests**: 上列三个测试文件，本批次合计 110 用例全绿（其中 ADM-04 新增 9 用例：shared 7 + AdminListPage 1 + FeedbackListPage 1）。
- **Evidence**: 本批次实测：shared.test.tsx 100 pass（含 7 个 ConfirmDialog ADM-04 用例）；AdminListPage/FeedbackListPage 确认流各 1 条端到端组件测试；共享 `ConfirmDialog` 已修复 destructive 变体被 twMerge 剥除的缺陷（原 `asChild+Button` 链路下破坏性视觉从未生效）并加组件内 in-flight 守卫。
- **Exceptions（登记）**: `FeedbackListPage` 的「反馈模板与 SLA 配置」弹窗保留裸 AlertDialog——为可逆的本地兜底配置编辑（保存失败可重试、无不可逆后果），不属破坏性操作；`AdminListPage` 角色变更确认使用 default 变体（角色变更可再改回，且弹窗明确标识目标与目标角色）。复审条件：SLA 配置若增加不可逆行为（如清空后端配置）须升级为 destructive 确认。
- **Review trigger**: 新增破坏性操作入口、确认组件语义变更、批量操作上线时。

## ADM-05 — API request state completeness (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-05
- **Scope**: 异步数据面呈现 loading/error/empty/success；stale/refetch 行为显式；mutation 暴露 pending/success/failure，不安全处防重复提交；复用既有共享组件，不做掩盖领域状态的通用包装。
- **Enforcement level**: `ci_blocking`（共享组件层单测）+ `review_required`（逐页面状态覆盖度无独立门禁）
- **Entry point**: `bun run test src/components/shared/shared.test.tsx`（EmptyState/ErrorState/LoadingState 默认与自定义态）；页面层依附各页测试（`bun run test src`，ci.yml Test step）。
- **Tests**: shared.test.tsx 状态组件用例；各列表页测试含 loading/error/empty 断言（如 AdminListPage/FeedbackListPage/MessageListPage/UserListPage 的 error/empty 用例）。
- **Evidence**: 本批次未新增 ADM-05 专项测试（既有覆盖维持）；mutation pending 防重复已由 ADM-04 的 ConfirmDialog loading/in-flight 守卫覆盖两处破坏性 mutation。
- **Exceptions**: 无显式登记例外；页面覆盖度缺口按 review 发现即登记。
- **Review trigger**: 新增数据面页面、共享状态组件语义变更时。

## ADM-06 — Big integer / TSID safe handling (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-06
- **Scope**: 64 位 ID 严禁经 JS Number 回转；wire 无损解析、canonical string/BigInt 语义、路由/查询/mutation 前校验；>2^53 边界、非法输入、前导零/规范化、序列化回环测试。
- **Enforcement level**: `ci_blocking`（静态规则）+ `ci-nightly`（E2E 契约）
- **Entry point**: 静态：`.github/workflows/quality.yml` → job `secrets-scan`（gitleaks 自定义规则 `admin-tsid-numeric-misuse`，递减基线 40）；E2E：`admin-nightly-hybrid.yml` → `tests/e2e/tsid-contract.spec.ts`（清单 ID `adm_tsid_safe_roundtrip_contract`）；单测：`safeParseBigIntJson` 既有 TSID 测试（ci.yml Test step 覆盖）。
- **Tests**: gitleaks 规则自测（quality.yml secrets-scan 首步）、tsid-contract.spec.ts（nightly）。
- **Evidence**: 本批次遵守 EntityId 规范——`FeedbackListPage` 确认流测试断言 mutation 发送规范字符串 ID（`feedback_id: '2001'`）；`AdminListPage` 角色过滤沿用 `coerceEntityId` 不回转（源码注释既有）。
- **Exceptions**: 无。
- **Review trigger**: 序列化层变更、新增含 ID 的 API 面、gitleaks 规则更新时。

## ADM-07 — Table pagination/filter/sort contract (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-07
- **Scope**: 统一 DataTablePagination；筛选/排序变更重置 page=1；空结果/末页收缩/页大小变化/稳定排序/查询竞态/URL 状态同步须测试；禁止 stale 响应覆盖新筛选状态。
- **Enforcement level**: `ci_blocking`（单测，经 ci.yml Test step）
- **Entry point**: `bun run test src/pages/messages/MessageListPage.test.tsx`（乱序响应竞态：旧筛选慢请求不得覆盖新筛选结果；筛选重置 page=1）；`bun run test src/pages/users/UserListPage.test.tsx`（排序变更重置 page=1；关键词筛选重置）；`bun run test src/components/shared/shared.test.tsx`（DataTablePagination 边界：total=0/1/11/21）。
- **Tests**: 本批次新增 2 用例：MessageListPage 竞态（闸门挂起旧筛选响应，晚于新筛选返回，断言视图不 stale 且请求带 page=1）；UserListPage 排序重置（负验证过：无修复时变红）。
- **Evidence**: 本批次发现并修复真实缺陷——`UserListPage` `onSortingChange` 原样直连 `setSorting`，翻页后点排序不重置 page（现 `handleSortingChange` 在排序实际变化且 page≠1 时重置）。竞态测试证实 react-query key 隔离 + `keepPreviousData` 下无 stale 覆盖，无需源码修复。
- **Exceptions**: 排序为纯客户端行为（`getSortedRowModel` 当前页内排序），重置 page=1 是防「第 N 页+新排序」错位视图的口径；未来改为服务端排序时此契约不变。
- **Review trigger**: 分页/排序契约变更、`useListQueryState` 行为修改、新增列表页时。

## ADM-08 — Critical E2E business-flow coverage (P0 for release-critical flows)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-08
- **Scope**: 维护带 owner/risk/setup/oracle/entrypoint 的业务流清单；优先认证授权/组织工作区/用户角色/消息客服/集成凭据 webhook/破坏性操作；E2E 须断言用户可见结果与可行时的后端状态；缺环境如实 BLOCKED，不得静默跳过计 PASS。
- **Enforcement level**: `ci_blocking`（清单结构门）+ 清单内如实分级 `ci-pr` / `ci-nightly` / `blocked`
- **Entry point**: `.github/workflows/quality.yml` → job `react-lint` → step `Scenario manifest gate (ADM-08)`（`node tests/e2e/scripts/check_scenario_manifest.mjs --inventory tests/e2e/scenarios/business-flows.json`，缺清单 exit 2、未知 status/缺失 spec/blocked 无原因 exit 1）；负测 step `Scenario manifest gate negative tests (ADM-08)`（`node --test tests/e2e/scripts/test/check_scenario_manifest.test.mjs`，15 用例）。执行车道：`admin-e2e.yml`（PR 纯 mock 门，仅 setup-flow + customer-service-home.mock）；`admin-nightly-hybrid.yml`（37 支真后端混合池，schedule）。
- **Tests**: 校验器负例：缺字段、entrypoint 指向不存在/越界 spec、未知 status、blocked 无原因、id 重复、占位符、config 不存在、空清单——全部断言会红。
- **Evidence**: 本批次实测：负例 15 pass；树内清单 `tests/e2e/scenarios/business-flows.json`（21 条）inventory 模式校验通过；fixture 模式（TSID 契约）行为向后兼容。
- **BLOCKED（如实登记，不虚构）**: 举报中心固定 TSID 场景（`adm_report_center_resolve_fixture` / `adm_report_center_batch_fixture`）——CI 未注入 `IMBOY_TEST_SCENARIO_MANIFEST`，spec 内分支 `test.skip` 静默跳过，不得计 PASS；企业集成专属栈（`adm_integration_*`）与客服真栈（`adm_cs_real_*`）——专属环境 CI 未提供。补救路径已写入清单 blocked_reason。
- **Exceptions**: 无静默例外；一切缺环境场景必须以 `status=blocked` + `blocked_reason` 在册。
- **Review trigger**: 新增关键业务流、清单条目状态变化（如专属栈环境落地）、PRD 优先级调整时。

---

## 维护说明 / Maintenance

1. 规则行为或门禁位置变更时同步本文件对应记录（含 Entry point 精确 workflow+job/step）。
2. Enforcement level 只能如实取值；从 `planned`/`review_required` 升级须附门禁落地证据。
3. BLOCKED 条目的补救路径落地后，更新清单 status 并在本文件 Evidence 记录首次真实绿色运行（附 workflow run 链接）。
4. 本文件与后端 Rule Registry 的同步责任在后端侧引用方；前端仓内以本文件为唯一登记源。
