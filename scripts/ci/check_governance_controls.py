#!/usr/bin/env python3
"""Fail-closed Admin adapter for GOV-V2 NEW-06/07/08."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

REQUIRED_JOBS = {"react-lint", "file-size-ratchet", "secrets-scan"}
BASELINE_OR_ASSURANCE_PATHS = {
    ".gitleaks.toml",
    "scripts/check_gitleaks_result.py",
    "scripts/module-boundary/manifest.json",
    "scripts/ci/evidence_gate.py",
}
COVERAGE_CONFIG_NAMES = {
    ".nycrc", ".nycrc.json", "codecov.yml", "codecov.yaml",
    "vitest.config.ts", "vitest.config.js", "playwright.config.ts",
}


def workflow_errors(root: Path) -> list[str]:
    path = root / ".github/workflows/quality.yml"
    if not path.is_file():
        return ["BLOCKED: mandatory Admin quality workflow missing"]
    text = path.read_text(encoding="utf-8")
    errors: list[str] = []
    for job in sorted(REQUIRED_JOBS):
        match = re.search(rf"(?m)^  {re.escape(job)}:\s*$", text)
        if not match:
            errors.append(f"mandatory job missing: {job}")
            continue
        next_job = re.search(r"(?m)^  [A-Za-z0-9_-]+:\s*$", text[match.end():])
        block = text[match.start():match.end() + next_job.start()] if next_job else text[match.start():]
        if re.search(r"(?m)^\s+continue-on-error:\s*true\s*$", block):
            errors.append(f"{job}: continue-on-error bypass")
        if re.search(r"(?m)^\s+if:\s*\$\{\{\s*false\s*\}\}", block):
            errors.append(f"{job}: unconditional false condition")
        if re.search(r"\|\|\s*(?:true|echo\s+0|exit\s+0)\b", block):
            errors.append(f"{job}: shell success fallback may mask a mandatory check")
    return errors


def git(root: Path, *args: str, binary: bool = False):
    return subprocess.run(
        ["git", "-C", str(root), *args], check=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=not binary,
    ).stdout


def changed_paths(root: Path, base: str, head: str) -> list[tuple[str, str]]:
    raw = git(root, "diff", "--name-status", "-z", f"{base}...{head}", binary=True)
    fields = [x.decode("utf-8") for x in raw.split(b"\0") if x]
    changes: list[tuple[str, str]] = []
    i = 0
    while i < len(fields):
        status = fields[i]
        i += 1
        if i >= len(fields):
            raise RuntimeError("incomplete git diff output")
        if status.startswith(("R", "C")):
            if i + 1 >= len(fields):
                raise RuntimeError("incomplete rename/copy diff record")
            changes.extend([("D", fields[i]), ("A", fields[i + 1])])
            i += 2
        else:
            changes.append((status, fields[i]))
            i += 1
    return changes


def is_test(path: str) -> bool:
    p = path.replace("\\", "/")
    name = Path(p).name.lower()
    return any(x in {"test", "tests", "__tests__", "e2e", "playwright"} for x in p.split("/")) or name.endswith((".test.ts", ".test.tsx", ".test.js", ".test.jsx", ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx"))


def validate_approvals(changes: list[tuple[str, str]], event: dict | None) -> list[str]:
    pr = (event or {}).get("pull_request") or {}
    body = str(pr.get("body") or "")
    deleted_tests = {p for status, p in changes if status.startswith("D") and is_test(p)}
    coverage = {p for _, p in changes if Path(p).name.lower() in COVERAGE_CONFIG_NAMES or "coverage" in p.lower()}
    baselines = {p for _, p in changes if p in BASELINE_OR_ASSURANCE_PATHS or "baseline" in Path(p).name.lower()}
    errors: list[str] = []
    if deleted_tests or coverage:
        if not re.search(r"Test assurance approval:\s*@[A-Za-z0-9-]+", body):
            errors.append("test deletion/coverage change requires maintainer 'Test assurance approval: @login'")
        if not re.search(r"Test assurance rationale:\s*\S", body):
            errors.append("test deletion/coverage change requires Test assurance rationale")
    if baselines:
        if not re.search(r"Baseline approval:\s*@[A-Za-z0-9-]+", body):
            errors.append("baseline/security/manifest change requires 'Baseline approval: @login'")
        if not re.search(r"Baseline change record:\s*[A-Z0-9_-]+", body):
            errors.append("baseline/security/manifest change requires Baseline change record ID")
        if not re.search(r"Baseline update rationale:\s*\S", body):
            errors.append("baseline/security/manifest change requires Baseline update rationale")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path("."))
    args = parser.parse_args()
    root = args.repo_root.resolve()
    errors = workflow_errors(root)
    event_name = os.getenv("GITHUB_EVENT_NAME", "").strip()
    base, head = os.getenv("BASE_SHA", "").strip(), os.getenv("HEAD_SHA", "").strip()
    if event_name == "pull_request" and (not base or not head):
        errors.append("BLOCKED: pull_request requires BASE_SHA and HEAD_SHA")
    elif bool(base) != bool(head):
        errors.append("BLOCKED: BASE_SHA and HEAD_SHA must both be set or absent")
    elif base and head:
        try:
            git(root, "rev-parse", "--verify", f"{base}^{{commit}}")
            git(root, "rev-parse", "--verify", f"{head}^{{commit}}")
            changes = changed_paths(root, base, head)
            event_path = os.getenv("GITHUB_EVENT_PATH", "").strip()
            if event_name == "pull_request" and not event_path:
                errors.append("BLOCKED: GITHUB_EVENT_PATH is required for PR approval checks")
            else:
                event = json.loads(Path(event_path).read_text(encoding="utf-8")) if event_path else None
                errors.extend(validate_approvals(changes, event))
        except (OSError, subprocess.CalledProcessError, RuntimeError, json.JSONDecodeError) as exc:
            errors.append(f"BLOCKED: change audit incomplete: {exc}")
    elif event_name == "pull_request":
        errors.append("BLOCKED: pull_request change audit cannot run without revisions")
    if errors:
        for error in errors:
            print(f"FAIL: {error}")
        return 1
    print("Admin GOV-V2 controls PASS: required jobs and change approvals valid.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
