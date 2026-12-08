# IMBoy ECC 使用案例 / Admin

 > 本文是可直接复制到 Codex 会话的 ECC 使用案例库。每个案例均可独立复制，以 `$skill-name` 开头。A 新增功能、B 优化现有功能、C 测试现有功能三个档位统一采用全栈业务交付标准；C 档另支持前后端联调、仅前端、仅后端三种测试模式。各案例保留领域专项要求和仓库技术约束。
>
> **使用约定**
> - 在已安装 ECC 的 Codex 会话中，复制单个案例的完整代码块执行。
> - 先确认当前工作目录和目标仓库；跨仓案例需明确各仓库实际 checkout 路径。
> - 仓库内 AGENTS.md、CLAUDE.md、项目架构文档、测试执行合同和安全规则优先于 ECC 通用建议。
> - 提示词中的“只读”案例不得修改文件；实施案例仅允许修改当前任务必需文件。
> - 默认不得 commit、push、合并、部署、执行生产写入或接触真实用户数据；需要时另行授权。
> - 不得通过删除/弱化测试、扩大 skip、关闭门禁或伪造证据制造 PASS。
> - 报告实际执行的命令、退出码、结果、未执行项和证据位置；未执行不得声称通过。
> - A/B 档必须覆盖 Backend、Flutter、Admin 的业务链路、接口/数据契约、联调和验收；只修改确有必要的仓库，但评估所有实际消费者。
> - C 档必须明确选择前后端联调测试、仅前端测试或仅后端测试之一；不得以 Mock 或单仓测试冒充端到端验收。
> - 遵守 docs/module_map.md 的模块归属与 public.ts 边界；跨模块优先通过公开 barrel，不直接耦合其他模块内部文件。
> - TSID 必须使用 EntityId 字符串语义，不得用 Number/parseInt 转换；单测必须通过 bun run test（--isolate），类型/静态检查使用 bun run check，禁止迁移到 Vitest/Jest。
> - 后端授权是最终边界；Admin UI 的隐藏/禁用不能代替服务端鉴权。不得假定后台可以读取 E2EE 明文或密钥。
>
> **案例编号全局唯一**：ECC-001 至 ECC-133。七个仓库按职责分配；四个产品仓与三个独立基础设施仓分层维护，后端主仓提供统一索引。

## 本仓库范围

本文件包含 Admin 工程案例 9 个，以及 Admin 客户场景复刻/功能迭代案例 11 个；合计 20 个（ECC-003、035–042、102–107、119–123）。

> **时间估算说明**：时间为单个案例的一次 A/B/C 模式执行预算，包含仓库阅读、代码分析、必要实施及相关验证；不是保证完成时间。A/B/C 只能选择一种执行。30 分钟及以上建议安排 ZCODE 闲时任务。遇到缺少设备、数据库、凭据、外部服务或需求决策时，应报告 BLOCKED/NOT RUN，不能为了符合预算而跳过验证。复杂度按当前仓库结构与案例提示词范围估算，实际会随工作树状态、测试环境和缺陷数量变化。
## 案例清单

### 项目理解与架构分析

#### ECC-003 · Admin 模块边界梳理

**预计执行时间：20 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `codebase-onboarding` · `module-governance`

```text
$codebase-onboarding $module-governance

只读分析 imboy-admin-frontend 的 React 业务模块。检查 src/modules、public.ts、API、Hooks、页面和跨模块依赖。找出违反公开接口约定的引用，输出模块依赖关系、违规文件和最小治理建议。不创建重复文档。
```

### React Admin 管理后台

#### ECC-035 · 新增 Admin 业务模块

**预计执行时间：60 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `module-governance` · `react-patterns`

```text
$module-governance $react-patterns

在 Admin 新增指定业务模块。先检查 docs/module_map.md、现有模块和 public.ts。按照项目结构组织页面、API、Hooks、类型和测试。只建立真正需要的边界，禁止创建空壳或重复抽象。
```

#### ECC-036 · React Hooks 和组件治理

**预计执行时间：45 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `react-patterns` · `react-testing`

```text
$react-patterns $react-testing

审查 React 组件和 Hooks。检查状态冗余、Effect 滥用、异步竞态、组件职责、重复请求和错误处理。使用现有 Bun Test 与 Testing Library 补充行为测试，不迁移到 Vitest/Jest。
```

#### ECC-037 · TSID 大整数精度保护

**预计执行时间：20 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `contract-first` · `tdd-workflow`

```text
$contract-first $tdd-workflow

审计 EntityId、safeParseBigIntJson 和 Axios JSON 解析链路。验证 64 位 TSID、字符串内部长数字、转义字符、安全整数边界和负数。禁止恢复正则替换方案，禁止使用 Number 或 parseInt 转换 TSID。
```

#### ECC-038 · TanStack Query/Zustand 性能优化

**预计执行时间：60 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `react-performance` · `benchmark`

```text
$react-performance $benchmark

分析 TanStack Query 和 Zustand 使用情况。找出重复请求、缓存失效、无效重渲染、列表渲染和状态订阅问题。先测量再优化，保留业务行为和模块边界。
```

#### ECC-039 · Admin 鉴权和 CSRF

**预计执行时间：60 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `security-review` · `react-testing`

