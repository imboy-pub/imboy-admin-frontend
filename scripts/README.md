# Admin scripts

本目录存放管理后台的构建、检查、验收和运维辅助工具。常用命令以仓库根目录的 `package.json` 为准；本文说明脚本边界，不重复列出全部命令。

## 按用途查找

| 用途 | 入口示例 | 说明 |
|---|---|---|
| 构建与产物 | `verify-admin-build.mts`、`widget-manifest.mts`、`widget-verify.mts` | 构建/校验 Admin 与 Widget 交付物 |
| 依赖与安全 | `install_gitleaks.sh`、`check_gitleaks_result.py`、`collect_trivy_provenance.py` | CI 安全工具；安装器会访问网络 |
| 后端联调 | `check_*_backend_readiness.sh`、`e2e-backend.mts` | 可能访问并修改后端数据，必须使用隔离环境 |
| 专项验收 | `j02-acceptance.mjs`、`w602-admin-acceptance-run.sh` | 按 plan / preflight / run 阶段执行；run 不是只读操作 |
| Widget | `check-widget-asset-pairing.mts`、`widget-manifest.mts` | 校验 Widget 与配套资产 |
| 测试 | `scripts/test/` | 脚本自身的回归测试，不是业务 E2E |

## 常用命令

从仓库根目录运行：

```bash
python3 scripts/check_script_layout.py
bun run check
bun test --isolate
bun run build
bun run test:e2e:list
```

`bun run test:e2e:prod`、`bun run test:e2e:customer-service:real`、`bun run test:e2e:j02:run` 不属于普通本地检查。它们可能访问真实后端或写入数据；运行前必须确认目标地址、账号、数据库隔离和清理策略。

## 安全边界

- `check_admin_role_backend_readiness.sh` 会发送 POST/PUT 请求，其中包含创建管理员、创建角色和修改角色权限的探测请求。它**不是只读检查**，不得对生产或共享环境运行。
- `e2e-backend.mts` 的 `db`、`start`、`seed` 子命令可能创建数据库、启动服务或写入种子数据。
- `j02-acceptance.mjs run` 执行真实验收，不等同于 plan 或 preflight。
- `install_gitleaks.sh` 会下载工具；`check_docker_images.sh` 会构建/启动容器。按需执行，不放入无条件的快速测试入口。
- 不在脚本、示例或日志中写入真实 Cookie、密码、Token 或生产连接串。

### Admin 本地 E2E 隔离后端

先准备专属 Compose 项目，按后端工程守则通过资源隔离预检。PG 和 Garage
均用本轮创建的卷，使用互不重复的非保留宿主端口，仅绑定 `127.0.0.1`，
两个容器都必须有健康检查及同一 `org.imboy.test-owner` 标签（本轮随机十六进制 ID）。
脚本按不可变容器 ID、归属、实际端口和 PG 实例身份复核，不回落到共享 PG 或 Garage。

- 提供 `E2E_RESOURCE_PROJECT`、`E2E_RESOURCE_OWNER`、`E2E_PG_CONTAINER_ID`、
  `E2E_GARAGE_CONTAINER_ID` 及从本轮容器核验出的 `E2E_PG_SYSTEM_ID`。
- 指定 `E2E_PGPORT`、`E2E_GARAGE_PORT`、`E2E_HTTP_PORT` 和测试用
  `E2E_PGUSER`、`E2E_PGPASSWORD`、`E2E_GARAGE_BUCKET`、
  `E2E_GARAGE_ACCESS_KEY`、`E2E_GARAGE_SECRET_KEY`。不写进仓库或日志。
- `E2E_DB` 和 `E2E_NODE_NAME` 以 `prodready_` 开头，以 `_<owner前八位>` 结尾。
  `E2E_BACKEND_DIR` 指向独占、已构建且没有 `.env` 或 `.env.local` 的后端目录。
  `E2E_JOURNAL_DIR` 必须是实际 release 配置内的私有绝对路径，目录权限 0700，
  名称同样带本轮 owner 后缀。release 的 `listen_ip` 必须是 `{127,0,0,1}`。
  依赖、编译戳、BEAM 和 release 使用该独占目录，不复用共享可写树。
- 单独准备本轮 EPMD：拥有后缀的绝对目录 `E2E_EPMD_DIR`（0700）作为前台 EPMD 的工作目录，
  使用仅 loopback 的独占 `E2E_EPMD_PORT` 与该进程的 `E2E_EPMD_PID`；不得使用默认 4369。
  启停与就绪均会交叉核验进程、目录和实际监听；编排器不会启动、关闭或接管其他 EPMD。
- 依次运行 `bun scripts/e2e-backend.mts db`、`start`、`seed`、`seed-data`。
  `start` 和种子写入要求本轮节点的真实 `/healthz` HTTP 200、数据库、TSID 和运行态均就绪，
  不把 503 当成功。启动前原子独占工作树归属记录，启动异常时保留记录供核实。
  `seed`、`seed-data` 和 `stop` 必须沿用启动时的完整拓扑、目录与 Garage bucket。
  仅用 `stop` 停有归属记录且 vm.args 身份匹配的节点。
  双真机需要另行核对独占网络和资源，本地环回运行不代替真机验收。

离线回归：`bun run test:e2e:backend-guard`。

## 维护规则

根目录白名单由 `scripts/check_script_layout.py` 检查，并已接入 Admin CI。新增根目录脚本必须同时说明用途并更新白名单；优先将新内部工具放入有明确职责的子目录。


新增脚本前先检查 `package.json` 是否已有等价命令，并搜索 CI、Docker、文档和其他脚本的调用方。脚本应有单一明确职责、可理解的退出码和安全说明。脚本测试放在 `scripts/test/` 或现有测试体系中；业务端到端测试放在 `tests/e2e/`。

详细约束见 [scripts/AGENTS.md](./AGENTS.md)。