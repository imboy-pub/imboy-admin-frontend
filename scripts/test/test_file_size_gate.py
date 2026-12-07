import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.ci.check_file_size_gate import (
    PRODUCTION_LIMIT,
    TEST_LIMIT,
    evaluate_change,
    is_source_file,
    is_test_file,
    limit_for,
)


class AdminFileSizeGateTests(unittest.TestCase):
    def test_production_boundary(self):
        self.assertIsNone(evaluate_change("src/pages/example.tsx", None, PRODUCTION_LIMIT))
        self.assertIn("NEW", evaluate_change("src/pages/example.tsx", None, PRODUCTION_LIMIT + 1))

    def test_unit_and_e2e_test_boundaries(self):
        for path in ("src/pages/example.test.tsx", "e2e/login.spec.ts", "src/modules/example/__tests__/flow.ts"):
            self.assertEqual(limit_for(path), TEST_LIMIT)
            self.assertIsNone(evaluate_change(path, None, TEST_LIMIT))
            self.assertIn("NEW", evaluate_change(path, None, TEST_LIMIT + 1))

    def test_existing_over_limit_file_may_only_shrink(self):
        path = "src/pages/legacy.tsx"
        self.assertIsNone(evaluate_change(path, 1300, 1299))
        self.assertIn("GROW", evaluate_change(path, 1300, 1301))

    def test_source_scope_and_generated_exclusions(self):
        self.assertTrue(is_source_file("src/pages/example.tsx"))
        self.assertTrue(is_source_file("e2e/login.spec.ts"))
        self.assertFalse(is_source_file("src/generated/api.ts"))
        self.assertFalse(is_source_file("node_modules/example/index.ts"))
        self.assertFalse(is_source_file("docs/example.ts"))
        self.assertFalse(is_source_file("src/types/generated.d.ts"))

    def test_test_classifier(self):
        self.assertTrue(is_test_file("src/foo.test.ts"))
        self.assertTrue(is_test_file("playwright/login.ts"))
        self.assertFalse(is_test_file("src/pages/login.tsx"))


class AdminFileSizeGitTests(unittest.TestCase):
    gate = Path(__file__).resolve().parents[1] / "ci" / "check_file_size_gate.py"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "ratchet-test")
        self.git("config", "user.email", "ratchet@example.invalid")
        (self.repo / "src").mkdir()
        self.path = self.repo / "src/legacy.ts"

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, text=True).strip()

    def commit(self, name):
        self.git("add", "src")
        self.git("-c", "commit.gpgsign=false", "commit", "-qm", name)
        return self.git("rev-parse", "HEAD")

    def check_range(self, base, head, expected):
        result = subprocess.run(
            [sys.executable, str(self.gate), "--base", base, "--head", head],
            cwd=self.repo, text=True, capture_output=True,
        )
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout

    def test_two_independent_changes_cross_limit_on_merge(self):
        lines = [f"// line {i}\n" for i in range(1190)]
        self.path.write_text("".join(lines))
        fork = self.commit("fork")
        self.git("branch", "agent-b")
        self.path.write_text("// A\n" * 10 + "".join(lines))
        target = self.commit("agent A")
        self.git("switch", "-q", "agent-b")
        self.path.write_text("".join(lines) + "// B\n" * 10)
        branch = self.commit("agent B")
        self.check_range(fork, target, 0)
        self.check_range(fork, branch, 0)
        self.git("switch", "-q", "main")
        self.git("-c", "commit.gpgsign=false", "merge", "-q", "--no-ff", "-m", "test merge", branch)
        output = self.check_range("HEAD^1", "HEAD", 1)
        self.assertIn("1200 to 1210", output)

    def test_rename_preserves_debt_only_within_limit_class(self):
        self.path.write_text("// line\n" * 1300)
        initial = self.commit("historical file")
        renamed = self.repo / "src/renamed file.ts"
        self.path.rename(renamed)
        moved = self.commit("rename")
        self.check_range(initial, moved, 0)
        with renamed.open("a") as stream:
            stream.write("// more\n")
        self.check_range(initial, self.commit("growth after rename"), 1)
        test_file = self.repo / "src/foo.test.ts"
        renamed.rename(test_file)
        test_ref = self.commit("move to tests")
        test_file.rename(self.path)
        self.assertIn("NEW:", self.check_range(test_ref, self.commit("move to production"), 1))


if __name__ == "__main__":
    unittest.main()
