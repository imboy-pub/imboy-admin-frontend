import importlib.util
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "admin_governance_controls",
    Path(__file__).parents[1] / "scripts/ci/check_governance_controls.py",
)
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)


class GovernanceControlsTests(unittest.TestCase):
    def make_root(self, workflow=None):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        (root / ".github/workflows").mkdir(parents=True)
        (root / ".github/workflows/quality.yml").write_text(
            workflow if workflow is not None else "\n".join(
                f"  {job}:\n    name: {job}\n    steps:\n      - run: echo ok"
                for job in sorted(guard.REQUIRED_JOBS)
            ),
            encoding="utf-8",
        )
        return root

    def test_required_jobs_present(self):
        self.assertEqual([], guard.workflow_errors(self.make_root()))

    def test_missing_security_job_fails(self):
        root = self.make_root("  react-lint:\n    steps: []\n")
        self.assertTrue(any("mandatory job missing" in e for e in guard.workflow_errors(root)))

    def test_job_level_continue_on_error_fails(self):
        root = self.make_root("\n".join(
            f"  {job}:\n    steps:\n      - run: echo ok\n        continue-on-error: true"
            if job == "secrets-scan" else f"  {job}:\n    steps:\n      - run: echo ok"
            for job in sorted(guard.REQUIRED_JOBS)
        ))
        self.assertTrue(any("continue-on-error" in e for e in guard.workflow_errors(root)))

    def test_masked_failure_fails(self):
        root = self.make_root("\n".join(
            f"  {job}:\n    steps:\n      - run: bun run test || true"
            if job == "react-lint" else f"  {job}:\n    steps:\n      - run: echo ok"
            for job in sorted(guard.REQUIRED_JOBS)
        ))
        self.assertTrue(any("success fallback" in e for e in guard.workflow_errors(root)))

    def test_deleted_e2e_test_requires_maintainer_and_rationale(self):
        changes = [("D", "tests/e2e/admin-user.spec.ts")]
        self.assertEqual(2, len(guard.validate_approvals(changes, {"pull_request": {}})))
        event = {"pull_request": {"body": "Test assurance approval: @maintainer\nTest assurance rationale: equivalent flow retained"}}
        self.assertEqual([], guard.validate_approvals(changes, event))

    def test_coverage_threshold_change_requires_maintainer_and_rationale(self):
        changes = [("M", "vitest.config.ts")]
        self.assertEqual(2, len(guard.validate_approvals(changes, {"pull_request": {}})))

    def test_baseline_manifest_change_requires_record(self):
        changes = [("M", "scripts/module-boundary/manifest.json")]
        self.assertEqual(3, len(guard.validate_approvals(changes, {"pull_request": {}})))
        event = {"pull_request": {"body": "Baseline approval: @maintainer\nBaseline change record: ADM-BASE-001\nBaseline update rationale: audited exception migration"}}
        self.assertEqual([], guard.validate_approvals(changes, event))


if __name__ == "__main__":
    unittest.main()