```text
$security-review $react-testing

审计登录、Cookie、CSRF、401 处理、权限控制和跨域请求。重点核查 /api/adm、X-Requested-With、SameSite、Cookie Path 和后端鉴权中间件。以实际代码和测试为依据，不改变既有登录协议。
```

#### ECC-040 · 列表分页和搜索一致性

**预计执行时间：45 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `api-design` · `react-testing`

```text
$api-design $react-testing

检查业务列表页分页、搜索、筛选和排序行为。遵守 DataTablePagination、默认每页 10 条、筛选后 page 重置为 1 等项目规则。找出不一致页面并补充 Bun 单测，使用 bun run test。
```

#### ECC-041 · Admin Playwright E2E

**预计执行时间：60 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `e2e-testing` · `test-collaboration`

```text
$e2e-testing $test-collaboration

分析 Playwright E2E，优先覆盖登录、用户管理、群组管理、消息管理、组织权限和客服坐席关键流程。遵守不同 E2E config 的环境隔离，使用合成账号和独立测试环境，不得对生产环境写入。
```

#### ECC-042 · Admin 首屏性能优化

**预计执行时间：60 分钟**（单次执行；包含代码阅读、定向实施/分析与相关验证）

**Skills：** `react-performance` · `benchmark-optimization-loop`

```text
$react-performance $benchmark-optimization-loop

测量首屏加载、JS Bundle、路由切换、API 请求、长列表渲染和交互延迟。建立基线，每次验证一个优化假设。禁止通过删除必要功能、降低数据完整性或绕过鉴权获得性能提升。
```


## IMBoy 客户运营后台场景复刻（Admin）

> 本组面向客户业务场景复刻。每个场景提供三条独立提示词：A 新增功能；B 优化现有功能（重点适用于新模型复审旧 AI 代码）；C 测试现有功能。将提示词中的“客户”替换为具体客户、行业、角色和目标流程。



#### ECC-102 · 客户平台运营后台复刻

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 平台账号与权限治理

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户平台运营后台复刻（平台账号与权限治理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/identity/、src/pages/users/、src/pages/admins/、src/pages/roles/、src/components/auth/；优先复用 UserListPage.test.tsx、AdminListPage.test.tsx、RolePermissionPage.test.tsx、auth.test.tsx。核验平台管理员与普通用户身份、角色权限矩阵、路由守卫和服务端授权。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户平台运营后台复刻（平台账号与权限治理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/identity/、src/pages/users/、src/pages/admins/、src/pages/roles/、src/components/auth/；优先复用 UserListPage.test.tsx、AdminListPage.test.tsx、RolePermissionPage.test.tsx、auth.test.tsx。核验平台管理员与普通用户身份、角色权限矩阵、路由守卫和服务端授权。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户平台运营后台复刻（平台账号与权限治理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/identity/、src/pages/users/、src/pages/admins/、src/pages/roles/、src/components/auth/；优先复用 UserListPage.test.tsx、AdminListPage.test.tsx、RolePermissionPage.test.tsx、auth.test.tsx。核验平台管理员与普通用户身份、角色权限矩阵、路由守卫和服务端授权。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-103 · 客户社区运营后台复刻

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 内容与社群治理后台

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户社区运营后台复刻（内容与社群治理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/channels/、groups/、moments/、social_graph/；src/pages/channels/、groups/、moments/；测试入口包括 ChannelAdminPage.test.tsx、GroupListPage.test.tsx、MomentListPage.test.tsx、social_graph/api/social_graph.test.ts。核验社区内容、群治理、频道订阅和关系数据的边界。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户社区运营后台复刻（内容与社群治理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/channels/、groups/、moments/、social_graph/；src/pages/channels/、groups/、moments/；测试入口包括 ChannelAdminPage.test.tsx、GroupListPage.test.tsx、MomentListPage.test.tsx、social_graph/api/social_graph.test.ts。核验社区内容、群治理、频道订阅和关系数据的边界。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户社区运营后台复刻（内容与社群治理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/channels/、groups/、moments/、social_graph/；src/pages/channels/、groups/、moments/；测试入口包括 ChannelAdminPage.test.tsx、GroupListPage.test.tsx、MomentListPage.test.tsx、social_graph/api/social_graph.test.ts。核验社区内容、群治理、频道订阅和关系数据的边界。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-104 · 客户企业管理控制台复刻

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 组织与企业管理后台

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户企业管理控制台复刻（组织与企业管理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/enterprise_access/、enterprise_business/、enterprise_apps/、organization/；src/pages/workspaces/；测试入口包括 enterprise_business/api/offboarding.test.ts、enterprise_apps/api/contracts.test.ts、organization/api/createOrganization.test.ts、EnterpriseBusinessPage.orgWorkspace.test.tsx、WorkspaceDetailPage.test.tsx。不要自行把 Organization 推导为租户隔离边界。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户企业管理控制台复刻（组织与企业管理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/enterprise_access/、enterprise_business/、enterprise_apps/、organization/；src/pages/workspaces/；测试入口包括 enterprise_business/api/offboarding.test.ts、enterprise_apps/api/contracts.test.ts、organization/api/createOrganization.test.ts、EnterpriseBusinessPage.orgWorkspace.test.tsx、WorkspaceDetailPage.test.tsx。不要自行把 Organization 推导为租户隔离边界。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户企业管理控制台复刻（组织与企业管理后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/enterprise_access/、enterprise_business/、enterprise_apps/、organization/；src/pages/workspaces/；测试入口包括 enterprise_business/api/offboarding.test.ts、enterprise_apps/api/contracts.test.ts、organization/api/createOrganization.test.ts、EnterpriseBusinessPage.orgWorkspace.test.tsx、WorkspaceDetailPage.test.tsx。不要自行把 Organization 推导为租户隔离边界。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-105 · 客户客服运营中心复刻

