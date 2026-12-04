#!/usr/bin/env python3
"""Enforce the Admin scripts root allowlist.

Run from any working directory:
    python3 scripts/check_script_layout.py
"""
from __future__ import annotations

import argparse
from pathlib import Path
import sys

ROOT_ALLOWLIST = frozenset([
    "check-widget-asset-pairing.mts",
    "check_admin_role_backend_readiness.sh",
    "check_docker_images.sh",
    "check_gitleaks_result.py",
    "check_report_backend_readiness.sh",
    "check_ux_backend_readiness.sh",
    "collect_trivy_provenance.py",
    "e2e-backend.mts",
    "generate-third-party-licenses.mts",
    "generate-third-party-licenses.test.ts",
    "install_gitleaks.sh",
    "j02-acceptance.mjs",
    "j02-contract.mjs",
    "j02-runtime-probe.eval",
    "test_admin_entrypoint.py",
    "test_check_gitleaks_result.py",
    "test_collect_trivy_provenance.py",
    "test_install_gitleaks.py",
    "ts6-sidecar.sh",
    "verify-admin-build.mts",
    "w602-admin-acceptance-run.sh",
    "w602-trace-network-extract.mts",
    "widget-manifest.mts",
    "widget-verify.mts"
])


def check(root: Path) -> list[str]:
    scripts = root / "scripts"
    if not scripts.is_dir():
        return ["scripts/ directory is missing"]

    errors: list[str] = []
    actual = {
        path.name
        for path in scripts.iterdir()
        if path.is_file() and path.name not in {"README.md", "AGENTS.md"}
    }
    unexpected = sorted(actual - ROOT_ALLOWLIST - {"check_script_layout.py"})
    missing = sorted(ROOT_ALLOWLIST - actual)

    if unexpected:
        errors.append("unexpected scripts/ root files: " + ", ".join(unexpected))
    if missing:
        errors.append("allowlisted scripts/ root files missing: " + ", ".join(missing))
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    errors = check(args.root.resolve())
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        return 1
    print(f"scripts layout OK: {len(ROOT_ALLOWLIST)} existing root files allowlisted")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
