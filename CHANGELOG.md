# Changelog

本文件记录 imboyadmin（IMBoy 管理后台）对外发布的版本变更。
格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

> 版本号以本仓 `package.json` 为权威。1.0.0 起的 workspace 层版本以 imboy 仓根目录 `VERSION` 文件为权威（见 imboy `CHANGELOG.md` 头部声明）。
> 历史版本线曾于 2026-04 定格 `1.0.0-rc.1`，2026-07 起回退重排为 `1.0.0-alpha.N` 序列（alpha.13 → alpha.15 → alpha.16，无 alpha.14）。
> 本文件于 2026-09-29 首次建立（W3-A06 缺口修复），`1.0.0-alpha.16` 及之前版本节由 git 历史归纳补录。

---

## [Unreleased]

> **完整变更范围 / Full change range**：`ba79116c40892d94e242666017b9d76cec229529..f212e9c2f85c13682f161354345c96385188fd78`。
> 72 个提交（52 非合并、20 合并），105 个净变更路径（新增 35、修改 67、删除 3、重命名 0）。
> See the [complete commit and file inventory](docs/engineering/changelog-alpha20-unreleased-audit.md) for all 72 commits and 105 net paths; the entries below are a reader-facing summary, not a release.

### Added

- **企业公告 / Enterprise announcements**：在集成系统的组织绑定详情中配置允许的公告目标；保留跨页选择，遇到配置冲突时提示重新加载。（`2e654ec`）
  Configure allowed announcement targets from a system's organization binding, retain selections across pages, and reload when the configuration has changed.
- **频道订单 / Channel orders**：付费频道详情新增分页订单列表，具备退款权限的管理员可以为符合条件的订单提交退款并填写原因。（`0468b7e`、`d2f67dd`）
  Paid channel details now show paginated orders. Administrators with refund permission can submit eligible refunds with a reason.

### Changed

- **企业集成绑定 / Integration bindings**：明确绑定的启停、解绑和有效期只影响组织目标与业务映射；系统访问凭据在集成系统中单独管理。（`3d264e3`）
  Binding status, removal, and expiration now clearly apply to organization targets and mappings. System credentials are managed separately.
- **工程检查 / Engineering checks**：Admin CI 增加模块边界、变更文件行数和测试改动审批检查，并生成绑定后端与 Admin 提交的契约兼容记录。（`7d9c7b3`、`01a46b1`、`2f0537f`、`3ac27ee`）
  Admin CI now checks module boundaries, changed-file size, and approvals for test changes, and records contract compatibility for the exact Backend and Admin commits.
- **依赖 / Dependencies**：更新 Vite、Axios、TanStack Query、Playwright 及传递依赖锁。（`bd3696e`、`96b4e96`、`02a3995`）
  Updated Vite, Axios, TanStack Query, Playwright, and locked transitive dependencies.
- **持续集成与回归 / CI and regressions**：对齐 GitCode/AtomGit 的检查与审批工作流，增加业务流清单检查，补齐企业应用治理的回归用例。（`2a16c97`、`3e0a583`、`7d546e8`、`c18e570`、`812bdc9`）
  Aligned GitCode and AtomGit check and approval workflows, added business-flow manifest checks, and extended enterprise-app governance regression coverage.

### Fixed

- **客服挂件历史 / Widget history**：读取失败不推进历史游标；重连后从最后确认的位置补读，首次历史读取失败也不会直接跳到错误页。（`b6ec754`）
  Failed history reads no longer advance the cursor. The widget resumes from the last confirmed position after reconnecting and does not show a fatal screen for an initial history-read failure.
- **管理操作确认 / Admin confirmations**：停用管理员和删除反馈的确认框明确显示对象与后果；提交中防止重复确认，失败时保留窗口供重试。（`c0ab80d`、`f6915e3`）
  Disabling an administrator or deleting feedback now shows the target and consequence, prevents duplicate submissions, and keeps the dialog open on failure.
- **用户列表 / User list**：切换排序时回到第一页，避免在新排序下沿用旧页码。（`54883e1`）
  Changing the sort returns the user list to the first page.

### Removed

- **旧应用凭据入口 / Legacy application credentials**：企业应用详情不再提供旧的签发、轮换或撤销入口；系统凭据仍在「集成系统」管理，历史审计记录仍可读。（`3c0dd1c`）
  Enterprise app details no longer offer legacy credential issuance, rotation, or revocation. System credential management and historical audit records remain available.

---

## [1.0.0-alpha.20] - 2026-12-07

### Added

- 企业集成绑定详情支持一次性密钥展示：从通知链接携带 reveal 参数进入时，渲染单次展示面板并按绑定治理策略控制可见性。

### Changed

- 布局侧栏契约快照对齐后端最新菜单结构。
- CI 严格跨仓校验收窄至 7 测试门范围，补充 knip 6.48 依赖卫生条目。
- 企业集成 e2e11 绑定治理链路补齐组件级与端到端测试覆盖（含 S3b 展示链与 SPA 重挂载探针）。

