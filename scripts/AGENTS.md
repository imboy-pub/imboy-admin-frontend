# Admin scripts 工程约束

本文件适用于 `scripts/**`。仓库级规则仍以根目录 `AGENTS.md` 为准。

## 目录职责

- `scripts/`：被开发者、CI 或运维人员直接调用的工具入口。
- `scripts/test/`：脚本自身的单元/回归测试，不放业务 E2E。
- 当前仍有 `scripts/test_*.py` 和 `scripts/*.test.ts` 位于根目录，并被既有 Python/Bun 测试发现规则使用；不要在本轮仅为目录整洁而移动。若后续迁入 `scripts/test/`，必须先更新并验证 Python unittest、Bun test、CI workflow 和所有直接路径引用。
- `tests/e2e/`：浏览器和真实业务流程验收。
- `package.json`：常用开发、构建、检查和测试命令的权威入口。

不要为了目录形式统一而机械搬迁。移动前必须列出 package.json、workflow、Dockerfile、测试、文档、动态导入和人工 runbook 中的所有调用方。

## 安全等级

| 等级 | 行为 | 例子 |
|---|---|---|
| READ_ONLY | 只读取仓库或远端状态 | 静态检查、用例列表 |
| LOCAL_WRITE | 写本地临时文件/构建产物 | build、license 生成 |
| ISOLATED_BACKEND_WRITE | 写隔离测试后端/数据库 | E2E seed、J02 run |
| REMOTE_WRITE | 修改远端服务或共享资源 | 后端 readiness 写探测 |
| PRODUCTION_RISK | 可能访问生产服务或真实数据 | prod E2E、生产健康检查 |

脚本头注释和 README 必须说明非只读行为。未确认目标环境隔离前，不得执行 ISOLATED_BACKEND_WRITE、REMOTE_WRITE 或 PRODUCTION_RISK 工具。

## 必须保护的入口

- `bun run check`、`bun test --isolate`、`bun run build` 是常规本地质量入口。
- `test:e2e:prod`、`test:e2e:customer-service:real`、`test:e2e:j02:run` 必须显式选择，不得并入默认 `check`。
- `check_admin_role_backend_readiness.sh` 会发送 POST/PUT 请求，包含管理员/角色创建和权限修改探测，禁止将其描述为只读预检。
- `e2e-backend.mts db/start/seed` 可能创建数据库、启动节点或写入种子。
- `j02-acceptance.mjs run` 是真实执行阶段；plan/preflight 不能代替 run 的验收证据。

## 编写与迁移

- 使用严格 Shell 模式，检查参数、失败退出码和超时。
- 路径解析不得依赖调用者当前目录，或必须明确要求从仓库根目录运行。
- 对写操作提供隔离环境说明、可重复执行策略和清理方式。
- 不输出 Cookie、密码、Token、连接串或真实用户数据。
- 不复制已有脚本逻辑；优先复用现有 package 命令和共享模块。
- 移动脚本时同一 PR 更新所有调用方和文档；公开命令需要兼容时保留薄 wrapper。
- 不因静态搜索无调用就删除人工运维/验收工具；先核对外部 runbook 和发布流程。

## 验收

按改动范围执行：

```bash
bun run check
bun test --isolate
bun run build
python3 -B -m unittest discover -s scripts -p 'test_*.py' -v
git diff --check
```

需要真实后端、浏览器、容器或生产环境的测试必须单独说明前置条件和执行状态。报告严格区分 PASS、FAIL、BLOCKED、SKIP、NOT_RUN；不得降低断言或把未执行写成通过。