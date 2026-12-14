#!/usr/bin/env python3
"""Create a fail-closed exact Admin/Backend contract receipt from CI outputs."""

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

SHA = re.compile(r"[0-9a-f]{40}")


def count_junit_cases(raw: bytes) -> tuple[int, int, int]:
    """Validate Bun's JUnit summary without invoking an XML entity-capable parser."""
    if len(raw) > 1024 * 1024:
        raise ValueError("oversized JUnit report")
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.IGNORECASE):
        raise ValueError("DTD and entity declarations are forbidden in JUnit reports")
    try:
        document = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("JUnit report must be UTF-8") from exc
    roots = re.findall(r"<testsuites\b([^>]*)>", document)
    if len(roots) != 1 or document.count("</testsuites>") != 1:
        raise ValueError("JUnit report must have exactly one testsuites root")
    def root_count(name):
        match = re.search(rf'\b{name}="([0-9]+)"', roots[0])
        if match is None:
            raise ValueError(f"JUnit root is missing {name} count")
        return int(match.group(1))
    collected = len(re.findall(r"<testcase\b", document))
    self_closed = len(re.findall(r"<testcase\b[^>]*?/>", document))
    failed = len(re.findall(r"<(?:failure|error)\b", document))
    skipped = len(re.findall(r"<skipped\b", document))
    if collected != self_closed:
        raise ValueError("successful JUnit cases must be self-closing testcase elements")
    if (root_count("tests"), root_count("failures"), root_count("skipped")) != (
        collected, failed, skipped
    ):
        raise ValueError("JUnit root counts do not match testcase elements")
    return collected, failed, skipped


def create(report: Path, env: dict[str, str]) -> dict:
    required = ("ADMIN_SHA", "ADMIN_TREE", "BACKEND_SHA", "BACKEND_TREE")
    for key in required:
        if not SHA.fullmatch(env.get(key, "")):
            raise ValueError(f"{key} must be a full lowercase commit/tree SHA")
    if (env.get("EVENT_NAME"), env.get("REF_NAME"), env.get("CONTRACT_OUTCOME")) != (
        "workflow_dispatch", "main", "success"
    ):
        raise ValueError("receipt requires a successful main workflow_dispatch run")
    run_id, attempt = env.get("RUN_ID", ""), env.get("RUN_ATTEMPT", "")
    if not run_id.isdigit() or int(run_id) < 1 or attempt != "1":
        raise ValueError("receipt requires a valid run id and first attempt")
    raw = report.read_bytes()
    collected, failed, skipped = count_junit_cases(raw)
    passed = collected - failed - skipped
    if (collected, passed, failed, skipped) != (7, 7, 0, 0):
        raise ValueError("cross-repo report must contain exactly 7 passed, 0 failed, 0 skipped tests")
    return {
        "schema_version": 1,
        "scope": "admin-backend-cross-repo-contract",
        "status": "PASS",
        "workflow": ".github/workflows/ci.yml",
        "event": "workflow_dispatch",
        "branch": "main",
        "run_id": int(run_id),
        "run_attempt": 1,
        "repositories": {
            "admin": {"full_name": "imboy-pub/imboy-admin-frontend", "commit": env["ADMIN_SHA"], "tree": env["ADMIN_TREE"]},
            "backend": {"full_name": "imboy-pub/imboy", "commit": env["BACKEND_SHA"], "tree": env["BACKEND_TREE"]},
        },
        "check": {
            "job": "lint-and-build",
            "step": "Cross-repo contract (7 required tests)",
            "outcome": "success",
            "collected": collected, "passed": passed, "failed": failed, "skipped": skipped,
            "report_sha256": hashlib.sha256(raw).hexdigest(),
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        receipt = create(args.report, dict(os.environ))
        args.output.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    except (OSError, ValueError) as exc:
        print(f"ADMIN_CONTRACT_RECEIPT_BLOCKED: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