**预计执行时间（单选一种模式）：A 新增功能 120 分钟 · B 优化现有功能 90 分钟 · C 测试现有功能 60 分钟**

**场景：** 客服运营后台

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户客服运营中心复刻（客服运营后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/customer_service/、src/modules/customer_service/pages/、src/modules/customer_service/seat/workbench/；测试入口包括 platformSessions.test.ts、provisioning.test.ts、SeatWorkspacePage.test.tsx、workbenchApi.test.ts、sessionActions.test.tsx。重点核验坐席身份、组织范围、会话状态、SSE 与撤销。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户客服运营中心复刻（客服运营后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/customer_service/、src/modules/customer_service/seat/、src/modules/customer_service/pages/；测试入口包括 platformSessions.test.ts、provisioning.test.ts、SeatWorkspacePage.test.tsx、workbenchApi.test.ts、sessionActions.test.tsx。重点核验坐席身份、组织范围、会话状态、SSE 与撤销。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户客服运营中心复刻（客服运营后台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/customer_service/、src/modules/customer_service/seat/、src/modules/customer_service/pages/；测试入口包括 platformSessions.test.ts、provisioning.test.ts、SeatWorkspacePage.test.tsx、workbenchApi.test.ts、sessionActions.test.tsx。重点核验坐席身份、组织范围、会话状态、SSE 与撤销。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-106 · 客户 AI 助手和集成治理后台复刻

**预计执行时间（单选一种模式）：A 新增功能 120 分钟 · B 优化现有功能 90 分钟 · C 测试现有功能 60 分钟**

**场景：** AI Agent、Bot 与 MCP 管理

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户 AI 助手和集成治理后台复刻（AI Agent、Bot 与 MCP 管理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/ai_agent/、agent-hub/、bots/、plugin_management/、src/pages/ai-hub/、mcp-governance/；测试入口包括 AiAgentListPage.test.tsx、AiRolesPage.test.tsx、KnowledgeConfigPage.test.tsx、bots/api/public.test.ts、plugin_management/api/plugins.test.ts。区分 Agent、Bot、MCP client/grant 与插件权限。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户 AI 助手和集成治理后台复刻（AI Agent、Bot 与 MCP 管理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/ai_agent/、agent-hub/、bots/、plugin_management/、src/pages/ai-hub/、mcp-governance/；测试入口包括 AiAgentListPage.test.tsx、AiRolesPage.test.tsx、KnowledgeConfigPage.test.tsx、bots/api/public.test.ts、plugin_management/api/plugins.test.ts。区分 Agent、Bot、MCP client/grant 与插件权限。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户 AI 助手和集成治理后台复刻（AI Agent、Bot 与 MCP 管理）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/ai_agent/、agent-hub/、bots/、plugin_management/、src/pages/ai-hub/、mcp-governance/；测试入口包括 AiAgentListPage.test.tsx、AiRolesPage.test.tsx、KnowledgeConfigPage.test.tsx、bots/api/public.test.ts、plugin_management/api/plugins.test.ts。区分 Agent、Bot、MCP client/grant 与插件权限。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-107 · 客户 SaaS 运营与财务后台复刻

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 财务、计费与审计报表

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客户 SaaS 运营与财务后台复刻（财务、计费与审计报表）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/finance/、src/pages/billing-plans/、billing-subscriptions/、billing-invoices/、payment-transactions/、recharge-orders/、finance-report/、wallets/、withdrawals/；测试入口包括 src/pages/pricing/PricingPage.test.tsx；对缺少专用测试的 finance API/列表页明确登记覆盖缺口，不假设已有测试。核验金额精度、币种、订单/订阅状态、支付对账和只读报表边界。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客户 SaaS 运营与财务后台复刻（财务、计费与审计报表）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/finance/、src/pages/billing-plans/、billing-subscriptions/、billing-invoices/、payment-transactions/、recharge-orders/、finance-report/、wallets/、withdrawals/；测试入口包括 src/pages/pricing/PricingPage.test.tsx；对缺少专用测试的 finance API/列表页明确登记覆盖缺口，不假设已有测试。核验金额精度、币种、订单/订阅状态、支付对账和只读报表边界。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客户 SaaS 运营与财务后台复刻（财务、计费与审计报表）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/finance/、src/pages/billing-plans/、billing-subscriptions/、billing-invoices/、payment-transactions/、recharge-orders/、finance-report/、wallets/、withdrawals/；测试入口包括 src/pages/pricing/PricingPage.test.tsx；对缺少专用测试的 finance API/列表页明确登记覆盖缺口，不假设已有测试。核验金额精度、币种、订单/订阅状态、支付对账和只读报表边界。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-119 · 举报、审核与申诉后台

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 平台内容安全和申诉运营台

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：举报、审核与申诉后台（平台内容安全和申诉运营台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/reports/、src/pages/content-moderation/、src/pages/reports/、src/pages/moments/；测试入口包括 AppealReviewPage.test.tsx、ContentReviewQueuePage.time.test.tsx、ReportCenterPage.test.tsx、ReportActionPanel.test.tsx、MomentReportPage.test.tsx。核验举报、审核、申诉的权限、状态机和操作审计。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：举报、审核与申诉后台（平台内容安全和申诉运营台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/reports/、src/pages/content-moderation/、src/pages/reports/、src/pages/moments/；测试入口包括 AppealReviewPage.test.tsx、ContentReviewQueuePage.time.test.tsx、ReportCenterPage.test.tsx、ReportActionPanel.test.tsx、MomentReportPage.test.tsx。核验举报、审核、申诉的权限、状态机和操作审计。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：举报、审核与申诉后台（平台内容安全和申诉运营台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/reports/、src/pages/content-moderation/、src/pages/reports/、src/pages/moments/；测试入口包括 AppealReviewPage.test.tsx、ContentReviewQueuePage.time.test.tsx、ReportCenterPage.test.tsx、ReportActionPanel.test.tsx、MomentReportPage.test.tsx。核验举报、审核、申诉的权限、状态机和操作审计。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-120 · 公告、反馈与平台运营