### Fixed

- 企业集成绑定创建对话框异常关闭时以对话框存活守卫限定重试循环，不再陷入无限重试。

---

## [1.0.0-alpha.19] - 2026-11-24

### Added

- 账号注销申请列表新增处理进度和结果说明，用户详情展示已校验的地区信息。

### Fixed

- 管理员登录、退出与会话确认按序处理，旧会话的迟到响应不会恢复已终止会话或覆盖当前缓存。
- 客服坐席重连时关闭旧事件流，忽略迟到事件，避免旧连接更新当前状态。
- 管理员角色等级按数值降序排列。

### Changed

- 更新 Vite、Axios、TanStack Query 等依赖，CI 增加 Semgrep 和 Trivy 安全扫描。

---

## [1.0.0-alpha.18] - 2026-11-06

### Added

**客服坐席与挂件 / Customer Service**
- Seat/Widget 附件切换 C04 direct-v1 直传协议（`s3_put` descriptor 分流），坐席头像经直传发布
- 快捷回复全前端补齐并响应合同对齐（#86）；附件白名单同步常见类型
- 客服统计窗口支持 natural-day + 显式时区选择与回显校验（D03）；seat/widget createdAt 统一经共享 RFC3339 时间戳解析投影
- 挂件：确认附件以 journal asset ID 恢复（#85）；`public_widget_id` 形态校验对齐 seed/DB 事实
- 附件派发意图（dispatch intent）跨浏览器恢复持久化

### Changed

**时区修复 / Timezone**
- V1.1 时区修复批次贯穿 admin：moderation 日期筛选保留浏览器 IANA 时区；凭证时钟与 ID 投影修复
- 审计面：畸形日期筛选按无界处理，日期范围按全天查询

**依赖与工具链 / Dependencies**
- TypeScript 6.0.3 → 7.0.2（TS6 side-car 保留 lint 工具链）；React/ReactDOM、Vite 8.3.5、axios 1.21.0、TanStack Query 5.105、Radix UI、zustand、lucide-react、knip 等批量升级
- CI：跨仓合同任务要求后端源码就绪（#87）；DCO 豁免 dependabot；e2e 声明所用系统二进制

### Fixed

- S3 上传描述符保留与校验；quick reply 响应合同对齐（#86）
- W6-02 附件生命周期 v5 真浏览器 e2e：strict-mode/checkpoint 竞态修复并冻结检查点窗口

---

## [1.0.0-alpha.17] - 2026-10-22

### Added

**企业组织治理 / Organization**
- 待激活 Owner 治理面：V2 双模式建企对话框 + 治理面板挂载（GZAPP-06 / GZAPP-08），Admin 侧项目功能按特性键同键保护（GZAPP-C2）
- 企业域管理体验三连：ENT-ADM-01 成员/部门复合筛选·搜索定位·左树右详情；ENT-ADM-02 抽象 `EntityManageListPageLayout` 治理列表骨架并迁移群标签/相册/投票/频道四族页面；ENT-FND-01 列持久化 hook + EntityDrawer 分区/关系 Drawer
- 组织页客服事实投影（CS-ADM-01）与客服运营统计视图（CS-ADM-02，平台治理面五指标现算投影）
- 组织默认工作台以服务端投影 `is_default` 为真源；Owner 转移与创建邀请改为用户搜索选择

**客服坐席工作台 / Customer Service (Web Seat)**
- `/customer-service` 改造为坐席分页列表（跨企业/单企业两视图），新增任务驱动的客服工作台首页
- 客户上下文面板（CS-BE-03 白名单投影消费）、Seat 队列 triage（preview 摘要与等待时长）、Web Seat 单文件发送（presign→PUT→confirm）、Seat presence 诚实在线与未读 ACK（CS-WEB-05）
- 坐席登录二维码可扫描渲染修正

**客服挂件 / CS Widget**
- Web 挂件独立构建（widget / widget-loader 双 mode）+ 管理端安装页（CSW-01）
- 挂件聊天 UI 现代化翻新 + 附件选择白名单过滤；无坐席留言状态（queued 且无 online 坐席时显示可留言提示，CP-CON-04）；历史附件投影与图片体验（刷新/SSE 后附件不再消失）
- 不可变发布产物 + manifest/checksum/health 校验 + 静态 runtime 镜像（CSD-IMG-01）

**治理与合规**
- Application governance 接线 + push-token 明文展示修复（FULL-04）；策略页支持 `storage_mode=disabled`（E2EE 整档关闭）；能力配置页合并为单一「加密档位」选择并入真源；网站接入记录行内编辑（PUT 更新弹窗）

### Changed
- 许可证由 ESL（Elastic）切换为 **BSL 1.1**（761bf39）
- A3 侧边栏 IA：9 叶企业域菜单 + 查询条 active 匹配；企业菜单入口 preset/组织筛选传递（服务端强制重验）
- i18n 最小键机制落基建，企业域文案全面入键（ENT-UX-01）；44px 触达基线达标；纯术语文案位直接消费术语键

