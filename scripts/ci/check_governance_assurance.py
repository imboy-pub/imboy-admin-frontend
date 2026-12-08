#!/usr/bin/env python3
"""Fail-closed Admin test-assurance and security/size-ratchet approval checks."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path, PurePosixPath

import yaml

LEDGER = "docs/governance/baseline-change-records.yml"
PROTECTED_BASELINES = {
    ".gitleaks.toml",
    ".gitcode/workflows/quality.yml",
    "scripts/ci/check_file_size_gate.py",
}
TEST_DIRS = {"test", "tests", "__tests__", "e2e", "playwright"}
ASSERTION = re.compile(
    r"(?:"
    r"\b(?:expect|expectTypeOf|assert|assertType|fail)\s*\("
    r"|\bassert\.(?:equal|deepEqual|strictEqual|notEqual|notDeepEqual|ok|throws|rejects|match)\s*\("
    r"|\b(?:it|test|describe)\.(?:skip|only|todo)\s*\("
    r"|\b(?:test|it|describe)\s*\([^,\n]*,\s*\{\s*skip\s*:"
    r"|\bto[A-Z][A-Za-z0-9_]*\s*\("
    r"|\bassert\.[A-Za-z_$][A-Za-z0-9_$]*\s*\("
    r")"
)


REQUIRED_WORKFLOW_JOBS = {
    ".github/workflows/quality.yml": {
        "react-lint", "governance-adapter", "file-size-ratchet", "secrets-scan",
    },
    ".github/workflows/ci.yml": {
        "lint-and-build", "docker-images", "dco-check",
    },
    ".github/workflows/security-scan.yml": {
        "semgrep", "trivy", "security-scan",
    },
    ".github/workflows/admin-e2e.yml": {"e2e"},
}

GITCODE_PR_FILTERS = {"open", "reopen", "update", "labeled", "unlabeled"}
GITCODE_GATE_SCRIPTS = {
    "governance-assurance": "scripts/ci/check_governance_assurance.py",
    "file-size-ratchet": "scripts/ci/check_file_size_gate.py",
}


def is_static_false(condition: object) -> bool:
    return re.fullmatch(
        r"false|0|\$\{\{\s*(?:false|0)\s*\}\}", str(condition).strip(), re.IGNORECASE
    ) is not None


def audit_required_workflows(root: Path) -> list[str]:
    """Audit required Quality, Frontend CI, Security and E2E workflow jobs."""
    errors: list[str] = []
    for relative, required_jobs in REQUIRED_WORKFLOW_JOBS.items():
        workflow_path = root / relative
        if not workflow_path.is_file():
            errors.append(f"BLOCKED: required workflow missing: {relative}")
            continue
        try:
            workflow = yaml.safe_load(workflow_path.read_text(encoding="utf-8"))
        except (OSError, yaml.YAMLError) as exc:
            errors.append(f"BLOCKED: invalid workflow YAML {relative}: {exc}")
            continue
        jobs = workflow.get("jobs") if isinstance(workflow, dict) else None
        if not isinstance(jobs, dict):
            errors.append(f"BLOCKED: workflow has no jobs mapping: {relative}")
            continue
        for name in sorted(required_jobs):
            job = jobs.get(name)
            prefix = f"{relative}/{name}"
            if not isinstance(job, dict):
                errors.append(f"{prefix}: mandatory job missing")
                continue
            if job.get("continue-on-error") is True:
                errors.append(f"{prefix}: job-level continue-on-error bypass")
            if is_static_false(job.get("if")):
                errors.append(f"{prefix}: unconditional false job condition")
            steps = job.get("steps")
            if not isinstance(steps, list) or not steps:
                errors.append(f"{prefix}: mandatory job steps missing")
                continue
            for index, step in enumerate(steps):
                if not isinstance(step, dict):
                    errors.append(f"{prefix}: malformed step at index {index}")
                    continue
                label = str(step.get("name") or step.get("id") or index)
                if step.get("continue-on-error") is True:
                    errors.append(f"{prefix}/{label}: step-level continue-on-error bypass")
                if is_static_false(step.get("if")):
                    errors.append(f"{prefix}/{label}: unconditional false step condition")
                command = step.get("run")
                if isinstance(command, str) and re.search(
                    r"\|\|\s*(?:true|echo\s+0|exit\s+0|:)(?:\s|$)", command
                ):
                    errors.append(f"{prefix}/{label}: shell success fallback may mask failure")
    return errors



def normalize_pr_event(payload: dict) -> dict | None:
    """Normalize documented GitHub and AtomGit/GitCode PR event payloads."""
    if not isinstance(payload, dict):
        return None
    pr = payload.get("pull_request")
    if isinstance(pr, dict):
        labels = pr.get("labels")
        body = pr.get("body")
    else:
        attrs = payload.get("object_attributes")
        if not isinstance(attrs, dict):
            return None
        labels = payload.get("labels")
        body = attrs.get("description")
    if not isinstance(labels, list) or not isinstance(body, str):
        return None
    normalized = []
    for item in labels:
        if isinstance(item, str) and item.strip():
            normalized.append({"name": item.strip()})
        elif isinstance(item, dict):
            name = item.get("name") or item.get("title")
            if isinstance(name, str) and name.strip():
                normalized.append({"name": name.strip()})
    return {"pull_request": {"labels": normalized, "body": body}}


def event_revisions(payload: dict) -> tuple[str, str]:
    """Read immutable PR base/head SHAs from documented AtomGit/GitCode payload shapes."""
    pr = payload.get("pull_request") if isinstance(payload, dict) else None
    if isinstance(pr, dict):
        base = pr.get("base") if isinstance(pr.get("base"), dict) else {}
        head = pr.get("head") if isinstance(pr.get("head"), dict) else {}
        return str(base.get("sha") or ""), str(head.get("sha") or "")
    attrs = payload.get("object_attributes") if isinstance(payload, dict) else None
    if isinstance(attrs, dict):
        base_obj = attrs.get("target_branch_commit")
        head_obj = attrs.get("last_commit")
        base = payload.get("git_target_branch_commit_no") or (
            base_obj.get("id") if isinstance(base_obj, dict) else ""
        )
        head = payload.get("git_commit_no") or (
            head_obj.get("id") if isinstance(head_obj, dict) else ""
        )
        return str(base or ""), str(head or "")
    return "", ""


def audit_gitcode_workflow(root: Path) -> list[str]:
    """Require the GitCode quality workflow to wire its fail-closed GOV-V2 gate."""
    file = root / ".gitcode/workflows/quality.yml"
    if not file.is_file():
        return ["BLOCKED: GitCode quality workflow missing"]
    try:
        workflow = yaml.safe_load(file.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        return [f"BLOCKED: GitCode quality workflow is unreadable or invalid: {exc}"]
    jobs = workflow.get("jobs") if isinstance(workflow, dict) else None
    if not isinstance(jobs, dict):
        return ["BLOCKED: GitCode quality workflow has no jobs mapping"]
    required = {"lint-and-test", "file-size-ratchet", "governance-assurance"}
    errors: list[str] = []
    # PyYAML also parses the unquoted YAML 1.1 key "on" as True.
    triggers = workflow.get("on", workflow.get(True))
    pr = triggers.get("pull_request") if isinstance(triggers, dict) else None
    filters = pr.get("types") if isinstance(pr, dict) else None
    if not isinstance(filters, list) or not all(item in filters for item in GITCODE_PR_FILTERS):
        errors.append("GitCode pull_request trigger must cover open, reopen, update, labeled and unlabeled")
    for name in sorted(required):
        job = jobs.get(name)
        if not isinstance(job, dict):
            errors.append(f"GitCode mandatory job missing: {name}")
            continue
        if job.get("continue-on-error") is True:
            errors.append(f"GitCode {name}: job-level continue-on-error bypass")
        if is_static_false(job.get("if")):
            errors.append(f"GitCode {name}: unconditional false job condition")
        steps = job.get("steps")
        if not isinstance(steps, list) or not steps:
            errors.append(f"GitCode {name}: mandatory steps missing")
            continue
        script = GITCODE_GATE_SCRIPTS.get(name)
        script_found = False
        regression_tests_found = False
        for index, step in enumerate(steps):
            if not isinstance(step, dict):
                errors.append(f"GitCode {name}: malformed step {index}")
                continue
            if step.get("continue-on-error") is True:
                errors.append(f"GitCode {name}: step {index} has continue-on-error bypass")
            if is_static_false(step.get("if")):
                errors.append(f"GitCode {name}: step {index} unconditional false step condition")
            run = step.get("run")
            if not isinstance(run, str):
                continue
            if re.search(r"\|\|\s*(?:true|echo\s+0|exit\s+0)\b", run):
                errors.append(f"GitCode {name}: step {index} may mask failure")
            if re.search(r"^\s*python3 -m unittest discover .*test_governance_assurance\.py", run, re.M):
                regression_tests_found = True
            if script and re.search(rf"^\s*python3\s+{re.escape(script)}(?:\s|$)", run, re.M):
                script_found = True
                env = step.get("env") or {}
                for key, value in (("ATOMGIT_EVENT_NAME", "${{ atomgit.event_name }}"),
                                   ("ATOMGIT_EVENT_PATH", "${{ atomgit.event_path }}")):
                    if not isinstance(env, dict) or env.get(key) != value:
                        errors.append(f"GitCode {name}: checker step must map {key} from AtomGit")
        if script and not script_found:
            errors.append(f"GitCode {name} must execute {script}")
        if name == "governance-assurance" and not regression_tests_found:
            errors.append("GitCode governance-assurance must run the governance regression tests")
    return errors


def run_git(root: Path, *args: str) -> bytes:
    return subprocess.run(
        ["git", "-C", str(root), *args], check=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    ).stdout


def changed_paths(root: Path, base: str, head: str) -> list[tuple[str, str]]:
    raw = run_git(root, "diff", "--name-status", "-z", "--find-renames", f"{base}...{head}")
    if raw and not raw.endswith(b"\0"):
        raise RuntimeError("incomplete git diff output")
    fields = [item.decode("utf-8") for item in raw.split(b"\0") if item]
    result: list[tuple[str, str]] = []
    i = 0
    while i < len(fields):
        status = fields[i]
        i += 1
        if status.startswith(("R", "C")):
            if i + 1 >= len(fields):
                raise RuntimeError("incomplete rename/copy record")
            result.extend([("D", fields[i]), ("A", fields[i + 1])])
            i += 2
        else:
            if i >= len(fields):
                raise RuntimeError("incomplete diff record")
            result.append((status, fields[i]))
            i += 1
    return result


def is_test(path: str) -> bool:
    p = PurePosixPath(path.replace("\\", "/"))
    return (
        bool(TEST_DIRS.intersection(p.parts))
        or p.name.startswith("test_")
        or any(p.name.endswith(suffix) for suffix in (
            ".test.ts", ".test.tsx", ".test.js", ".test.jsx",
            ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx",
        ))
    )


def is_baseline(path: str) -> bool:
    normalized = path.replace("\\", "/")
    if normalized == LEDGER:
        return False
    name = PurePosixPath(normalized).name.lower()
    return (
        normalized in PROTECTED_BASELINES
        or "baseline" in name and (
            normalized.startswith(("scripts/", ".qa/", "config/"))
            or name.endswith((".txt", ".json", ".yml", ".yaml", ".tsv"))
        )
    )


def contains_removed_assertion(line: str) -> bool:
    """Match assertion APIs in code while ignoring ordinary comments and quoted strings."""
    code = re.sub(
        r"""(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|//.*$|/\*.*?\*/""",
        " ",
        line,
    )
    return bool(ASSERTION.search(code))