**预计执行时间（单选一种模式）：A 新增功能 90 分钟 · B 优化现有功能 60 分钟 · C 测试现有功能 45 分钟**

**场景：** 客户公告管理、反馈处理和运营指标

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：公告、反馈与平台运营（客户公告管理、反馈处理和运营指标）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/pages/announcements/、src/pages/feedback/、src/pages/analytics/、src/modules/ops_governance/api/feedback.ts；测试入口包括 AnnouncementListPage.test.tsx、AnnouncementFormDialog.test.tsx、FeedbackListPage.test.tsx、AnalyticsPage.test.tsx、feedbackPureFunctions.test.ts。区分公告发布、用户反馈、聚合指标与审计日志。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：公告、反馈与平台运营（客户公告管理、反馈处理和运营指标）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/pages/announcements/、src/pages/feedback/、src/pages/analytics/、src/modules/ops_governance/api/feedback.ts；测试入口包括 AnnouncementListPage.test.tsx、AnnouncementFormDialog.test.tsx、FeedbackListPage.test.tsx、AnalyticsPage.test.tsx、feedbackPureFunctions.test.ts。区分公告发布、用户反馈、聚合指标与审计日志。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：公告、反馈与平台运营（客户公告管理、反馈处理和运营指标）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/pages/announcements/、src/pages/feedback/、src/pages/analytics/、src/modules/ops_governance/api/feedback.ts；测试入口包括 AnnouncementListPage.test.tsx、AnnouncementFormDialog.test.tsx、FeedbackListPage.test.tsx、AnalyticsPage.test.tsx、feedbackPureFunctions.test.ts。区分公告发布、用户反馈、聚合指标与审计日志。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-121 · 插件、企业应用与集成治理后台

**预计执行时间（单选一种模式）：A 新增功能 120 分钟 · B 优化现有功能 90 分钟 · C 测试现有功能 60 分钟**

**场景：** 客户插件市场、OA 应用和外部集成控制台

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：插件、企业应用与集成治理后台（客户插件市场、OA 应用和外部集成控制台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：为该场景新增功能。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/plugin_management/、enterprise_apps/、enterprise_access/、src/pages/mcp-governance/、src/pages/settings/SSOConfigPage.tsx；测试入口包括 plugin_management/api/plugins.test.ts、enterprise_apps/api/contracts.test.ts、secretOnetime.test.ts、enterprise_access/preset.test.ts、SSOConfigPage.test.tsx。核验插件授权、企业应用凭据、一次性密钥、SSO state/nonce 与 MCP grant 生命周期。

读取该场景对应的领域概念、路由/接口、数据模型、Flutter/Admin 消费入口和现有测试，先做能力盘点：哪些可直接复用、哪些可通过配置组合、哪些确实缺失。不得重复造轮子或把未开放能力当作已交付。

为真正缺失的能力形成 capability contract：角色与权限、用户旅程、状态机、输入输出、数据归属、API/WS、迁移兼容、失败恢复、观测和验收标准。客户输入不完整时列出阻塞问题并停在方案阶段；需求明确时按 orch-add-feature 的计划门禁执行，先写失败测试再实现最小差异。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

运行相关定向测试和契约/架构门禁。只修改批准范围，不 commit、不 push、不合并、不部署。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：插件、企业应用与集成治理后台（客户插件市场、OA 应用和外部集成控制台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：优化现有功能，重点用于新一代 AI 模型复审和改进旧 AI 模型生成的代码。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/plugin_management/、enterprise_apps/、enterprise_access/、src/pages/mcp-governance/、src/pages/settings/SSOConfigPage.tsx；测试入口包括 plugin_management/api/plugins.test.ts、enterprise_apps/api/contracts.test.ts、secretOnetime.test.ts、enterprise_access/preset.test.ts、SSOConfigPage.test.tsx。核验插件授权、企业应用凭据、一次性密钥、SSO state/nonce 与 MCP grant 生命周期。

