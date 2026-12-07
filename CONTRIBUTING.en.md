# Contributing

> **Last updated**: 2026-12-07
>
> **Languages**: [简体中文](./CONTRIBUTING.md)（authoritative） | English

## Development Environment

| Tool | Version | Notes |
|---|---|---|
| bun | **1.3.14** (CI-anchored, see `BUN_VERSION` in `.github/workflows/ci.yml`) | Package manager / test runner / script runtime; this repo does **not** use npm/yarn/pnpm |
| Node | not declared by the repo (no `engines` field in `package.json`) | No standalone requirement; Playwright uses its bundled runtime. If Node is installed locally, current LTS is recommended |
| Backend | local imboy backend, default `http://127.0.0.1:9800` | Most feature pages and E2E need a real backend |

```bash
bun install
bun run dev        # http://127.0.0.1:8082, /api/adm etc. proxied to local backend
```

## Command Quick Reference

<!-- AUTO-GENERATED: START (source: package.json scripts; full table in README.md) -->

| Command | Description |
|---|---|
| `bun run dev` | Dev server |
| `bun run build` | Production build (`tsc -b && vite build`) |
| `bun run build:widget` | Customer-service widget build (widget + widget-loader + seat + manifest) |
| `bun run test` | Unit tests (= `bun test --isolate`, **never run bare `bun test`**) |
| `bun run test:e2e` | Playwright end-to-end tests |
| `bun run lint` / `lint:fix` | ESLint check / auto-fix |
| `bun run typecheck` | TypeScript type check |
| `bun run deadcode` | knip dead-code detection |
| `bun run licenses:generate` / `licenses:check` | Third-party license inventory generation / sync check |
| `bun run check` | lint + typecheck + deadcode combined gate |

<!-- AUTO-GENERATED: END -->

Full command table (E2E config variants, widget verification): [README.md — Common Commands](./README.md).

## Testing Workflow

### Unit tests

```bash
bun run test
```

- Actually runs `bun test --isolate`. `--isolate` must be kept: by default bun shares one global object and module table across all test files, so cross-file mock/DOM leakage causes false "Found multiple elements" failures (verified: bare `bun test` has false reds, `--isolate` is all green).
- Unit tests scan `src/` only (`bunfig.toml` `[test] root`); Playwright specs live in `tests/e2e/` and never interfere.

### E2E (Playwright)

```bash
cp .env.e2e.example .env.e2e      # fill in local backend credentials (.env.e2e is gitignored)
bun run test:e2e:install          # first time: install chromium
bun run test:e2e
```

- Environment variable reference: [docs/env-vars.en.md](./docs/env-vars.en.md).
- Specs without backend/credentials auto-skip; `test:e2e:prod` is a production health check, run with care.

### Git hooks (lefthook)

| Stage | Checks |
|---|---|
| `pre-commit` | runs `bunx eslint --max-warnings=0` on staged `src/**`; gitleaks secret scan |
| `pre-push` | `bun run lint` + `bun run test` (same convention as CI; e2e left to CI) |

After a fresh clone you must configure the push upstream, otherwise pre-push silently skips with "no matching push files" (see `lefthook.yml` header note).

## Code Style

Source of truth: [eslint.config.js](./eslint.config.js). Highlights:

