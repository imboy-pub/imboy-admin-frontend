# Admin Safety Rule Records (ADM-01..08)

> **Languages**: [简体中文（权威）](./admin-safety-rules.md) | English
> This file is a translation. The Chinese record is authoritative; when the two differ, fix this file.
>
> Rule source of truth: `docs/design/engineering-rules-v2/PRD.md` §7 (ADM-01..08) in the imboy backend repository.
> This file is the imboy-admin-frontend repository's registration record for each rule, referenced by the backend Rule Registry.
> Fields follow PRD §3: Rule ID / Owner / Authority / Scope / Enforcement level / Entry point / Tests / Evidence or BLOCKED / Exceptions / Review trigger.
> Enforcement level takes exactly one of four truthful values: `ci_blocking` | `local_advisory` | `review_required` | `planned`.
> This document is not a run receipt: every test mentioned counts only when the corresponding workflow/job or command actually ran green.

| Meta | Value |
|---|---|
| Scope | imboy-pub/imboy-admin-frontend (React admin console) |
| Authority | [imboy repository PRD §7](https://github.com/imboy-pub/imboy/blob/main/docs/design/engineering-rules-v2/PRD.md) (read-only reference) |
| Baseline | branch `test/admin-safety-gaps-and-rules` (base origin/main `8067dee`, imboy#190 ADMIN-SAFETY gap batch) |
| Owner | imboy-admin-frontend maintainers |
| Business-flow inventory | [tests/e2e/scenarios/business-flows.json](../../tests/e2e/scenarios/business-flows.json) (ADM-08) |

---

## ADM-01 — Module public API boundaries (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-01 (see the Authority link at the top)
- **Scope**: cross-module deep imports must go through the public surface declared in the manifest; a new module must register a public entry; imports inside one module are legal; unresolved imports and incomplete scans fail closed; expired exceptions and baselines fail.
- **Enforcement level**: `ci_blocking`
- **Entry point**: `.github/workflows/quality.yml` → job `react-lint` → step `Module boundary gate (#177)` (`bun run check:module-boundary`, source of truth `scripts/module-boundary/manifest.json`); local command `bun run check:module-boundary`.
- **Tests**: step `Module boundary gate negative tests (#177)` (`bun run test:module-boundary`, `scripts/test/module-boundary-check.test.ts`).
- **Evidence**: the existing gate (landed by PR #177) keeps running in quality.yml; this batch did not change the gate and claims no new evidence.
- **Exceptions**: the exact exception list in the manifest (validated by the gate itself and fails when expired).
- **Review trigger**: new cross-module import, module structure reorganisation, exception list change.

## ADM-02 — Unified form validation (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-02
- **Scope**: relationship between schema/types and server validation; required / format / length / range / cross-field / asynchronous validation behaviour must have tests; the server is always authoritative and returns actionable field-level errors on mismatch.
- **Enforcement level**: `review_required` (no unified validation coverage gate; declared truthfully)
- **Entry point**: no CI gate. Code-review checklist item, with `bun run lint` / `bun run typecheck` (quality.yml react-lint) as the syntax-level backstop.
- **Tests**: the authentication pages use a zod schema (`src/pages/auth/LoginPage.tsx`, `src/pages/auth/SetupPage.tsx`); validation in the remaining business forms is implemented by hand inside each page (for example the account / password / email / phone checks in `AdminListPage`), with behaviour covered by the page tests.
- **Evidence**: checked in this batch: zod is used only in the two authentication files above (`grep -rln "from 'zod'" src`); hand-written validation in business forms is confirmed.
- **Exceptions (registered)**: the unified validation framework (zod) currently covers the authentication pages only; business forms validate by hand. Compensating controls: (1) server validation is always authoritative and client validation is usability only; (2) hand-written rules and error messages are covered by page-level unit tests; (3) changes go through code review. Re-review condition: a new form page, or the introduction of a shared form framework, re-opens the question of extending zod coverage and raising enforcement.
- **Review trigger**: new or refactored business form, a form library is introduced, server validation contract changes.

## ADM-03 — Authorization fail-closed (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-03
- **Scope**: unknown permission, loading, permission query failure, expired session and missing resource scope all deny sensitive operations; hiding UI alone is not enough; server authorization is authoritative; a sensitive mutation must not be sent while authorization is pending.
- **Enforcement level**: `ci_blocking` (unit layer) + `ci-nightly` (E2E layer; the schedule does not block PRs, declared truthfully)
- **Entry point**: unit layer: the `Test` step of the `lint-and-build` job in `ci.yml` covers the authorization tests including `src/hooks/useAdminPermission.rbac404.test.tsx`; E2E layer: `.github/workflows/admin-nightly-hybrid.yml` (real backend) → `tests/e2e/admin-rbac.spec.ts`, `tests/e2e/eadm-readonly-access.spec.ts`, `tests/e2e/feature-composition-rbac.spec.ts`.
- **Tests**: `src/hooks/useAdminPermission.rbac404.test.tsx` (rbac 404 / failure paths fail closed); the RBAC / read-only matrix specs of the nightly hybrid pool (inventory IDs `adm_rbac_menu_permission_gate`, `adm_rbac_readonly_deny`, see business-flows.json).
- **Evidence**: deny + unavailable + retry paths in the useAdminPermission source (`src/hooks/useAdminPermission.ts:100-148`); the full CI suite was not run on this machine for the nightly E2E, whose result is whatever the workflow actually reports (no green is invented here).
- **Exceptions (registered, narrow degradation)**: when the `/rbac/me` profile query fails definitively (`rbacError`), the permission decision degrades to the sidebar role-template permission set (the fallback data source) for `roleAllowed`, and the whole stays fail-closed (deny + unavailable + retry entry). Compensating controls: the degradation applies only when the profile is missing and a template is available; the `unavailable` state offers an explicit retry; the degraded path has a dedicated comment and tests. Re-review condition: narrow this degradation once rbac profile availability improves (for example a cached fallback).
- **Review trigger**: RBAC API contract change, permission model change, `useAdminPermission` behaviour change.

## ADM-04 — Destructive action confirmation (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-04
- **Scope**: delete / revoke / ban / archive / dissolve / force logout / credential rotation / bulk destructive operations must confirm explicitly; the confirmation must identify the target and the consequence; the destructive variant and an in-flight duplicate-submit guard must exist; reversible / low-risk operations register an exception.
- **Enforcement level**: `ci_blocking` (unit/component layer, run in full by the `Test` step of `lint-and-build` in `ci.yml`)
- **Entry point**: `bun run test src/components/shared/shared.test.tsx` (ConfirmDialog: destructive styling semantics, both buttons disabled while loading, a double click during an in-flight confirm triggers it once, nothing fires without confirmation, sr-only consequence fallback); page confirmation flows: `bun run test src/pages/admins/AdminListPage.test.tsx src/pages/feedback/FeedbackListPage.test.tsx` (cancel sends no request, confirm triggers exactly one mutation, destructive styling, target-identifying copy).
- **Tests**: the three test files above, 110 cases green in this batch (of which ADM-04 adds 9 cases: 7 in shared, 1 in AdminListPage, 1 in FeedbackListPage).
- **Evidence**: measured in this batch: shared.test.tsx 100 pass (including the 7 ConfirmDialog ADM-04 cases); one end-to-end component test each for the AdminListPage / FeedbackListPage confirmation flows; the shared `ConfirmDialog` was fixed — its destructive variant used to be stripped by twMerge (the destructive look had never taken effect through the former `asChild` + `Button` chain) — and given an in-flight guard inside the component.
- **Exceptions (registered)**: the "feedback template and SLA configuration" dialog in `FeedbackListPage` keeps a bare AlertDialog — it is a reversible local fallback configuration edit (a failed save can be retried, nothing irreversible happens) and is not a destructive operation; the role-change confirmation in `AdminListPage` uses the default variant (a role change can be changed back, and the dialog identifies the target and the target role). Re-review condition: if the SLA configuration gains irreversible behaviour (such as clearing the backend configuration) it must move to a destructive confirmation.
- **Review trigger**: a new destructive operation entry point, confirmation component semantics change, bulk operations go live.

## ADM-05 — API request state completeness (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-05
- **Scope**: asynchronous data surfaces present loading / error / empty / success; stale and refetch behaviour is explicit; mutations expose pending / success / failure and guard against duplicate submission where unsafe; reuse the existing shared components and do not add a generic wrapper that masks domain states.
- **Enforcement level**: `ci_blocking` (shared component unit tests) + `review_required` (no dedicated gate for per-page state coverage)
- **Entry point**: `bun run test src/components/shared/shared.test.tsx` (EmptyState / ErrorState / LoadingState default and custom states); the page layer rides on each page's tests (`bun run test src`, the Test step of ci.yml).
- **Tests**: the state-component cases in shared.test.tsx; the list-page tests include loading / error / empty assertions (for example the error / empty cases of AdminListPage / FeedbackListPage / MessageListPage / UserListPage).
- **Evidence**: this batch adds no ADM-05-specific tests (existing coverage maintained); duplicate-submit protection for mutations is covered for the two destructive mutations by the ConfirmDialog loading / in-flight guard from ADM-04.
- **Exceptions**: no explicit exception registered; page coverage gaps are registered as review finds them.
- **Review trigger**: a new data-surface page, shared state component semantics change.

## ADM-06 — Big integer / TSID safe handling (P0)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-06
- **Scope**: 64-bit IDs must never round-trip through a JS Number; lossless wire parsing, canonical string / BigInt semantics, validation before routing / querying / mutating; tests for the >2^53 boundary, illegal input, leading zeros / canonicalisation and the serialization round trip.
- **Enforcement level**: `ci_blocking` (static rule) + `ci-nightly` (E2E contract)
- **Entry point**: static: `.github/workflows/quality.yml` → job `secrets-scan` (gitleaks custom rule `admin-tsid-numeric-misuse`, ratchet baseline 40); E2E: `admin-nightly-hybrid.yml` → `tests/e2e/tsid-contract.spec.ts` (inventory ID `adm_tsid_safe_roundtrip_contract`); unit: the existing TSID tests of `safeParseBigIntJson` (covered by the Test step of ci.yml).
- **Tests**: gitleaks rule self-test (first step of secrets-scan in quality.yml), tsid-contract.spec.ts (nightly).
- **Evidence**: this batch follows the EntityId convention — the FeedbackListPage confirmation-flow test asserts that the mutation sends the canonical string ID (`feedback_id: '2001'`); the role filter in AdminListPage keeps using `coerceEntityId` without a Number round trip (existing source comment).
- **Exceptions**: none.
- **Review trigger**: serialization layer change, a new API surface carrying IDs, gitleaks rule update.

## ADM-07 — Table pagination / filter / sort contract (P1)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-07
- **Scope**: unified DataTablePagination; filter and sort changes reset page to 1; empty result / shrinking last page / page-size change / stable sorting / query races / URL state sync must be tested; a stale response must never overwrite a newer filter state.
- **Enforcement level**: `ci_blocking` (unit tests, via the Test step of ci.yml)
- **Entry point**: `bun run test src/pages/messages/MessageListPage.test.tsx` (out-of-order response race: a slow stale-filter response must not overwrite the newer filter result; a filter change resets page to 1); `bun run test src/pages/users/UserListPage.test.tsx` (a sort change resets page to 1; keyword filter reset); `bun run test src/components/shared/shared.test.tsx` (DataTablePagination boundaries: total = 0 / 1 / 11 / 21).
- **Tests**: this batch adds 2 cases: the MessageListPage race (the stale-filter response is held by a gate and resolves after the new filter, asserting the view is not stale and the requests carry page=1); the UserListPage sort reset (negative-verified: red without the fix).
- **Evidence**: this batch found and fixed a real defect — `onSortingChange` in `UserListPage` was wired straight to `setSorting`, so sorting after paging to page N kept the stale page (`handleSortingChange` now resets the page when the sorting actually changes and page ≠ 1). The race test confirms that react-query key isolation plus `keepPreviousData` leaves no stale overwrite, so no source fix was needed there.
- **Exceptions**: sorting is pure client-side behaviour (`getSortedRowModel` sorts within the current page); resetting to page 1 avoids the misplaced "page N + new sort order" view; the contract is unchanged if sorting moves to the server.
- **Review trigger**: pagination / sort contract change, `useListQueryState` behaviour change, a new list page.

## ADM-08 — Critical E2E business-flow coverage (P0 for release-critical flows)

- **Owner**: imboy-admin-frontend maintainers
- **Authority**: PRD §7 ADM-08
- **Scope**: maintain a business-flow inventory with owner / risk / setup / oracle / entrypoint, prioritising authentication and authorization, organization workspaces, users and roles, messaging and customer service, integration credentials and webhooks, destructive operations; E2E must assert the user-visible result and, where feasible, the backend state; a missing environment is reported BLOCKED truthfully and is never silently skipped and counted as PASS.
- **Enforcement level**: `ci_blocking` (inventory structure gate) + truthful per-entry tier inside the inventory: `ci-pr` | `ci-nightly` | `blocked`
- **Entry point**: `.github/workflows/quality.yml` → job `react-lint` → step `Scenario manifest gate (ADM-08)` (`node tests/e2e/scripts/check_scenario_manifest.mjs --inventory tests/e2e/scenarios/business-flows.json`; a missing inventory exits 2, an unknown status / missing spec / blocked without a reason exits 1); the negative-test step `Scenario manifest gate negative tests (ADM-08)` (`node --test tests/e2e/scripts/test/check_scenario_manifest.test.mjs`, 15 cases). Execution lanes: `admin-e2e.yml` (pure-mock PR gate: setup-flow + customer-service-home.mock only); `admin-nightly-hybrid.yml` (37-spec real-backend hybrid pool, schedule).
- **Tests**: validator negatives: missing fields, entrypoint pointing at a nonexistent or out-of-tree spec, unknown status, blocked without a reason, duplicate id, placeholders, nonexistent config, empty inventory — all asserted to go red.
- **Evidence**: measured in this batch: 15 negative cases pass; the in-tree inventory `tests/e2e/scenarios/business-flows.json` (21 entries) passes inventory-mode validation; fixture mode (the TSID contract) stays backward compatible.
- **BLOCKED (declared truthfully, not invented)**: the report-center fixed-TSID scenarios (`adm_report_center_resolve_fixture` / `adm_report_center_batch_fixture`) — CI does not inject `IMBOY_TEST_SCENARIO_MANIFEST`, the in-spec `test.skip` branch skips silently and they must not be counted as PASS; the enterprise-integration dedicated stack (`adm_integration_*`) and the real customer-service stack (`adm_cs_real_*`) — CI does not provide the dedicated environments. The remediation path is written into each entry's blocked_reason.
- **Exceptions**: no silent exception; every scenario that lacks an environment must be on record with `status=blocked` + `blocked_reason`.
- **Review trigger**: a new critical business flow, an inventory entry changes status (for example a dedicated stack lands), PRD priority change.

---

## Maintenance

1. When a rule's behaviour or gate location changes, update the matching record here (including the exact workflow + job / step in Entry point).
2. Enforcement level must stay truthful; raising it from `planned` / `review_required` requires evidence that the gate landed.
3. Once the remediation path for a BLOCKED entry lands, update the inventory status and record the first real green run in this file's Evidence (with the workflow run link).
4. Synchronising this file with the backend Rule Registry is the responsibility of the backend-side referencing party; inside this repository the Chinese original is the single registration source.
