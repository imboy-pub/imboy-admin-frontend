"""Regression tests for Admin test assurance and baseline approval controls."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import yaml

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "admin_governance", ROOT / "scripts/ci/check_governance_assurance.py"
)
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class AdminGovernanceAssuranceTests(unittest.TestCase):
    def git_fixture(self, before: str, after: str, filename: str = "src/features/foo.test.tsx"):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.name", "GOV Test"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.email", "gov@example.invalid"], check=True)
        path = root / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(before, encoding="utf-8")
        subprocess.run(["git", "-C", str(root), "add", "."], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-qm", "base"], check=True)
        base = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
        path.write_text(after, encoding="utf-8")
        subprocess.run(["git", "-C", str(root), "add", "."], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-qm", "change"], check=True)
        head = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
        return tmp, root, base, head

    def test_required_workflow_audit_rejects_missing_security_and_e2e_jobs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workflows = root / ".github/workflows"
            workflows.mkdir(parents=True)
            (workflows / "quality.yml").write_text(
                "jobs:\n"
                "  react-lint:\n    steps:\n      - run: bun run lint\n"
                "  governance-adapter:\n    steps:\n      - run: node audit.mjs\n"
                "  file-size-ratchet:\n    steps:\n      - run: python gate.py\n"
                "  secrets-scan:\n    steps:\n      - run: gitleaks detect\n",
                encoding="utf-8",
            )
            (workflows / "ci.yml").write_text(
                "jobs:\n"
                "  lint-and-build:\n    steps:\n      - run: bun run check\n"
                "  docker-images:\n    steps:\n      - run: docker build .\n"
                "  dco-check:\n    steps:\n      - run: git log\n",
                encoding="utf-8",
            )
            (workflows / "security-scan.yml").write_text(
                "jobs:\n"
                "  semgrep:\n    steps:\n      - run: semgrep scan .\n"
                "  trivy:\n    steps:\n      - run: trivy fs .\n",
                encoding="utf-8",
            )
            (workflows / "admin-e2e.yml").write_text("jobs: {}\n", encoding="utf-8")
            errors = gate.audit_required_workflows(root)
            self.assertTrue(any("security-scan" in item and "mandatory job missing" in item for item in errors), errors)
            self.assertTrue(any("admin-e2e.yml/e2e" in item for item in errors), errors)

    def test_required_workflow_audit_rejects_bypasses(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workflows = root / ".github/workflows"
            workflows.mkdir(parents=True)
            definitions = {
                "quality.yml": {
                    "react-lint": "bun run lint || true",
                    "governance-adapter": "node audit.mjs",
                    "file-size-ratchet": "python gate.py",
                    "secrets-scan": "gitleaks detect",
                },
                "ci.yml": {
                    "lint-and-build": "bun run check",
                    "docker-images": "docker build .",
                    "dco-check": "git log",
                },
                "security-scan.yml": {
                    "semgrep": "semgrep scan .",
                    "trivy": "trivy fs .",
                    "security-scan": "echo scanners completed",
                },
                "admin-e2e.yml": {"e2e": "playwright test"},
            }
            for filename, jobs in definitions.items():
                body = "jobs:\n"
                for name, command in jobs.items():
                    body += f"  {name}:\n"
                    if filename == "ci.yml" and name == "docker-images":
                        body += "    continue-on-error: true\n"
                    body += f"    steps:\n      - run: {command}\n"
                (workflows / filename).write_text(body, encoding="utf-8")
            errors = gate.audit_required_workflows(root)
            self.assertTrue(any("shell success fallback" in item for item in errors), errors)
            self.assertTrue(any("job-level continue-on-error" in item for item in errors), errors)

    def test_atomgit_pull_request_payload_normalizes_labels_body_and_shas(self):
        payload = {
            "event_type": "merge_request",
            "git_commit_no": "b" * 40,
            "git_target_branch_commit_no": "a" * 40,
            "labels": [{"name": "test-assurance-approved"}],
            "object_attributes": {
                "iid": 27,
                "description": "Test assurance rationale: reviewed replacement.",
            },
        }
        event = gate.normalize_pr_event(payload)
        self.assertEqual(
            {"pull_request": {
                "labels": [{"name": "test-assurance-approved"}],
                "body": "Test assurance rationale: reviewed replacement.",
            }},
            event,
        )
        self.assertEqual(("a" * 40, "b" * 40), gate.event_revisions(payload))

    def test_atomgit_pull_request_payload_missing_labels_fails_closed(self):
        payload = {
            "event_type": "merge_request",
            "git_commit_no": "b" * 40,
            "git_target_branch_commit_no": "a" * 40,
            "object_attributes": {"iid": 27, "description": ""},
        }
        self.assertIsNone(gate.normalize_pr_event(payload))

    def test_atomgit_context_pull_request_payload_is_supported(self):
        payload = {"pull_request": {
            "body": "Test assurance rationale: approved.",
            "labels": [{"name": "test-assurance-approved"}],
            "base": {"sha": "a" * 40},
            "head": {"sha": "b" * 40},
        }}
        self.assertEqual(("a" * 40, "b" * 40), gate.event_revisions(payload))
        self.assertIn("test-assurance-approved", {
            x["name"] for x in gate.normalize_pr_event(payload)["pull_request"]["labels"]
        })

    def test_atomgit_non_pr_event_does_not_require_pr_approval_payload(self):
        self.assertEqual(
            ("", ""),
            gate.event_revisions({"ref": "refs/heads/main", "after": "b" * 40}),
        )

    def test_admin_workflow_rejects_static_false_at_job_and_step(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workflow = root / ".github/workflows/admin-e2e.yml"
            workflow.parent.mkdir(parents=True)
            for condition in ("${{ false }}", "${{ 0 }}", "${{false}}", False):
                with self.subTest(condition=condition):
                    job = {"if": condition, "steps": [{"if": condition, "run": "playwright test"}]}
                    workflow.write_text(yaml.safe_dump({"jobs": {"e2e": job}}), encoding="utf-8")
                    errors = gate.audit_required_workflows(root)
                    self.assertIn(".github/workflows/admin-e2e.yml/e2e: unconditional false job condition", errors)
                    self.assertIn(".github/workflows/admin-e2e.yml/e2e/0: unconditional false step condition", errors)

    def test_gitcode_workflow_uses_trigger_filters_and_checker_step_context(self):
        path = Path(".gitcode/workflows/quality.yml")
        self.assertEqual([], gate.audit_gitcode_workflow(ROOT))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / path).parent.mkdir(parents=True)
            workflow = yaml.safe_load((ROOT / path).read_text(encoding="utf-8"))
            triggers = workflow.get("on", workflow.get(True))
            triggers["pull_request"]["types"].remove("update")
            job = workflow["jobs"]["file-size-ratchet"]
            step = next(s for s in job["steps"] if "check_file_size_gate.py" in s.get("run", ""))
            job["if"] = "${{ false }}"
            step["if"] = "${{ 0 }}"
            del step["env"]["ATOMGIT_EVENT_PATH"]
            (root / path).write_text(yaml.safe_dump(workflow), encoding="utf-8")
            errors = gate.audit_gitcode_workflow(root)
            for expected in ("trigger", "unconditional false job", "unconditional false step", "ATOMGIT_EVENT_PATH"):
                self.assertTrue(any(expected in error for error in errors), (expected, errors))

    def test_github_governance_runs_when_pr_approval_inputs_change(self):
        workflow = yaml.safe_load((ROOT / ".github/workflows/governance-assurance.yml").read_text(encoding="utf-8"))
        triggers = workflow.get("on", workflow.get(True))
        self.assertTrue({"opened", "reopened", "synchronize", "edited", "labeled", "unlabeled"}
                        .issubset(triggers["pull_request"]["types"]))

    def test_atomgit_event_names_at_the_workflow_entry_points(self):
        workflow = yaml.safe_load((ROOT / ".gitcode/workflows/quality.yml").read_text(encoding="utf-8"))
        size_command = next(
            step["run"] for step in workflow["jobs"]["file-size-ratchet"]["steps"]
            if "check_file_size_gate.py" in step.get("run", "")
        )
        governance = [sys.executable, str(ROOT / "scripts/ci/check_governance_assurance.py")]
        for event, expected_success in (("Manual", True), ("Push", True), ("MR", False), ("", False)):
            with self.subTest(event=event):
                env = {k: v for k, v in os.environ.items() if k not in {
                    "GITHUB_EVENT_NAME", "GITHUB_EVENT_PATH", "BASE_SHA", "HEAD_SHA",
                }}
                env.update(ATOMGIT_EVENT_NAME=event, ATOMGIT_EVENT_PATH="")
                for cmd in (governance, ["bash", "-c", size_command]):
                    proc = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)
                    self.assertEqual(expected_success, proc.returncode == 0, proc.stdout + proc.stderr)

    def test_gitcode_workflow_requires_governance_job(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workflow = root / ".gitcode/workflows/quality.yml"
            workflow.parent.mkdir(parents=True)
            workflow.write_text("jobs:\n  lint-and-test:\n    steps:\n      - run: bun test\n", encoding="utf-8")
            errors = gate.audit_gitcode_workflow(root)
            self.assertTrue(any("governance-assurance" in item for item in errors), errors)

    def test_gitcode_workflow_requires_changed_file_size_ratchet(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workflow = root / ".gitcode/workflows/quality.yml"
            workflow.parent.mkdir(parents=True)
            workflow.write_text(
                "jobs:\n"
                "  lint-and-test:\n    steps:\n      - run: bun run test\n"
                "  governance-assurance:\n    steps:\n"
                "      - run: python3 test_governance_assurance.py\n"
                "      - run: python3 check_governance_assurance.py\n"
                "      - run: echo $ATOMGIT_EVENT_PATH\n",
                encoding="utf-8",
            )
            errors = gate.audit_gitcode_workflow(root)
            self.assertTrue(any("file-size-ratchet" in item for item in errors), errors)

    def test_vitest_and_playwright_assertion_removals_are_detected(self):
        for assertion in (
            "    expect(actual).toBe(expected);\n",
            "    expect(actual).toEqual(expected);\n",
            "    expectTypeOf(actual).toMatchTypeOf(expected);\n",
            "    assert.equal(actual, expected);\n",
            "    expect(page).toHaveURL('/home');\n",
            "    test.skip('not ready', () => {});\n",
            "    it.only('focused test', () => {});\n",
        ):
            with self.subTest(assertion=assertion):
                tmp, root, base, head = self.git_fixture(
                    "it('renders', () => {\n" + assertion + "});\n",
                    "it('renders', () => {});\n",
                )
                try:
                    self.assertTrue(gate.removed_test_assurance(
                        root, base, head, [("M", "src/features/foo.test.tsx")]
                    ), assertion)
                finally:
                    tmp.cleanup()

    def test_multiline_jest_vitest_matcher_family_and_node_assert_methods_are_detected(self):
        for assertion in (
            "    expect(result)\n      .toMatchObject(expected);\n",
            "    expect(result)\n      .toHaveProperty('id', expected);\n",
            "    expect(result)\n      .toBeDefined();\n",
            "    expect(result)\n      .toBeNull();\n",
            "    expect(result)\n      .toBeGreaterThan(0);\n",
            "    expect(result)\n      .toThrowError();\n",
            "    assert.deepStrictEqual(actual, expected);\n",
            "    assert.notStrictEqual(actual, expected);\n",
            "    assert.doesNotThrow(() => run());\n",
        ):
            with self.subTest(assertion=assertion):
                before = "it('case', () => {\n" + assertion + "});\n"
                after = "it('case', () => {});\n"
                tmp, root, base, head = self.git_fixture(before, after)
                try:
                    self.assertTrue(gate.removed_test_assurance(
                        root, base, head, [("M", "src/features/foo.test.tsx")]
                    ), assertion)
                finally:
                    tmp.cleanup()

    def test_assertion_text_in_comments_and_strings_is_not_treated_as_code(self):
        for line in (
            "    // expect(result).toEqual(expected);\n",
            "    const note = 'expect(result).toEqual(expected)';\n",
            '    const note = "assert.deepStrictEqual(a, b)";\n',
            "    /* expect(result).toEqual(expected); */\n",
        ):
            with self.subTest(line=line):
                self.assertFalse(gate.contains_removed_assertion(line))

    def test_assertion_removed_from_non_test_source_is_not_test_assurance_event(self):
        tmp, root, base, head = self.git_fixture(
            "export function check() { expect(value).toEqual(expected); }\n",
            "export function check() {}\n",
            filename="src/features/foo.ts",
        )
        try:
            self.assertFalse(gate.removed_test_assurance(
                root, base, head, [("M", "src/features/foo.ts")]
            ))
        finally:
            tmp.cleanup()

    def test_test_file_patterns_cover_src_and_playwright(self):
        for path in (
            "src/pages/Foo.test.tsx", "src/pages/Foo.spec.ts",
            "tests/unit/foo.test.ts", "e2e/login.spec.ts",
            "playwright/auth.spec.ts",
        ):
            with self.subTest(path=path):
                self.assertTrue(gate.is_test(path))

    def test_test_assurance_requires_approval_label_and_rationale(self):
        errors = gate.validate(
            Path("."), [("M", "src/foo.test.tsx")], {"pull_request": {}},
            "a", "b", True,
        )
        self.assertTrue(any("test-assurance-approved" in error for error in errors), errors)
        self.assertTrue(any("Test assurance rationale" in error for error in errors), errors)

    def test_approved_test_assurance_change_passes(self):
        event = {"pull_request": {
            "labels": [{"name": "test-assurance-approved"}],
            "body": "Test assurance rationale: replaced with stronger assertions.",
        }}
        self.assertEqual([], gate.validate(
            Path("."), [("M", "src/foo.test.tsx")], event, "a", "b", True
        ))

    def test_admin_ratchet_policy_files_are_protected(self):
        for path in (
            ".gitleaks.toml",
            ".gitcode/workflows/quality.yml",
            "scripts/ci/check_file_size_gate.py",
        ):
            with self.subTest(path=path):
                self.assertTrue(gate.is_baseline(path))

    def test_quality_workflow_policy_edit_is_not_a_ratchet_baseline_change(self):
        self.assertFalse(gate.is_baseline(".github/workflows/quality.yml"))

    def test_baseline_change_requires_label_and_exact_record(self):
        path = ".gitleaks.toml"
        tmp, root, base, head = self.git_fixture("old\n", "new\n", path)
        try:
            before = gate.blob_sha(root, base, path)
            after = gate.blob_sha(root, head, path)
            ledger = root / gate.LEDGER
            ledger.parent.mkdir(parents=True)
            ledger.write_text(yaml.safe_dump({
                "schema_version": 2,
                "records": [{
                    "id": "ADMIN-BASELINE-001",
                    "files": [path],
                    "reason": "reviewed allowlist change",
                    "linked_issue": "#1",
                    "owner": "admin",
                    "reviewer": "maintainer",
                    "before_commit_sha": base,
                    "before_blob_shas": {path: before},
                    "after_blob_shas": {path: after},
                    "generated_by": "pinned gitleaks configuration review",
                    "summary": "updated one reviewed allowlist entry",
                }],
            }), encoding="utf-8")
            event = {"pull_request": {
                "labels": [{"name": "ratchet-baseline-approved"}],
                "body": "Baseline change record: ADMIN-BASELINE-001",
            }}
            self.assertEqual([], gate.validate_baseline_record(
                root, {path}, "Baseline change record: ADMIN-BASELINE-001", base, head
            ))
            self.assertEqual([], gate.validate(root, [("M", path)], event, base, head, False))
        finally:
            tmp.cleanup()

    def test_baseline_ledger_cannot_change_alone(self):
        errors = gate.validate(
            Path("."), [("M", gate.LEDGER)], {"pull_request": {}}, "a", "b", False
        )
        self.assertTrue(any("ledger cannot change without" in error for error in errors), errors)

    def test_baseline_record_rejects_mismatched_blob_sha(self):
        path = ".gitleaks.toml"
        tmp, root, base, head = self.git_fixture("old\n", "new\n", path)
        try:
            ledger = root / gate.LEDGER
            ledger.parent.mkdir(parents=True)
            ledger.write_text(yaml.safe_dump({
                "schema_version": 2,
                "records": [{
                    "id": "ADMIN-BASELINE-002", "files": [path],
                    "reason": "reason", "linked_issue": "#2", "owner": "admin",
                    "reviewer": "maintainer", "before_commit_sha": base,
                    "before_blob_shas": {path: gate.blob_sha(root, base, path)},
                    "after_blob_shas": {path: "a" * 40},
                    "generated_by": "pinned tool", "summary": "summary",
                }],
            }), encoding="utf-8")
            errors = gate.validate_baseline_record(
                root, {path}, "Baseline change record: ADMIN-BASELINE-002", base, head
            )
            self.assertTrue(any("does not match" in error for error in errors), errors)
        finally:
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main(verbosity=2)