- Base: `@eslint/js` recommended + `typescript-eslint` recommended + `eslint-plugin-react-hooks` + `eslint-plugin-react-refresh` (Vite preset).
- Unused variables: `_` prefix exempts (params, catch, destructuring all apply).
- **Module boundaries (key rule)**: pages/components/stores must not deep-import `@/modules/<domain>/internal paths`; only import from the public entrypoints the module declares. Likewise `@/services/api/*` domain files are funneled into their owning module.
  - **ESLint coverage is staged, not repo-wide**: `eslint.config.js` applies the domain deep-import restriction (covering both static imports and literal dynamic `import()`, the `no-restricted-syntax` backstop) to `src/App.tsx`, `src/components/**`, `src/stores/**`, `src/pages/admins/**`, `src/pages/logs/**`, and `src/pages/settings/SettingsHomePage.tsx`. The `getApiPayload` restriction covers all `src/pages/**`, `src/components/**`, and `src/stores/**`.
  - **Repo-wide coverage comes from the boundary gate, not ESLint**: `bun run check:module-boundary` parses static imports, dynamic imports and re-exports with the TypeScript Compiler API across every page, hook, generated file and module-to-module edge. Cross-module targets are only allowed when listed in that module's `publicEntrypoints` in `scripts/module-boundary/manifest.json`. Same-module imports are unrestricted; shared layers outside modules (`src/components`, `src/services`, `src/lib`, ...) are allowed via `sharedSurfaces`.
  - `scripts/module-boundary/manifest.json` is the single source of truth: new modules must be registered, and intentional cross-module implementation dependencies must be recorded as precise exceptions (importer + specifier + kind + reason + issue + owner). **A stale exception also fails the gate** — no permanent allowlist.
  - Negative tests for the gate itself: `bun run test:module-boundary` (proves it actually goes red on violations).
- `src/pages|components|stores` must not import `getApiPayload` from `services/api/responseAdapter`; payload parsing is consolidated in the service layer.
- pre-commit runs with `--max-warnings=0`; zero warnings tolerated.

Type and architecture conventions (TSID/`EntityId`, pagination, payload-first): see [CLAUDE.md](./CLAUDE.md).

### File-size gate

All three repositories use the same single-file thresholds: **1200 lines for production source** and **2000 lines for test source**. CI applies a changed-file ratchet: new over-limit files fail; existing over-limit files may only shrink, so historical debt does not need to be removed all at once. Generated code, declaration files, vendor code, and build output are excluded from the handwritten-source gate.

Run locally: `python3 scripts/ci/check_file_size_gate.py --base <base-sha> --head <head-sha>`; boundary tests: `python3 -m unittest discover -s scripts/test -p test_file_size_gate.py -v`.

## Commits & PRs

1. Commit messages follow conventional prefixes (`feat:` / `fix:` / `test:` / `docs:` / `chore:` etc.; see `git log` for reference).
2. Self-check before committing: `bun run check` (lint + typecheck + knip) and `bun run test` all green.
3. PR descriptions use the template [.github/pull_request_template.md](./.github/pull_request_template.md); its self-review checklist covers:
   - Conventions: `EntityId`, `DataTablePagination`, module boundaries, bilingual documentation rule
   - Quality gates: lint / typecheck / knip as zero-tolerance direct gates (exit 0, no thresholds; the legacy "ratchet ≤37/≤31/≤35" mechanism was removed on 2026-11-28, see the `quality.yml` header comment), unit tests green, E2E key flows
   - Contract changes: cross-repo (imboy / imboyapp) synchronized release requirement
   - Security: no hardcoded credentials (gitleaks), no leftover `console.log`
4. CI (`.github/workflows/`): `quality.yml` (lint+tsc+knip+secrets), `ci.yml` (including the 7-test targeted cross-repo contract gate, coverage gates, and docker-images), `admin-e2e.yml`, `widget-pairing.yml` (cross-repo widget asset pairing gate), `security-scan.yml` (Semgrep+Trivy, see the next section); all status checks must pass before merge. Non-PR-blocking workflows: `admin-nightly-hybrid.yml` (nightly real-backend hybrid E2E pool), `mirror.yml` (push-triggered mirror to gitee/gitcode), `dependabot-auto-merge.yml` (dependency PR triage and patch auto-merge).

## Automated security scanning

[Security Scan](./.github/workflows/security-scan.yml) runs on pushes to `main` / `dev`, pull requests targeting either branch, and manual dispatch. A push to another branch alone does not trigger it; subsequent PR updates do. It scans the checked-out workspace, not only newly introduced findings or the entire Git history.

