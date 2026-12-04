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

## 维护规则

根目录白名单由 `scripts/check_script_layout.py` 检查，并已接入 Admin CI。新增根目录脚本必须同时说明用途并更新白名单；优先将新内部工具放入有明确职责的子目录。


新增脚本前先检查 `package.json` 是否已有等价命令，并搜索 CI、Docker、文档和其他脚本的调用方。脚本应有单一明确职责、可理解的退出码和安全说明。脚本测试放在 `scripts/test/` 或现有测试体系中；业务端到端测试放在 `tests/e2e/`。

详细约束见 [scripts/AGENTS.md](./AGENTS.md)。