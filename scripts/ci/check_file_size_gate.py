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
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import PurePosixPath

PRODUCTION_LIMIT = 1200
TEST_LIMIT = 2000
SOURCE_SUFFIXES = {".ts", ".tsx", ".js", ".jsx"}
TEST_DIRS = {"test", "tests", "__tests__", "e2e", "playwright"}
EXCLUDED_PARTS = {"node_modules", "dist", "coverage", "vendor", "generated"}


def run_git(*args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(["git", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)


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


def changed_paths(base: str, head: str) -> Iterator[tuple[str | None, str]]:
    data = run_git(
        "diff", "--name-status", "-z", "--find-renames", "--diff-filter=AMRT",
        base, head, "--", "src", "e2e", "tests", "playwright",
    ).stdout
    if data and not data.endswith(b"\0"):
        raise RuntimeError("incomplete git diff record")
    fields = iter(data.split(b"\0")[:-1])
    for status in fields:
        path = os.fsdecode(next(fields))
        if status.startswith(b"R"):
            yield path, os.fsdecode(next(fields))
        else:
            yield None if status == b"A" else path, path


def content_at(revision: str, path: str) -> bytes:
    return run_git("cat-file", "blob", f"{revision}:{path}").stdout


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    args = parser.parse_args()

    try:
        base = run_git("rev-parse", "--verify", "--end-of-options", f"{args.base}^{{commit}}").stdout.decode().strip()
        head = run_git("rev-parse", "--verify", "--end-of-options", f"{args.head}^{{commit}}").stdout.decode().strip()
        violations: list[str] = []
        checked = 0
        for old_path, path in changed_paths(base, head):
            if not is_source_file(path):
                continue
            old_lines = None
            if old_path and is_source_file(old_path) and limit_for(old_path) == limit_for(path):
                old_lines = line_count(content_at(base, old_path))
            new_lines = line_count(content_at(head, path))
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
    except (subprocess.CalledProcessError, OSError, RuntimeError) as exc:
        detail = getattr(exc, "stderr", b"")
        if detail:
            print(detail.decode("utf-8", errors="replace"), file=sys.stderr)
        print(f"BLOCKED: file-size scan could not complete: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
