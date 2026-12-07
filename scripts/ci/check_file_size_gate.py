#!/usr/bin/env python3
"""Changed-file size ratchet for handwritten Admin frontend sources.

Production source: 1200 lines.
Tests (test/spec files and test/e2e/playwright directories): 2000 lines.

Only changed files are evaluated. Existing over-limit files may be edited only
when their line count does not increase. Missing revisions or incomplete git
diffs are errors, never an empty PASS.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import PurePosixPath

PRODUCTION_LIMIT = 1200
TEST_LIMIT = 2000
SOURCE_SUFFIXES = {".ts", ".tsx", ".js", ".jsx"}
TEST_DIRS = {"test", "tests", "__tests__", "e2e", "playwright"}
EXCLUDED_PARTS = {"node_modules", "dist", "coverage", "vendor", "generated"}


def run_git(*args: str, check: bool = True) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(["git", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=check)


def is_source_file(path: str) -> bool:
    p = PurePosixPath(path)
    if p.suffix not in SOURCE_SUFFIXES or not p.parts:
        return False
    if p.parts[0] not in {"src", "e2e", "tests", "playwright"}:
        return False
    if any(part in EXCLUDED_PARTS for part in p.parts):
        return False
    if p.name.endswith(".d.ts"):
        return False
    return True


def is_test_file(path: str) -> bool:
    p = PurePosixPath(path)
    return bool(TEST_DIRS.intersection(p.parts)) or any(
        p.name.endswith(suffix) for suffix in (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx", ".test.js", ".test.jsx", ".spec.js", ".spec.jsx")
    )


def line_count(data: bytes) -> int:
    return len(data.decode("utf-8", errors="replace").splitlines())


def limit_for(path: str) -> int:
    return TEST_LIMIT if is_test_file(path) else PRODUCTION_LIMIT


def evaluate_change(path: str, old_lines: int | None, new_lines: int) -> str | None:
    limit = limit_for(path)
    if new_lines <= limit:
        return None
    if old_lines is None:
        return f"NEW: {path} has {new_lines} lines (limit {limit})"
    if new_lines > old_lines:
        return f"GROW: {path} grew from {old_lines} to {new_lines} lines (limit {limit})"
    return None


def changed_paths(base: str, head: str) -> list[str]:
    result = run_git("diff", "--name-only", "-z", "--diff-filter=ACMR", f"{base}...{head}", "--", "src", "e2e", "tests", "playwright")
    return [item.decode("utf-8") for item in result.stdout.split(b"\0") if item]


def content_at(revision: str, path: str) -> bytes | None:
    exists = run_git("cat-file", "-e", f"{revision}:{path}", check=False)
    if exists.returncode != 0:
        return None
    return run_git("show", f"{revision}:{path}").stdout


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    args = parser.parse_args()

    try:
        run_git("rev-parse", "--verify", f"{args.base}^{{commit}}")
        run_git("rev-parse", "--verify", f"{args.head}^{{commit}}")
        paths = changed_paths(args.base, args.head)
        violations: list[str] = []
        checked = 0
        for path in paths:
            if not is_source_file(path):
                continue
            new_data = content_at(args.head, path)
            if new_data is None:
                raise RuntimeError(f"changed source missing at head revision: {path}")
            old_data = content_at(args.base, path)
            old_lines = line_count(old_data) if old_data is not None else None
            new_lines = line_count(new_data)
            checked += 1
            violation = evaluate_change(path, old_lines, new_lines)
            if violation:
                violations.append(violation)

        print(f"File-size ratchet: production={PRODUCTION_LIMIT}, tests={TEST_LIMIT}; changed source files checked={checked}")
        if violations:
            for item in violations:
                print(f"FAIL: {item}")
            return 1
        print("PASS: no new over-limit source files and no growth in existing over-limit files")
        return 0
    except (subprocess.CalledProcessError, RuntimeError) as exc:
        detail = getattr(exc, "stderr", b"")
        if detail:
            print(detail.decode("utf-8", errors="replace"), file=sys.stderr)
        print(f"BLOCKED: file-size scan could not complete: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
