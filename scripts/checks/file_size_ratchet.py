#!/usr/bin/env python3
"""Enforce the Admin TypeScript file-size ratchet against the PR base."""
from __future__ import annotations

import argparse
from pathlib import PurePosixPath
import subprocess
import sys

PRODUCTION_LIMIT = 1200
TEST_LIMIT = 2000
GENERATED_SUFFIXES = (".d.ts", ".generated.ts", ".generated.tsx", ".gen.ts", ".gen.tsx")
EXCLUDED_PARTS = {"node_modules", "vendor", "dist", "build", "coverage", ".next"}


def run_git(root: str, *args: str, check: bool = True) -> str:
    result = subprocess.run(
        ["git", "-C", root, *args],
        check=False,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if check and result.returncode:
        raise RuntimeError(result.stderr.strip() or f"git {' '.join(args)} failed")
    return result.stdout


def included(path: str) -> bool:
    p = PurePosixPath(path)
    if p.suffix not in {".ts", ".tsx"} or path.endswith(GENERATED_SUFFIXES):
        return False
    if any(part in EXCLUDED_PARTS for part in p.parts):
        return False
    if path.startswith("src/i18n/generated/"):
        return False
    return True


def is_test(path: str) -> bool:
    p = PurePosixPath(path)
    return (
        any(part in {"test", "tests", "__tests__"} for part in p.parts)
        or ".test." in p.name
        or ".spec." in p.name
    )


def line_count(content: str) -> int:
    return len(content.splitlines())


def check(root: str, base_ref: str) -> list[str]:
    base = run_git(root, "rev-parse", "--verify", f"{base_ref}^{{commit}}").strip()
    head = run_git(root, "rev-parse", "HEAD").strip()
    changed = run_git(
        root, "diff", "--name-only", "--diff-filter=ACMR", f"{base}...{head}"
    ).splitlines()
    errors: list[str] = []
    for path in changed:
        if not included(path):
            continue
        current = line_count(run_git(root, "show", f"{head}:{path}"))
        limit = TEST_LIMIT if is_test(path) else PRODUCTION_LIMIT
        if current <= limit:
            continue
        base_blob = subprocess.run(
            ["git", "-C", root, "cat-file", "-e", f"{base}:{path}"],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        previous = (
            line_count(run_git(root, "show", f"{base}:{path}"))
            if base_blob.returncode == 0
            else 0
        )
        if current > previous:
            kind = "test" if is_test(path) else "production"
            errors.append(
                f"{kind} file {path}: {previous} -> {current} lines "
                f"(limit {limit}); oversized files may only shrink"
            )
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".")
    parser.add_argument("--base-ref", required=True)
    args = parser.parse_args()
    try:
        errors = check(args.root, args.base_ref)
    except RuntimeError as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 2
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        return 1
    print(
        f"PASS: changed TypeScript files respect the {PRODUCTION_LIMIT}/"
        f"{TEST_LIMIT}-line ratchet against {args.base_ref}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