def removed_test_assurance(root: Path, base: str, head: str,
                           changes: list[tuple[str, str]]) -> bool:
    modified = [path for status, path in changes if status == "M" and is_test(path)]
    if not modified:
        return False
    diff = run_git(root, "diff", "--unified=0", f"{base}...{head}", "--", *modified).decode("utf-8")
    return any(
        line.startswith("-") and not line.startswith("---") and contains_removed_assertion(line[1:])
        for line in diff.splitlines()
    )


def blob_sha(root: Path, revision: str, path: str) -> str | None:
    result = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "--verify", f"{revision}:{path}"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    return result.stdout.strip() if result.returncode == 0 else None


def validate_baseline_record(root: Path, changed: set[str], body: str,
                             base: str, head: str) -> list[str]:
    ids = re.findall(r"(?im)^\s*Baseline change record:\s*([A-Z][A-Z0-9_-]+)\s*$", body)
    if len(ids) != 1:
        return ["baseline changes require exactly one 'Baseline change record: <ID>'"]
    try:
        ledger = yaml.safe_load((root / LEDGER).read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        return [f"baseline ledger unavailable or invalid: {exc}"]
    if not isinstance(ledger, dict) or ledger.get("schema_version") != 2 or not isinstance(ledger.get("records"), list):
        return ["baseline ledger must use schema_version 2 and a records list"]
    records = ledger["records"]
    if any(not isinstance(item, dict) for item in records):
        return ["baseline ledger contains malformed records"]
    all_ids = [item.get("id") for item in records]
    if any(not isinstance(value, str) or not value for value in all_ids) or len(all_ids) != len(set(all_ids)):
        return ["baseline record IDs must be non-empty and unique"]
    selected = [item for item in records if item.get("id") == ids[0]]
    if len(selected) != 1:
        return [f"baseline record {ids[0]} must exist exactly once"]
    record = selected[0]
    required = ("files", "reason", "linked_issue", "owner", "reviewer",
                "before_commit_sha", "before_blob_shas", "after_blob_shas",
                "generated_by", "summary")
    errors = [f"baseline record missing {key}" for key in required if not record.get(key)]
    values = record.get("files")
    if not isinstance(values, list) or not all(isinstance(path, str) and path for path in values):
        errors.append("baseline record files must be a list of exact paths")
        declared: set[str] = set()
    else:
        declared = set(values)
        if len(declared) != len(values):
            errors.append("baseline record files must not contain duplicates")
    if declared != changed:
        errors.append(
            f"baseline record files must exactly match changed baselines "
            f"(missing={sorted(changed-declared)}, unexpected={sorted(declared-changed)})"
        )
    if record.get("before_commit_sha") != base:
        errors.append("baseline record before_commit_sha must equal PR base commit")
    for field, revision in (("before_blob_shas", base), ("after_blob_shas", head)):
        mapping = record.get(field)
        if not isinstance(mapping, dict) or set(mapping) != declared:
            errors.append(f"{field} must map every declared path exactly once")
            continue
        for path in sorted(declared):
            expected, actual = mapping.get(path), blob_sha(root, revision, path)
            if expected == "ABSENT":
                if actual is not None:
                    errors.append(f"{field}[{path}] says ABSENT but the file exists")
            elif not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{40}", expected):
                errors.append(f"{field}[{path}] must be a Git blob SHA or ABSENT")
            elif expected != actual:
                errors.append(f"{field}[{path}] does not match {revision}:{path}")
    return errors


def validate(root: Path, changes: list[tuple[str, str]], event: dict,
             base: str, head: str, assertions_removed: bool) -> list[str]:
    pr = event.get("pull_request")
    if not isinstance(pr, dict):
        return ["BLOCKED: pull_request event payload is missing"]
    labels = {item.get("name", "") for item in pr.get("labels", []) if isinstance(item, dict)}
    body = str(pr.get("body") or "")
    deleted_tests = {path for status, path in changes if status == "D" and is_test(path)}
    baselines = {path for _, path in changes if is_baseline(path)}
    changed = {path for _, path in changes}
    errors: list[str] = []
    if deleted_tests or assertions_removed:
        if "test-assurance-approved" not in labels:
            errors.append("test deletion/assertion removal requires maintainer label test-assurance-approved")
        if not re.search(r"(?im)^\s*Test assurance rationale:\s*\S+", body):
            errors.append("test deletion/assertion removal requires Test assurance rationale")
    if LEDGER in changed and not baselines:
        errors.append("baseline ledger cannot change without a matching protected baseline file")
    if baselines:
        if "ratchet-baseline-approved" not in labels:
            errors.append("baseline change requires maintainer label ratchet-baseline-approved")
        errors.extend(validate_baseline_record(root, baselines, body, base, head))
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path("."))
    args = parser.parse_args()
    root = args.repo_root.resolve()
    workflow_errors = audit_required_workflows(root) + audit_gitcode_workflow(root)
    event_name = (os.getenv("GITHUB_EVENT_NAME") or os.getenv("ATOMGIT_EVENT_NAME") or "").strip().lower()
    event_path = os.getenv("GITHUB_EVENT_PATH") or os.getenv("ATOMGIT_EVENT_PATH") or ""
    pr_event = event_name in {
        "pull_request", "pull_request_target", "merge_request",
        "merge_request_target", "mr", "pull request",
    }
    if not pr_event and event_name in {"push", "manual", "workflow_dispatch", "schedule", "scheduler", "push_hook"}:
        if workflow_errors:
            for error in workflow_errors:
                print(f"FAIL: {error}")
            return 1
        print("Admin governance assurance gate: skipped (non-PR event; workflow wiring audited).")
        return 0
    if not pr_event and not event_path:
        if workflow_errors:
            for error in workflow_errors:
                print(f"FAIL: {error}")
            return 1
        print("BLOCKED: event type is unknown and no event payload is available.")
        return 1
    if not event_path:
        print("BLOCKED: PR event payload path is required (GITHUB_EVENT_PATH/ATOMGIT_EVENT_PATH).")
        return 1
    try:
        payload = json.loads(Path(event_path).read_text(encoding="utf-8"))
        event = normalize_pr_event(payload)
        if event is None:
            raise RuntimeError("PR payload has no documented pull_request or object_attributes approval context")
        base = os.getenv("BASE_SHA", "").strip()
        head = os.getenv("HEAD_SHA", "").strip()
        payload_base, payload_head = event_revisions(payload)
        base = base or payload_base
        head = head or payload_head
        for revision in (base, head):
            if not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise RuntimeError("PR payload requires immutable 40-hex base/head commit SHAs")
            run_git(root, "rev-parse", "--verify", f"{revision}^{{commit}}")
        changes = changed_paths(root, base, head)
        assertions_removed = removed_test_assurance(root, base, head, changes)
        print(
            "Test assurance audit: "
            f"deleted_tests={sorted(p for status,p in changes if status == 'D' and is_test(p))}, "
            f"removed_assertions_or_skip_markers={assertions_removed}"
        )
        errors = workflow_errors + validate(root, changes, event, base, head, assertions_removed)
    except (OSError, subprocess.CalledProcessError, RuntimeError,
            UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors = workflow_errors + [f"BLOCKED: audit incomplete: {exc}"]
    if errors:
        for error in errors:
            print(f"FAIL: {error}")
        return 1
    print("Admin GOV-V2 GitHub/AtomGit governance assurance PASS.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
