# Admin Unreleased 完整变更清单 / Complete change inventory

> [返回 CHANGELOG / Back to the changelog](../../CHANGELOG.md#unreleased)

仅覆盖 Admin 仓在上一份发布记录之后、补写本次变更日志之前的提交。此清单不表示发版、部署或跨端验收。
This inventory covers Admin commits since the previous release record and before the changelog update. It does not indicate a release, deployment, or cross-platform acceptance.

| 边界 / Boundary | Git 提交 / Commit |
| --- | --- |
| 起点（不含）：`1.0.0-alpha.20` 的版本和 CHANGELOG 提交 / Base (exclusive): version and changelog commit | `ba79116c40892d94e242666017b9d76cec229529` |
| 终点（含）：补日志前的本机 `main` / End (inclusive): local `main` before this changelog update | `f212e9c2f85c13682f161354345c96385188fd78` |

- **提交 / Commits**：72 个，含 20 个合并提交和 52 个非合并提交；只沿主线第一父级计算为 28 个。下表使用提交者日期，不使用提交主题作为变更事实。
  The full ancestry range contains 72 commits: 20 merges and 52 non-merges; the first-parent view counts 28. The table uses committer dates, not commit subjects as evidence.
- **净文件变化 / Net paths**：105 个，新增 `A` 35、修改 `M` 67、删除 `D` 3、重命名 `R` 0。净清单比较两个树，不重复算同一文件的多次修改；区间中新增后又删除的文件可能不会出现在净清单。
  The endpoint tree comparison contains 105 paths: 35 added, 67 modified, 3 deleted and 0 renamed with rename detection on. Repeated edits count once, and transient paths can be absent from the net list.
- **维护变更 / Maintenance**：此前摘要未单列的内容包括传递依赖锁更新（`bd3696e`、`96b4e96`）、GitCode/AtomGit 的工作流与审批接线（`2a16c97`、`3e0a583`、`7d546e8`）、业务流清单检查与企业应用治理回归（`c18e570`、`812bdc9`）。设置、侧栏、群管理等若干路径只是按模块公共入口调整导入，不列为新功能。
  The fuller maintenance record includes dependency-lock updates, GitCode/AtomGit workflow and approval wiring, business-flow manifest checks, and enterprise-app governance regression coverage. Several setup, sidebar and group changes only reroute imports through public module entry points.

## 复核命令 / Reproduce locally

```sh
base=ba79116c40892d94e242666017b9d76cec229529
end=f212e9c2f85c13682f161354345c96385188fd78
git merge-base --is-ancestor "$base" "$end"
git rev-list --count "$base..$end"
git rev-list --merges --count "$base..$end"
git rev-list --no-merges --count "$base..$end"
git rev-list --first-parent --count "$base..$end"
git log --reverse --topo-order --format='%H%x09%cs%x09%P' "$base..$end"
git diff --name-status -M "$base" "$end"
```

## 提交清单 / Commit inventory

| 完整 SHA / Full commit ID | 提交者日期 / Committer date | 类型 / Kind |
| --- | --- | --- |
| `bd3696efea4cecd35786c62c4773a9195a2ee726` | 2026-12-07 | 普通 / Non-merge |
| `037e2904d76fb833fcf4c43b7e6c358f47c19719` | 2026-12-07 | 合并 / Merge |
| `01a46b1a714a77677858806909a576b5c6bb6947` | 2026-12-07 | 普通 / Non-merge |
| `dddd3a18fe2fe8f6de22f19d26061f12f0d01bea` | 2026-12-07 | 合并 / Merge |
| `e8b18492773ee5a18fba80bca5830be369b318b6` | 2026-12-07 | 普通 / Non-merge |
| `e527bfc520e8e09e4f798568641af882347ec475` | 2026-12-07 | 合并 / Merge |
| `96b4e9693ea8e907f3401353314ef52efbc6fbf8` | 2026-12-07 | 普通 / Non-merge |
| `e22256a3cae5b4ad1d1ccaec2526e31a87861957` | 2026-12-07 | 合并 / Merge |
| `9fd68cea0dd05aa611699f574131573ff601787c` | 2026-12-08 | 普通 / Non-merge |
| `f65936a8b4c69ef1b0bdb32d1f6e68be93583941` | 2026-12-08 | 合并 / Merge |
| `0bbf60728871d4383020f6e96463fd565a2183f6` | 2026-12-08 | 普通 / Non-merge |
| `8ff66f477de254052b13e10b337250aa7770e795` | 2026-12-08 | 合并 / Merge |
| `7d9c7b3eddb2885900fd8427c2c3e7f1c68a675d` | 2026-12-07 | 普通 / Non-merge |
| `408f8912b9f11b536f4e0c04d5f81c90a3a1bb8a` | 2026-12-07 | 合并 / Merge |
| `d7bfe3a6b971a2d544815e9258a9a53745ebe8be` | 2026-12-08 | 合并 / Merge |
| `2f0537f43c0955cb09b99b3c076d4268b4d5643e` | 2026-12-08 | 普通 / Non-merge |
| `09e0911fd5cec036fa5827ab029f7ec63a95aa32` | 2026-12-08 | 普通 / Non-merge |
| `e33e733acba049dd9525693c73b30c0d963eb758` | 2026-12-08 | 普通 / Non-merge |
| `02c9cdebb8d6926c8727497b142027f05fb0894c` | 2026-12-08 | 普通 / Non-merge |
| `e4a5d9a1ca259517821a248457279ddbfbee5947` | 2026-12-08 | 合并 / Merge |
| `d183cb4f70c8a45f65c98553ba2a38c7f98bd69a` | 2026-12-08 | 普通 / Non-merge |
| `6f7ec401111e8680d307de08197532ddece14c6e` | 2026-12-08 | 普通 / Non-merge |
| `72a78f0928a043700d1b308d0ed2305f6f0360f5` | 2026-12-08 | 普通 / Non-merge |
| `6f8f5e30d4d04fc7dc752e281da2552a4aeee952` | 2026-12-08 | 合并 / Merge |
| `56bdbca526a469aca64db97d4357f3f3a63db8e1` | 2026-12-08 | 普通 / Non-merge |
| `eb5d635e6de671aac35e87fc9ccaf09aa06a2c5a` | 2026-12-08 | 合并 / Merge |
| `15a8ebeee5d15c584e8215b765a088df029530a3` | 2026-12-08 | 普通 / Non-merge |
| `f08db91015b513c4d78d5c50f0419486ce263d54` | 2026-12-08 | 普通 / Non-merge |
| `f165a8bef454fbb0c88bffed44ce378dffd59fe0` | 2026-12-08 | 合并 / Merge |
| `d04dd86ccf9c0993a3dce73f3c9b509c2b2de8ba` | 2026-12-08 | 普通 / Non-merge |
| `6f8b06c773814a1542d942114af2a7d966a8f5f0` | 2026-12-08 | 合并 / Merge |
| `8e08c1c320418f1d4fc11fe948f22e63e3b513db` | 2026-12-09 | 普通 / Non-merge |
| `0468b7e289fde8bc7910b92b87e7f8b48749e80b` | 2026-12-09 | 普通 / Non-merge |
| `3e0a5839c3a298d53c0d64846ed3b7f5837d7c4d` | 2026-12-08 | 普通 / Non-merge |
| `9b795f602e7d63eccb19576ca15bac14e9d06cc4` | 2026-12-08 | 普通 / Non-merge |
| `2a16c97d62b6a34d18e9c333485fdd6ef3fd9b0d` | 2026-12-08 | 普通 / Non-merge |
| `88e03391d5a42ec2a179e02a5f01d259ef70ee7f` | 2026-12-08 | 普通 / Non-merge |
| `07309b346a3768ec3f123284ffb078b03148cf7e` | 2026-12-08 | 普通 / Non-merge |
| `3d414b32616ef3ebc1727dc439f5e514bbf31412` | 2026-12-08 | 普通 / Non-merge |
| `ca06c7bd18e772ad2c6913d50e2b7d1c95d86acb` | 2026-12-08 | 普通 / Non-merge |
| `3b5807f02a89f7fcc2d4c509d3d81ec4395e2518` | 2026-12-08 | 普通 / Non-merge |
| `b3ce3230d8881b8a55fd5afd6ed0c3d52710c312` | 2026-12-08 | 普通 / Non-merge |
| `3afcf7a4f17ad1aa8a09d8c7295d2a116c2ff306` | 2026-12-08 | 普通 / Non-merge |
| `fe2b117e77f3fc00788d455a52f81df6b3c930c5` | 2026-12-08 | 普通 / Non-merge |
| `376f8c2c99916d71e3fd26da705b9dd9c2ea9e4d` | 2026-12-08 | 普通 / Non-merge |
| `672def1908cd79f7c9cf610d08828b4b913999fe` | 2026-12-08 | 普通 / Non-merge |
| `7d546e82426a6b512812499ef4a16da6756883af` | 2026-12-08 | 普通 / Non-merge |
| `3378601f142fb1db3d0f160e1193bb908eab2ac8` | 2026-12-09 | 合并 / Merge |
| `d2f67ddb99c3b17af79691bc0c1d8febcc1719af` | 2026-12-10 | 普通 / Non-merge |
| `2a2da5d26b5be9b51297441ff29e68c3ed1e9d3d` | 2026-12-10 | 合并 / Merge |
| `b6ec7545054670ebf6fa53ac531de9d76e732d59` | 2026-12-13 | 普通 / Non-merge |
| `3ac27eed4441a69609f679aa2c9609ae22a40b53` | 2026-12-14 | 普通 / Non-merge |
| `8067deed9618a1ee68627424a5c402aa011bd596` | 2026-12-14 | 合并 / Merge |
| `02a3995f61c6adf6fdf08322fda6cee8b631c87d` | 2026-12-14 | 普通 / Non-merge |
| `e9cbb0734b14f1300f0dfec2ca68341b3524cb4d` | 2026-12-14 | 合并 / Merge |
| `c0ab80d74b34c2a4fdf52be695fa18e8f3e055e2` | 2026-12-14 | 普通 / Non-merge |
| `f6915e34a7b81eb6832a3f7d564b900683cb24c5` | 2026-12-14 | 普通 / Non-merge |
| `54883e150dad0446bde422bd163824ad5c09666d` | 2026-12-14 | 普通 / Non-merge |
| `c18e570ba169570837568aeccfa641d6435c96de` | 2026-12-14 | 普通 / Non-merge |
| `1a6ae8f35b4c7f3960702e10f64b38d557242232` | 2026-12-14 | 普通 / Non-merge |
| `185748fb6f4e090ba016e00c5e82eb060c765852` | 2026-12-14 | 普通 / Non-merge |
| `de8277ab26fe260d21d3b00ecbff1c84da74aa0f` | 2026-12-15 | 合并 / Merge |
| `2e654ec4936257f88707c560e11f2dec522a4700` | 2026-12-15 | 普通 / Non-merge |
| `b58345f43fbf3e13792e5c1d04d80bf228a41e65` | 2026-12-15 | 合并 / Merge |
| `8b70ec966096a990d3b4a5571a12e0508944ac07` | 2026-12-16 | 合并 / Merge |
| `3c0dd1c3e4f96dd4b63076b2dc43ae85f8391786` | 2026-12-17 | 普通 / Non-merge |
| `43e2f593fe3bc4bdb174b13d5a80ea38028a0864` | 2026-12-17 | 普通 / Non-merge |
| `935a7086fb9cdd68fe90d731cc49853914ff485f` | 2026-12-17 | 普通 / Non-merge |
| `812bdc9c8b7f132ac30d10973f4c277b14774bf8` | 2026-12-17 | 普通 / Non-merge |
| `3d264e3d37cd021ffbf658b2f1a7909a50608b33` | 2026-12-17 | 普通 / Non-merge |
| `7d4290267b9724077fa3ae13d71aad888fd07c07` | 2026-12-19 | 普通 / Non-merge |
| `f212e9c2f85c13682f161354345c96385188fd78` | 2026-12-19 | 普通 / Non-merge |

## 净变更路径 / Net file inventory

| 状态 / Status | 路径 / Repository path |
| --- | --- |
| `M` | `.gitcode/workflows/quality.yml` |
| `M` | `.github/workflows/ci.yml` |
| `A` | `.github/workflows/governance-assurance.yml` |
| `M` | `.github/workflows/quality.yml` |
| `M` | `AGENTS.md` |
| `M` | `CONTRIBUTING.en.md` |
| `M` | `CONTRIBUTING.md` |
| `M` | `bun.lock` |
| `A` | `docs/governance/baseline-change-records.yml` |
| `M` | `docs/module_map.md` |
| `M` | `docs/prompts/ECC_USE_CASES.zh-CN.md` |
| `A` | `docs/testing/admin-safety-rules.en.md` |
| `A` | `docs/testing/admin-safety-rules.md` |
| `M` | `eslint.config.js` |
| `M` | `knip.jsonc` |
| `M` | `package.json` |
| `A` | `scripts/ci/check_file_size_gate.py` |
| `A` | `scripts/ci/check_governance_assurance.py` |
| `A` | `scripts/ci/create_admin_contract_receipt.py` |
| `A` | `scripts/governance/check-governance-adapter.mjs` |
| `A` | `scripts/module-boundary/audit.mts` |
| `A` | `scripts/module-boundary/check.mts` |
| `A` | `scripts/module-boundary/manifest.json` |
| `A` | `scripts/module-boundary/verdict.mts` |
| `A` | `scripts/test/governance-adapter.test.mjs` |
| `A` | `scripts/test/module-boundary-check.test.ts` |
| `A` | `scripts/test/test_admin_contract_receipt.py` |
| `A` | `scripts/test/test_file_size_gate.py` |
| `A` | `scripts/test/test_governance_assurance.py` |
| `M` | `src/components/shared/ConfirmDialog.tsx` |
| `M` | `src/components/shared/shared.test.tsx` |
| `M` | `src/hooks/useSetupGuard.ts` |
| `M` | `src/hooks/useSidebarBadges.ts` |
| `M` | `src/i18n/zh-CN.ts` |
| `A` | `src/modules/channels/api/channelOrders.test.ts` |
| `M` | `src/modules/channels/api/public.ts` |
| `M` | `src/modules/customer_service/pages/CsProvisioningWizardPage.tsx` |
| `M` | `src/modules/enterprise_apps/api/contracts.test.ts` |
| `M` | `src/modules/enterprise_apps/api/contracts.ts` |
| `M` | `src/modules/enterprise_apps/api/public.ts` |
| `M` | `src/modules/enterprise_apps/api/pureFunctions.test.ts` |
| `M` | `src/modules/enterprise_apps/api/pureFunctions.ts` |
| `M` | `src/modules/enterprise_apps/api/secretOnetime.test.ts` |
| `M` | `src/modules/enterprise_apps/api/secretOnetime.ts` |
| `M` | `src/modules/enterprise_apps/components/ApplicationGovernanceCard.tsx` |
| `D` | `src/modules/enterprise_apps/components/CredentialPanel.time.test.tsx` |
| `D` | `src/modules/enterprise_apps/components/CredentialPanel.tsx` |
| `M` | `src/modules/enterprise_apps/components/governanceRbac.test.tsx` |
| `M` | `src/modules/enterprise_apps/pages/EnterpriseApplicationDetailPage.tsx` |
| `M` | `src/modules/enterprise_apps/pages/EnterpriseApplicationsPage.tsx` |
| `M` | `src/modules/enterprise_apps/public.ts` |
| `M` | `src/modules/enterprise_apps/wiring.test.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetDiscovery.test.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetDiscovery.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetSnapshot.test.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetSnapshot.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetsPublic.test.ts` |
| `A` | `src/modules/enterprise_integration/api/announcementTargetsPublic.ts` |
| `M` | `src/modules/enterprise_integration/api/contracts.ts` |
| `M` | `src/modules/enterprise_integration/api/integrationCrossRepoContract.test.ts` |
| `M` | `src/modules/enterprise_integration/api/public.ts` |
| `M` | `src/modules/enterprise_integration/api/secretOnetime.ts` |
| `A` | `src/modules/enterprise_integration/components/AccessKeyPanel.test.tsx` |
| `M` | `src/modules/enterprise_integration/components/AccessKeyPanel.tsx` |
| `A` | `src/modules/enterprise_integration/components/SystemAnnouncementTargetsEditor.test.tsx` |
| `A` | `src/modules/enterprise_integration/components/SystemAnnouncementTargetsEditor.tsx` |
| `A` | `src/modules/enterprise_integration/components/SystemAnnouncementTargetsForm.test.tsx` |
| `A` | `src/modules/enterprise_integration/components/SystemAnnouncementTargetsForm.tsx` |
| `M` | `src/modules/enterprise_integration/components/SystemBindingPanel.tsx` |
| `M` | `src/modules/enterprise_integration/components/WebhookConfigPanel.tsx` |
| `M` | `src/modules/enterprise_integration/pages/IntegrationSystemDetailPage.test.tsx` |
| `M` | `src/modules/enterprise_integration/pages/IntegrationSystemDetailPage.tsx` |
| `A` | `src/modules/enterprise_integration/pages/IntegrationSystemsPage.create.test.tsx` |
| `M` | `src/modules/organization/api/public.ts` |
| `M` | `src/modules/organization/components/UserSearchSelect.tsx` |
| `M` | `src/modules/organization/pages/OrganizationCreateDialogV2.tsx` |
| `M` | `src/pages/admins/AdminListPage.test.tsx` |
| `M` | `src/pages/admins/AdminListPage.tsx` |
| `M` | `src/pages/auth/SetupPage.tsx` |
| `M` | `src/pages/channels/ChannelDetailPage.tsx` |
| `A` | `src/pages/channels/ChannelOrdersPanel.test.tsx` |
| `A` | `src/pages/channels/ChannelOrdersPanel.tsx` |
| `M` | `src/pages/feedback/FeedbackListPage.test.tsx` |
| `M` | `src/pages/feedback/FeedbackListPage.tsx` |
| `M` | `src/pages/groups/GroupAlbumManagePage.tsx` |
| `M` | `src/pages/groups/GroupCategoryManagePage.tsx` |
| `M` | `src/pages/groups/GroupFileManagePage.tsx` |
| `M` | `src/pages/groups/GroupGovernanceLogPage.tsx` |
| `M` | `src/pages/groups/GroupNoticeManagePage.tsx` |
| `M` | `src/pages/groups/GroupTagManagePage.tsx` |
| `M` | `src/pages/messages/MessageListPage.test.tsx` |
| `M` | `src/pages/users/UserListPage.test.tsx` |
| `M` | `src/pages/users/UserListPage.tsx` |
| `M` | `src/widget/customer_service/app/contract.test.ts` |
| `M` | `src/widget/customer_service/app/contract.ts` |
| `M` | `src/widget/customer_service/app/controller.test.ts` |
| `M` | `src/widget/customer_service/app/controller.ts` |
| `M` | `src/widget/customer_service/app/widgetApi.test.ts` |
| `M` | `src/widget/customer_service/app/widgetApi.ts` |
| `D` | `tests/e2e/enterprise-app-governance-real.spec.ts` |
| `M` | `tests/e2e/enterprise-app-governance.spec.ts` |
| `A` | `tests/e2e/scenarios/business-flows.json` |
| `M` | `tests/e2e/scripts/check_scenario_manifest.mjs` |
| `A` | `tests/e2e/scripts/test/check_scenario_manifest.test.mjs` |
| `A` | `tests/e2e/widget-cs-pg30-recovery.spec.ts` |
