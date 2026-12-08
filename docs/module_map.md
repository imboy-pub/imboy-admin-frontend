# Admin Frontend Module Map

> Date: 2026-08, updated 2026-12 (#177 边界门禁落地：公共面以 manifest 为准，本文同步实测结构)
> Scope: admin React app domain modules, public barrels, and extension-point boundaries

## Hard Rules

- Pages, API, hooks, schemas, and feature routes for one domain should live under the same module.
- Cross-module imports must target a **declared public entrypoint** of the target module (`index.ts`, `public.ts`, `api/index.ts`, `api/public.ts`, or an explicitly listed file).
- Same-module internal imports are unrestricted; shared layers outside modules (`src/components`, `src/services`, `src/lib`, `src/hooks`, `src/pages`, ...) are allowed.
- Extension registries are narrow and in-repo only; they are for high-change dashboard/report panels, not for core auth, routing, or admin consistency flows.

## Enforcement (#177)

| Item | Detail |
|---|---|
| Gate command | `bun run check:module-boundary` (also part of `bun run check` and CI `quality.yml`) |
| Gate tests | `bun run test:module-boundary` (negative tests: static / dynamic / re-export / path alias / same-module) |
| Rule source | `scripts/module-boundary/manifest.json` — modules, public entrypoints, shared surfaces, precise exceptions, frozen baseline |
| Scanner | `scripts/module-boundary/audit.mts` — TypeScript Compiler API (`ts.createSourceFile` + `ts.resolveModuleName`), so `@/` aliases and relative `../` paths resolve through the same tsc semantics |
| Behavior | New cross-module deep import → FAIL；undeclared module → FAIL；declared entrypoint missing → FAIL；internal specifier unresolvable → FAIL；stale exception / stale baseline → FAIL |

Scanner environment note: the repo's root `typescript` is `7.0.2` (native compiler, no JS API). The auditor therefore imports the `typescript6` alias (`typescript@6.0.3`, wired by `scripts/ts6-sidecar.sh`). Do not "simplify" this import.

## Domain Modules

Modules with a public barrel (the ownership boundary):

| Domain | Module | Declared public entrypoints | Notes |
|---|---|---|---|
| AI agent | `src/modules/ai_agent` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Bots | `src/modules/bots` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Channels | `src/modules/channels` | `api/index.ts`, `api/public.ts` | 无根 barrel；页面仍在 `src/pages/channels`，只暴露 api 子面 |
| Customer service | `src/modules/customer_service` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | `seat/` 子树属坐席独立构建，页面本体不进公共面 |
| Enterprise apps | `src/modules/enterprise_apps` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | `public.ts` 额外出站 `SecretOncePanel`（跨模块共享组件） |
| Enterprise business | `src/modules/enterprise_business` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Enterprise integration | `src/modules/enterprise_integration` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Finance | `src/modules/finance` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Groups | `src/modules/groups` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Identity | `src/modules/identity` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Messages | `src/modules/messages` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Moments | `src/modules/moments` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Ops & governance | `src/modules/ops_governance` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |
| Organization | `src/modules/organization` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | `api/public.ts` 出站 `OrganizationMemberRow`（客服开通向导消费） |
| Plugin management | `src/modules/plugin_management` | `index.ts` | 无 api 子 barrel，页面经 `index.ts` 出站 |
| Social graph | `src/modules/social_graph` | `index.ts`, `public.ts`, `api/index.ts`, `api/public.ts` | |

Extension-point modules (registry/contracts only, no root barrel):

| Domain | Module | Declared public entrypoints |
|---|---|---|
| Dashboard panels | `src/modules/dashboard` | `contracts/dashboardPanelExtension.ts`, `registry/dashboardPanelRegistry.ts` |
| Report panels | `src/modules/reports` | `contracts/reportPanelExtension.ts`, `registry/reportPanelRegistry.ts` |

Barrel-less helper modules (consumed as a single file):

| Domain | Module | Declared public entrypoints |
|---|---|---|
| AI agent hub | `src/modules/agent-hub` | `api.ts`（`pages/ai-hub` 的适配层） |
| Enterprise access | `src/modules/enterprise_access` | `preset.ts`, `hooks.ts`（企业菜单预设与组织过滤） |

## Reviewable Exceptions

Cross-module implementation dependencies that are deliberately kept (full rationale in `scripts/module-boundary/manifest.json` → `exceptions`):

| Importer | Target | Why |
|---|---|---|
| `src/modules/enterprise_integration/api/secretOnetime.ts` | `@/modules/enterprise_apps/api/secretOnetime` | 复用同一份一次性明文内存仓（windowId 语义同源），且被 `enterprise_integration/wiring.test.ts` 按 specifier 钉住 |
| `src/seat/seatMain.tsx` | `@/modules/customer_service/seat/workbench/SeatWorkspacePage` | `src/seat` 是 seat 独立构建根，直连模块内 seat 页面本体属预期 |

## Migration Note

The modular migration outlined in the original 2026-03-15 plan is complete:

- Domain logic lives under `src/modules/<domain>/` and is imported through its declared public entrypoints.
- The former `src/services/api/*.ts` compatibility adapters for domain concerns (e.g. `auth.ts`, `users.ts`, `roles.ts`, `reports.ts`, `feedback.ts`, `versions.ts`, `ddl.ts`) have been removed; their capabilities moved into the corresponding modules.
- `src/services/api/` now holds only the shared HTTP client and cross-domain services.
- `src/core` and `src/app` (proposed in the original plan) were not adopted; app composition and route wiring live in `src/App.tsx` (entry `src/main.tsx`) instead.