- Semgrep CE uses `p/security-audit`, `p/secrets`, and `p/owasp-top-ten`. All rule severities are reported; `HIGH` / `CRITICAL` and legacy `ERROR` findings fail the check. Semgrep rule severity is not a CVSS rating.
- Trivy explicitly enables `vuln,misconfig,secret` for dependencies, supported configurations, and secrets. It reports and blocks `HIGH,CRITICAL`, including development dependencies and vulnerabilities with no available fix.
- The scanners run independently. Installation, rule/database download, fatal scanner, and report-upload errors fail the workflow. The aggregate check has the stable name `security-scan`.
- The Trivy scan step uses `exit-code: "0"` solely to separate execution status from findings. Unless cancelled, `Verify Trivy report` checks that the scan actually succeeded and validates the pinned version, SARIF structure, rule mappings, severities, and locations. Execution failures and missing, malformed, or unknown reports fail with exit code 2; a separate `Enforce Trivy findings` step applies `FINDINGS_EXIT_CODE` to validated findings. Semgrep also checks the scan step's actual outcome before evaluating findings.
- Original SARIF reports are uploaded only to **Security → Code scanning** under separate categories, with PR analyses also appearing in PR checks. Raw JSON/SARIF may contain source or secret snippets and is never uploaded as an ordinary Actions artifact or committed.
- Each scanner also produces a field-allowlisted inventory retained as a separate Actions artifact for 14 days, named with the run ID and attempt. It contains only rule IDs, categories, severities, file/line locations, and, for dependencies, package names and installed/fixed versions; raw messages, source snippets, and secret matches are omitted. Provenance records the scanner version, repository, checked-out `GITHUB_SHA`, run ID, and attempt. Only an inventory generated after this run's successful execution and report checks is uploaded. Valid inventories remain available when the findings gate fails; raw reports remain in Code scanning.
- Existing Gitleaks, tests, and quality gates remain in place. Ordinary `pull_request` events require no application secrets or Semgrep account, and no application install/build scripts are executed.

Semgrep `warn` / `warning` diagnostics for parsing, rule matching, or timeouts do not independently block, but the summary shows their counts/types and explicitly states that some files or rules were not fully analyzed. Other or unknown diagnostic levels, invalid reports, and zero scanned files fail. A green check means the configured gate passed, not that every source path was fully analyzed; coverage warnings are not zero findings.

### Rollout and maintenance

The default is `FINDINGS_EXIT_CODE: "1"`, so existing findings also fail the check. If maintainers explicitly choose an observation period, change it to `"0"` through a reviewed change. Findings then become report-only, but scanner/report errors still fail. This does not implement a new-findings-only baseline or relax existing Gitleaks gates.

After the first run, require **`security-scan`** in the target branch protection or ruleset to enforce merge blocking. Merging the YAML does not change repository settings. Verify that all three jobs run and SARIF reports are visible before requiring the check. Resolve permission or Code scanning availability errors instead of ignoring upload failures.

Ordinary Dependabot/fork PR runs can upload SARIF. A Dependabot-authored squash merge may leave a push run with a read-only token and produce an upload 403. A maintainer can start a new `workflow_dispatch` to report that commit and review the merge strategy for future updates. Do not switch to `pull_request_target` to execute PR code or ignore upload errors.

External Actions are pinned to full commit SHAs with version comments; existing Dependabot `github-actions` updates still apply. Dependency updates arrive through the single weekly multi-ecosystem group in `.github/dependabot.yml` (`weekly-dependencies`: Bun and GitHub Actions consolidated into one PR, `open-pull-requests-limit: 1`); only a patch-only consolidated update is auto-squash-merged by `dependabot-auto-merge.yml` after every required CI job passes on the exact head. Minor, major, security, and ungrouped updates always require a human. Engine versions are pinned in the workflow and need validation when upgraded. Semgrep Registry rules and the Trivy vulnerability database update independently, so findings may change without source changes. Review and document individual exceptions instead of excluding entire application directories.

### Repository coverage limits

Semgrep runs applicable JavaScript/TypeScript/React and configuration rules. Trivy reads the committed text `bun.lock` and includes Vite, tests, and other build dependencies through `TRIVY_INCLUDE_DEV_DEPS`. No package-manager migration or additional lockfile is needed. Lockfile matching does not replace reviewing the actual contents of local tarballs in `vendor/` or assess runtime service/API behavior.

References: [Semgrep CE languages](https://semgrep.dev/docs/semgrep-ce-languages), [Trivy Bun and development dependency support](https://trivy.dev/docs/latest/coverage/language/nodejs/).