### Fixed
- App Shell 固定外壳：侧边栏与内容区独立滚动，修长列表页整页滚动
- 挂件 loader 首开时序缺陷：frame 未就绪不投递 panel 消息；`INEFFECTIVE_DYNAMIC_IMPORT` 警告清零（静态消费改深路径导入）

### CI / 测试
- 客服域真实链 E2E 套件两批（P1-E2E-01 四域跨域真实链 + P2-E2E-01 A02-A05 与幂等夹具）；hosted Widget 真实四域浏览器 E2E 入仓（CP-ASSET-02）
- 跨仓 Widget 资产配对门：后端常量与 Admin manifest 输出名互验（CP-ASSET-04），并接入 CI（W2-C03）
- 独立后端编排器 + 默认套件范围修正 + SMS fake/冷启动修复，E2E 免后端手工准备（W2-A05）

---

## [1.0.0-alpha.16] - 2026-08-29

### Added
- 产品体验页（ProductExperiencePage）+ workspace/project 管理（T11/T11b）；项目治理只读面板接入 ProjectDetailPage（ZC-07）
- Bot 运营管理页（列表/详情抽屉/停用/启用）+ AI 助手支付授权补全
- 白标品牌配置接入运行时消费链（标题/logo/主色/合法链接）

### Fixed
- 安全：密码预哈希 md5hex 回退（对齐旧后端）+ 解密断言契约测试；Nginx 安全头；频道消息图片改为点击后加载，收口追踪像素暴露面
- 迁移 Node.js crypto → Web Crypto API；package.json 补声明 js-md5（回退重新启用后漏声明）
- admin 镜像 API 地址运行时注入（Dockerfile 占位符 + entrypoint sed 替换）；Nginx 静态资源 location 重复声明安全头
- a11y：tabs 方向键导航 + roving tabindex + aria 关联
- 测试稳定性：跨测试文件污染致全量 `bun test` 无限拖死；ChannelDetailPage 并行权限误拒
- 支付语义对齐：`payment_tx_status=5` 退款中补齐、钱包/充值订单枚举对齐后端权威值域（ManagedMessage.server_ts 类型同步修正）

### Docs
- auto_test 批次 41/42 全量重跑闭环（72 页 0 异常）；钱包流水 type 注释对齐后端完整值域

---

## [1.0.0-alpha.15] - 2026-07-19

### Added
- SSO 配置页适配脱敏契约与 OIDC 字段（P0-C C3a）

### Fixed
- 动态详情 6 位微秒 RFC3339 时间戳解析（Invalid Date）；SSO 保存后缓存刷新；EntityDrawer 无障碍模态

### Changed
- 依赖治理：vite 7→8.x、@tanstack/react-table 8→9 等一批 dependabot 升级；CI 测试隔离与生产 E2E 门

---

## [1.0.0-alpha.13] - 2026-07-11

### Added
- 治理能力补全（GAP-01~04 与后续）：内容审核、用户设备管理（列表/单踢/全部下线）、审计日志操作 Tab 与日期过滤、SSO 外部认证配置页
- License 管理、提现审批、财务报表后台；财务运营页接入退款与钱包冻结/解冻；用户数达授权配额 80% 升级预警 banner
- MCP 治理页（骨架 → 真实 `/api/adm/mcp/*` 接口）；插件管理（安装/健康/详情/强制卸载 UI）；角色停用/删除、反馈标记完结入口
- Select 组件 + DataTable focus ring + DESIGN.md；全量迁移 34 个页面原生 `<select>` → Select 组件

### Changed
- API 调用全量迁移 `/api/adm` 前缀（双路径兼容过渡）；侧边栏 schema 化；30+ 页面 UI/UX 治理补全；频道治理 5 子页分页迁移 `useListQueryState`

---

## [1.0.0-rc.1] - 2026-04-10

首个功能完整的候选版本。

### Added
- 核心框架与 API 层、UI 组件库与业务页面（用户/群组/消息治理等基础域）
- 设置管理、公告、分析、E2E 测试基建；系统健康监控页
- TSID 编码 ID 全仓适配：BigInt 处理与类型更新，64 位 ID 统一以 string 传输避免精度丢失

---

## 历史版本对照

| package.json 版本 | 版本节点提交 | 日期 |
|---|---|---|
| 0.0.0（项目初始化） | `de7fa17` | 2026-03-13 |
| 1.0.0-rc.1 | `a4cc248` | 2026-04-10 |
| 1.0.0-alpha.13 | `e41e1fb` | 2026-07-11 |
| 1.0.0-alpha.15 | `703de57` | 2026-07-19 |
| 1.0.0-alpha.16 | `332d4b6` | 2026-08-29 |
| 1.0.0-alpha.17 | `2b1a7c9` | 2026-10-22 |
| 1.0.0-alpha.18 | `ca3887d` | 2026-11-06 |