按 brownfield-retrospective 的 slice-first 方法，把范围限制在约 15 个文件或 2000 行以内。不要信任旧模型自评、注释或现有测试完整性；独立重建真实行为、调用链、数据流、权限边界、失败路径、并发/竞态、资源生命周期和跨端契约，建立改动前测试/性能/错误行为基线。

重点检查：逻辑正确性、边界条件、异常处理、幂等与重试、安全、性能热点、重复/过度抽象、可维护性和跨端一致性；特别排查只改响应未改查询/持久化、只修主路径漏掉其他分支、字段/可空性漂移、异常吞掉、UI-only 权限、mock 通过但真实路径失败、测试与实现共享错误假设等 AI 常见盲点。

每项发现提供文件/行号、证据、影响、风险和最小修复方案。优先行为保持型优化；先新增/修正测试证明问题，再做最小改动。涉及公共 API/WS、数据库结构、E2EE、权限语义或用户可见行为变化时先请求确认。React 模块 public.ts、TypeScript、EntityId/TSID 精度、API client、TanStack Query/Zustand 和权限边界。

先在会话中输出基线和差距清单；不要自动创建 docs/retro 或重复报告。对范围内明确且行为保持的改进可以实施；完成后运行相关测试、静态检查和 diff review，报告改动前后证据与未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：插件、企业应用与集成治理后台（客户插件市场、OA 应用和外部集成控制台）。客户信息：[填写客户行业、用户角色、业务目标、关键流程、特殊业务规则、数据规模和验收指标]。本次范围：[填写具体端、模块、功能切片]。

任务：测试现有功能，独立验证旧 AI 模型生成的实现。

先核对当前仓库 HEAD、工作区状态、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 docs/api-contracts 与真实 API 契约、真实代码和测试。以当前模块 public.ts、实际路由、服务端授权和可执行证据为准，标记 CURRENT、TARGET、LOCKED、UNKNOWN、NOT_VERIFIED；不能把页面、API adapter 或文档存在等同于功能已端到端交付。

当前代码/测试定位锚点：src/modules/plugin_management/、enterprise_apps/、enterprise_access/、src/pages/mcp-governance/、src/pages/settings/SSOConfigPage.tsx；测试入口包括 plugin_management/api/plugins.test.ts、enterprise_apps/api/contracts.test.ts、secretOnetime.test.ts、enterprise_access/preset.test.ts、SSOConfigPage.test.tsx。核验插件授权、企业应用凭据、一次性密钥、SSO state/nonce 与 MCP grant 生命周期。

先不要修改业务实现。盘点该场景已有单元、集成、契约、E2E、平台/设备测试和 CI 门禁，建立“需求/不变量 → 测试资产或 TEST-ID → 命令 → 证据”矩阵。覆盖正常路径、权限拒绝、非法输入、边界值、重复请求、并发、超时、故障恢复、旧数据兼容和跨端行为。

