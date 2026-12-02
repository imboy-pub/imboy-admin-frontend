#!/usr/bin/env bash
# S3S-V3 Agent 3 —— Admin 三组真实后端 E2E 逐组执行器（worktree 本地脚本）。
# 前置：ADMIN/.env.e2e 已按 E2E_PREREQ.md 备齐（STACK.md 提供 endpoint/账号/种子）。
# 产物：每 suite 一份 reporter=json + list 日志 + 起止时间 + 退出码，落 PKG artifacts。
set -u
ADMIN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG="${W602_PKG_ROOT:-/Users/leeyi/project/imboy.pub/_task_packages/IMBoy_S3_V3_OldClient_RealEnv_Acceptance_20261201}"
ART="$PKG/artifacts/admin"
CAND_SHA="$(cd "$ADMIN" && git rev-parse HEAD)"
DRIVER="${V5_E2E_DRIVER:-garage}"
mkdir -p "$ART/logs"

run_suite() { # $1 spec path  $2 artifact dir  $3 extra env (K=V K=V ...)
  local spec="$1" adir="$2" extra="$3" t0 t1 rc
  mkdir -p "$adir"
  t0=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  echo "[run] $spec start=$t0 driver=$DRIVER extra='$extra'" | tee -a "$adir/run.log"
  eval "env $extra W602_REPORT_FILE='$adir/report.json' \
    bunx playwright test $spec --config=playwright.admin-acceptance.config.ts --workers=1" \
    > "$adir/playwright.out.log" 2> "$adir/playwright.err.log"
  rc=$?
  t1=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  {
    echo "spec=$spec"
    echo "candidate_sha=$CAND_SHA"
    echo "command=bunx playwright test $spec --config=playwright.admin-acceptance.config.ts --workers=1 (env: $extra)"
    echo "started_at=$t0"
    echo "finished_at=$t1"
    echo "exit_code=$rc"
  } > "$adir/run-meta.txt"
  shasum -a 256 "$adir/playwright.out.log" "$adir/playwright.err.log" "$adir/report.json" >> "$adir/run-meta.txt" 2>/dev/null
  echo "[run] $spec exit=$rc end=$t1"
  return $rc
}

# ---- suite 2: enterprise-business-assets（无 driver 维度）----
run_suite tests/e2e/enterprise-business-assets.spec.ts "$ART/enterprise-business-assets" ""
r1=$?

# ---- suite 3: widget-cs（需先 build:widget；无 driver 维度）----
mkdir -p "$ART/widget-cs"
( cd "$ADMIN" && bun run build:widget ) > "$ART/widget-cs/build.log" 2>&1
run_suite tests/e2e/widget-cs.spec.ts "$ART/widget-cs" ""
r3=$?

# ---- suite 1: attachment-lifecycle-v5（V5_E2E_DRIVER=garage 一轮；disk 轮 = OUT_OF_SCOPE）----
run_suite tests/e2e/attachment-lifecycle-v5.spec.ts "$ART/attachment-lifecycle-v5" "V5_E2E_DRIVER=$DRIVER"
r2=$?

echo "suite_exit eb=$r1 widget=$r3 attv5=$r2" | tee -a "$ART/logs/summary.txt"
exit $(( r1 + r3 + r2 ))