针对 AI 生成代码特别检查 mock/sandbox 与真实路径不一致、数据库查询/写入字段遗漏、序列化遗漏、仅测 happy path、异常吞掉、重试重复副作用和测试 fixture 迎合实现。只新增有区分力的测试，不复制重复用例、不降低阈值、不扩大 skip。bun run test（必须 --isolate）、bun run check 和仓库现有 Playwright 配置；禁止改用 Vitest/Jest。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、真实命令、退出码、测试数量和证据位置。发现缺陷先提供复现和最小修复建议；未经授权不修改业务代码。不得把未执行或环境缺失标记为 PASS。
```

#### ECC-122 · AI 角色版本、能力策略与知识库发布治理

**预计执行时间（单选一种模式）：A 新增功能 120 分钟 · B 优化现有功能 90 分钟 · C 测试现有功能 60 分钟**

**场景：** AI Agent、角色模板版本、知识库策略与新手引导配置

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：AI 角色版本、能力策略与知识库发布治理。客户信息：[填写 AI 产品角色、管理者权限、目标助手、知识来源和验收指标]。本次范围：[填写角色模板、知识库、Onboarding 或 Agent 管理功能]。

任务：在现有 ai_agent 模块中新增一个可审计、可回滚的 AI 管理能力。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、docs/module_map.md、后端 /api/adm 契约、src/modules/ai_agent/public.ts、页面、API、权限路由和现有测试。先确认能力是否已存在，禁止重复造第二套角色/知识库 API 或绕过模块 public.ts。

明确区分旧版 role_id → prompt KV 兼容路径与版本化 AiRole 流程。版本化角色必须遵循 role_code、version、draft/published/archived、active_version、system_prompt、capabilities、knowledge_policy 的实际合同；save draft 不得等同 publish，未发布草稿不得悄悄影响已绑定 Agent。发布操作必须显式、权限受控，并按后端真实响应处理冲突、失败和重试。

能力策略只能使用已定义枚举：knowledge.mode off/on_demand/required，source all/faq/group_rule，max_context_bytes；group_reply.mode off/mention_only；proactive.mode off/welcome_only 与 daily_limit。知识库配置必须保留后端 8000 字节限制和整组拒绝语义；知识注入不得进入 E2EE 会话。Onboarding 配置要区分启用状态、欢迎 Agent、默认频道、欢迎模板和 LLM 开关，不得凭 UI 推断后端行为。

所有 EntityId/TSID 以 string 处理；保持 responseAdapter、query invalidation、RBAC、分页和旧接口兼容。先写失败测试，再按现有页面/模块结构实现最小差异。涉及 Prompt/知识数据权限、实际 LLM 行为、隐私或 E2EE 边界变化时先提出方案，不得把管理台配置保存成功宣传成模型回答已验收。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：AI 角色版本、能力策略与知识库发布治理。客户信息：[填写 AI 产品角色、管理者权限、目标助手、知识来源和验收指标]。本次范围：[填写角色模板、知识库、Onboarding 或 Agent 管理功能]。

任务：独立复审现有 AI Agent 管理实现，优先修复旧 AI 生成代码可能引入的状态和契约错误。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、后端 API 契约、src/modules/ai_agent/api/public.ts、AiRolesPage、KnowledgeConfigPage、OnboardingConfigPage、AiAgentListPage 及对应测试。建立改动前请求/响应、状态、权限和缓存基线。

重点检查：draft 与 publish 混为一谈；草稿保存错误推进 active_version；旧版 KV 与版本化角色 fallback 互相覆盖；角色删除/停用影响范围错误；角色 code/version/EntityId 精度漂移；knowledge_policy 未知枚举被默认放行；max_context_bytes 前端与后端限制不一致；知识库开关关闭后仍注入上下文；E2EE 会话接触知识库；React Query key/invalidation 漏掉版本或租户上下文；表单切换角色时脏状态串到下一条；错误提示泄漏 prompt 或敏感配置；权限只在 UI 隐藏而 API 调用未保护。

每项发现提供文件/行号、真实证据、影响、风险和最小修复。先补回归测试再做行为保持型修复；不得删除 legacy fallback、放宽后端校验、伪造模型输出或将草稿自动发布。只在批准范围内修改 ai_agent 模块及对应测试。

执行项目规定的 bun run test（必须 --isolate）和 bun run check；按需要补跑对应 Playwright/契约门禁。报告命令、退出码、测试数、改动前后差异和未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：AI 角色版本、能力策略与知识库发布治理。客户信息：[填写 AI 产品角色、管理者权限、目标助手、知识来源和验收指标]。本次范围：[填写角色模板、知识库、Onboarding 或 Agent 管理功能]。

任务：不修改业务实现，独立验证 AI Agent 管理端状态与后端合同。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、后端 API 契约、页面、API、权限、真实代码和测试，建立“业务不变量 → 测试文件 → 命令 → 证据”矩阵。至少覆盖：
- 版本化角色列表/详情、draft 保存、publish、active_version 更新、停用/启用和失败恢复。
- 保存草稿后已发布角色保持不变；发布失败不得假成功；重复提交与旧版本冲突按真实 API 合同处理。
- legacy role_id → prompt 数据可读写，fallback 不覆盖版本化数据。
- knowledge_policy 的所有合法/非法枚举、最大上下文字节数、关闭注入和 E2EE 禁止注入边界。
- Onboarding enabled、welcome_agent_uid、default_channels、welcome_template、welcome_llm_enabled 的读写与权限。
- TSID 大整数精度、API payload 校验、分页/搜索、query invalidation、加载/空态/错误态和 RBAC 拒绝。

优先检查 src/modules/ai_agent/api/public.test.ts、AiRolesPage.test.tsx、KnowledgeConfigPage.test.tsx、OnboardingConfigPage.test.tsx、AiAgentListPage.test.tsx。执行 bun run test（必须 --isolate）和 bun run check；真实后端或模型联调未执行时标记 BLOCKED/NOT RUN，不得以 mock 结果替代。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、命令、退出码、测试数量和证据位置；不得将“配置保存成功”写成“模型回答质量通过”。
```

#### ECC-123 · 客服坐席开通、扫码登录与失权恢复治理

**预计执行时间（单选一种模式）：A 新增功能 120 分钟 · B 优化现有功能 90 分钟 · C 测试现有功能 60 分钟**

**场景：** 客服坐席开通、独立身份域、二维码登录、会话撤销与工作台授权

**A · 新增功能 · `product-capability` + `orch-add-feature` + `react-patterns` + `tdd-workflow`**

```text
$product-capability $orch-add-feature $react-patterns $tdd-workflow
【全栈交付共同规则｜本段优先于下方场景专项描述】
本任务以完整业务功能为交付单位，不能缩减为当前仓库的单端任务。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；确定业务链路、三仓主责/配合范围及 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。先盘点复用能力，再形成业务流程、状态机、API/WS/数据契约（路径、认证授权、字段类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK）、数据归属、迁移兼容和失败恢复约定。按依赖顺序分别实施 Backend（Handler→Logic→DS→Repo）、Flutter（页面/状态/Repository/本地数据/编译及运行时 feature gate）、Admin（React 模块/public.ts/EntityId/缓存/RBAC）；只改需要变更的仓库，但必须评估所有实际消费者。完成提供方与消费方契约核对、真实前后端联调、异常/权限/重复请求/超时/恢复验证及跨端回归。各端独立编译或 Mock 通过不等于功能完成；交付需求-实现-测试映射、改动仓库与文件、契约/迁移说明、真实命令和退出码、联调证据、风险及未验证项。原场景专项检查是补充，不得缩窄以上全栈范围。


业务场景：客服坐席开通、扫码登录与失权恢复治理。客户信息：[填写组织/工作区结构、客服管理员权限、坐席角色和验收指标]。本次范围：[填写 provisioning、QR login、seat API、工作台或授权恢复功能]。

任务：在现有 customer_service 模块中新增或扩展客服坐席管理能力。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、docs/module_map.md、后端冻结 API 契约、src/modules/customer_service、seat 子模块、页面和测试。严格区分 Admin 管理面与 Seat 坐席身份面：provisioning 走 /api/adm Admin Cookie；Seat API 使用独立 SeatApiClient 与内存 SeatTokenVault；禁止 Admin Cookie 自动兑换/复用为 tenant owner JWT，禁止 Seat client 调用非 allowlist 路径。

坐席开通必须显式绑定 organizationId、workspaceId、当前有效 Human member userId；TSID 全程 string。max_concurrent 必须为 1..20 整数。请求体不得擅自增加 business_identity_id；identity 由后端按 user_id 派生。重复提交必须按后端幂等合同处理，不得在前端重复创建身份或掩盖部分失败。写操作必须受 customer_service:write RBAC 保护。

二维码登录必须区分 qr_token 与一次性 session_token：qr_token 只用于展示/取消，session_token 仅按 SeatApiClient allowlist 进入 status/subscribe 查询；SSE 优先，失败后按既定 2 秒轮询 fallback；confirmed 只消费一次 JWT，JWT 只进入内存 vault，不写 localStorage/sessionStorage，不进入日志。expired/cancelled/unauthorized 必须清理监听、timer 和本地会话。

工作台收到 seat.changed revoked 或 401/403 时必须 fail-closed：撤销写入口、清会话或只读降级；网络重连和 SSE 恢复不能恢复授权，必须等待新的有效授权事实。先定义状态机、接口、权限和异常恢复，再写失败测试并实施最小差异。不得将真实 JWT、真实用户账号或生产坐席数据放入 fixture。
```

**B · 优化现有功能 / 新模型复审旧 AI 代码 · `brownfield-retrospective` + `react-patterns` + `react-testing` + `tdd-workflow` + `verification-loop`**

```text
$brownfield-retrospective $react-patterns $react-testing $tdd-workflow $verification-loop
【全栈优化共同规则｜本段优先于下方场景专项描述】
本任务以完整业务链路为审查单位，不能只检查当前仓库的单端代码。先核对 Backend、Flutter、Admin 三仓 main 的真实代码、文档、HEAD 与工作区；还原用户入口→前端状态→REST/WS→Backend Handler→Logic→DS→Repo→数据库→响应/事件→客户端状态的适用调用链，标记 CURRENT/TARGET/LOCKED/UNKNOWN/NOT_VERIFIED。建立改动前行为、接口/数据契约、权限、持久化、错误、性能和测试基线；识别根因所在仓库及所有消费者。优先补充能复现问题的测试，再实施最小行为保持修复；契约变化必须评估请求/响应字段、类型/可空性、错误码、枚举、分页、时间、ID、事件/ACK、迁移及旧版本兼容。按仓库职责协同修复 Backend、Flutter、Admin；未修改的消费端仍须做适用契约回归。完成真实联调、异常/权限/并发/重试/恢复验证和改动前后证据对比。不得以 UI 修饰、Mock 通过或单仓测试替代完整链路验收；原场景专项检查是补充，不得缩窄全栈范围。


业务场景：客服坐席开通、扫码登录与失权恢复治理。客户信息：[填写组织/工作区结构、客服管理员权限、坐席角色和验收指标]。本次范围：[填写 provisioning、QR login、seat API、工作台或授权恢复功能]。

任务：独立复审现有客服坐席实现，检查管理面/坐席身份域隔离、凭证生命周期和失权后写权限收口。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、后端冻结合同、provisioning.ts、qrLoginSession.ts、seatApiClient.ts、seatAuthGuard.ts、seatAuthStore.ts、SeatWorkspacePage 与现有测试。不得只根据页面状态或 mock 推断后端授权事实。

重点检查：Admin Cookie 与 Seat JWT 混用；/api/adm 与 /api/v1 路径边界漂移；organization/workspace/user scope 缺失；TSID 被 Number/parseInt 转换；max_concurrent 类型/范围错误；重复 provisioning 产生重复身份；QR token 与 session token 混淆；SSE/轮询重复消费 confirmed；session_token 泄漏到非 allowlist URL、日志或持久化；dispose/cancel 后异步回调复活；401/403 未清会话；seat.changed revoked 后重连、普通 updated 事件或页面刷新意外恢复写权限；授权状态与 UI composer/claim 按钮不一致。

每项发现给出文件/行号、可重复复现、影响、风险和最小修复。先写负例和状态机回归，再实施行为保持型改动。不得为修复 UI 问题放宽 SeatApiClient 路径 allowlist、持久化 JWT、绕过 RBAC 或让 reconnect 充当授权。不得在测试日志输出凭证。

执行 bun run test（必须 --isolate）和 bun run check；必要时跑相关 Playwright/契约门禁。报告真实命令、退出码、测试数量和未验证项。不 commit、不 push、不合并、不部署。
```

**C · 测试现有功能 · `test-collaboration` + `ai-regression-testing` + `react-testing` + `verification-loop`**

```text
$test-collaboration $ai-regression-testing $react-testing $verification-loop
【测试模式选择｜必须先确定一种模式，不能混为一谈】
测试模式：[前后端联调测试 / 仅前端测试 / 仅后端测试]。若输入未指定，先询问这一项，不得自行猜测。
- 前后端联调测试：适用于真实 API/WS、数据库和客户端完整业务流程验收。输入需有 Backend 与客户端版本/地址、契约、隔离账号/合成数据、环境及断言。必须验证真实请求响应、认证授权、持久化、客户端状态、事件/ACK（适用时）、异常和恢复；Mock 不能代替真实联调。交付版本/环境清单、契约对照、脱敏请求响应、数据与 UI 证据、逐项结果。验收以真实端到端链路通过为准。
- 仅前端测试：适用于后端不可用或不在范围内的 Flutter/Admin 页面、组件、状态、本地数据和 API 适配测试。输入需有前端仓库/平台、功能范围、真实 API/WS 契约、Mock/Fixture、设备/浏览器及预期交互。Mock 必须忠实契约；覆盖加载/成功/空/错误/超时/重试/权限、并发/重复提交/生命周期和本地状态。交付测试矩阵、Mock 对照、命令/退出码、报告/截图及待联调事项。验收只证明前端行为；后端及真实网络标记 NOT VERIFIED。
- 仅后端测试：适用于 API/WS、业务逻辑、数据库、事务、迁移、权限、安全、幂等/并发/故障恢复测试。输入需有 Backend 版本、契约、隔离数据库/环境、合成数据、角色权限矩阵及业务断言。覆盖真实路由与分层调用、正反边界、持久化、错误码、兼容和 Action/ACK（适用时）；Mock Repo 不得冒充数据库集成。交付调用链/测试资产矩阵、契约与数据库证据、命令/退出码及消费者风险。验收只证明后端范围；客户端联调标记 NOT VERIFIED。
三种模式均默认只测试、不修改业务实现；先复用测试资产，禁止删断言、扩大 skip、降低阈值或伪造 PASS。逐项报告 PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE；缺环境、设备或外部依赖必须如实标记。


业务场景：客服坐席开通、扫码登录与失权恢复治理。客户信息：[填写组织/工作区结构、客服管理员权限、坐席角色和验收指标]。本次范围：[填写 provisioning、QR login、seat API、工作台或授权恢复功能]。

任务：不修改业务实现，独立验证坐席 provisioning、登录、凭证和撤权状态机。

先核对当前 HEAD、工作树、AGENTS.md/CLAUDE.md、后端冻结合同、真实 API/状态机/测试，建立“安全不变量 → 测试资产 → 命令 → 证据”矩阵。至少覆盖：
- 无 customer_service:write 权限不得执行 provisioning/widget 写操作；Admin 面不得调用 Seat API。
- organization/workspace/member scope 必须匹配；非 active member、空 ID、非整数或超出 1..20 的 max_concurrent 拒绝。
- provisioning 重放幂等；响应缺字段/错误形状不得伪造成功；TSID 不丢精度。
- QR create、waiting、scanned、confirmed、expired、cancelled、401 的状态转换；confirmed 只回调一次。
- SSE 正常、断流、非法帧、HTTP 错误、轮询 fallback、超时、cancel/dispose；过期异步响应不得复活 session。
- session_token 只出现在允许的 status/subscribe URL；JWT 只在内存 vault；日志、错误和 storage 不得泄漏凭证。
- 401/403、seat.changed revoked、撤权后断线重连和页面重挂载：写入口保持关闭，claim/composer 不复活；只有新的有效授权事实才能恢复。
- 工作台组织/工作区切换、会话 claim、发送权限与 SSE 事件顺序一致。

优先检查 provisioning.test.ts、CsProvisioningWizardPage.test.tsx、qrLoginSession.test.ts、seatApiClient.test.ts、seatAuthStore.test.ts、SeatWorkspacePage.revocation.test.tsx、workbenchApi.test.ts 和相关 RBAC tests。执行 bun run test（必须 --isolate）及 bun run check；真实后端、浏览器/多端或外部 QR 扫码未执行时标记 BLOCKED/NOT RUN。

逐项报告 PASS/FAIL/BLOCKED/NOT RUN、命令、退出码、测试数和证据位置。不得把合成 token 的测试说成真实账号验收。
```

## 维护说明

- 本文只维护本仓库职责范围内的提示词；跨仓案例的统一索引位于 [imboy 后端主仓 docs/prompts/README.md](https://github.com/imboy-pub/imboy/blob/main/docs/prompts/README.md)。
- 修改案例时保持 ECC 编号不变；新增案例先在后端主仓索引登记编号和归属，避免重复。
- Skill 名称必须与 ECC `skills/<name>/SKILL.md` 中的目录名一致；ECC 升级后应重新核对可用性。
- 提示词是任务入口，不是执行结果或质量证明；验收以真实代码、测试和 CI 证据为准。
