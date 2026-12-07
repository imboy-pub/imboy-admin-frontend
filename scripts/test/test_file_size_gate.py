import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from textwrap import dedent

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

    def check_pr_workflow(self, base, feature, event_sha, expected):
        # Replay the gate step including its event bindings. Calling check_range
        # alone would still pass these tests if CI switched back to the PR head.
        workflow = self.gate.parents[2] / ".github/workflows/quality.yml"
        step = re.search(r"(?m)^      - name: Check changed source files\n((?:^ {8,}.*\n|^\n)+)",
                         workflow.read_text()).group(1)
        bindings, command = step.split("        run: ", 1)
        if command.startswith("|\n"):
            command = dedent(command[2:])
        fields = {"github.event.pull_request.base.sha": base, "github.event.pull_request.head.sha": feature,
                  "github.event.before": "", "github.sha": event_sha}
        env = dict(os.environ, GITHUB_EVENT_NAME="pull_request", GITHUB_SHA=event_sha)
        for key, expr in re.findall(r"^ +([A-Z_]+): \$\{\{ (.*?) \}\}", bindings, re.M):
            env[key] = next((fields[name] for name in expr.split(" || ") if fields[name]), "")
        dest = self.repo / "scripts/ci/check_file_size_gate.py"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(self.gate.read_bytes())
        result = subprocess.run(["bash", "-ec", command], cwd=self.repo, env=env,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout + result.stderr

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

    def merge_feature(self, feature):
        self.git("switch", "-q", "main")
        self.git("-c", "commit.gpgsign=false", "merge", "-q", "--no-ff", "-m", "candidate", feature)

    def test_both_branches_shrink_but_the_merge_regrows_historical_debt(self):
        original = [f"// line {i}\n" for i in range(1500)]
        self.path.write_text("".join(original))
        ancestor = self.commit("1500 line common ancestor")
        self.git("branch", "feature")
        # Shared deletion, separate additions: Git merges both additions cleanly.
        self.path.write_text("".join(original[200:600] + ["// main\n"] * 100 + original[600:]))
        target = self.commit("target shrinks to 1400")
        self.git("switch", "-q", "feature")
        self.path.write_text("".join(original[200:1100] + ["// feature\n"] * 50 + original[1100:]))
        feature = self.commit("feature shrinks to 1350")
        self.check_range(ancestor, target, 0)
        self.check_range(ancestor, feature, 0)
        self.check_range(target, feature, 0)  # Original PR endpoints falsely pass.
        self.merge_feature(feature)
        counts = [len(self.git("show", f"{ref}:src/legacy.ts").splitlines())
                  for ref in (ancestor, target, feature, "HEAD")]
        self.assertEqual(counts, [1500, 1400, 1350, 1450])
        self.assertIn("1400 to 1450", self.check_range("HEAD^1", "HEAD", 1))
        candidate = self.git("rev-parse", "HEAD")
        self.assertIn("1400 to 1450", self.check_pr_workflow(target, feature, candidate, 1))
        self.git("switch", "-q", "feature")
        self.check_pr_workflow(target, feature, candidate, 2)
        self.check_pr_workflow(target, feature, feature, 2)

    def test_behind_feature_that_still_shrinks_in_merge_passes(self):
        self.path.write_text("// line\n" * 1500)
        self.commit("historical file")
        self.git("branch", "feature")
        (self.repo / "src/base-only.ts").write_text("// base\n")
        self.commit("advance target")
        self.git("switch", "-q", "feature")
        self.path.write_text("// line\n" * 1499)
        feature = self.commit("shrink")
        self.merge_feature(feature)
        self.assertIn("checked=1", self.check_range("HEAD^1", "HEAD", 0))

    def test_new_over_limit_production_and_test_files_fail_on_merge(self):
        self.path.write_text("// existing\n")
        self.commit("base")
        self.git("switch", "-qc", "feature")
        (self.repo / "src/new.ts").write_text("// production\n" * 1201)
        (self.repo / "src/new.test.ts").write_text("// test\n" * 2001)
        feature = self.commit("new files")
        self.merge_feature(feature)
        output = self.check_range("HEAD^1", "HEAD", 1)
        self.assertIn("NEW: src/new.ts has 1201 lines (limit 1200)", output)
        self.assertIn("NEW: src/new.test.ts has 2001 lines (limit 2000)", output)

    def test_conflict_leaves_no_candidate_to_check(self):
        self.path.write_text("// ancestor\n")
        self.commit("base")
        self.git("branch", "feature")
        self.path.write_text("// target\n")
        target = self.commit("conflicting target edit")
        self.git("switch", "-q", "feature")
        self.path.write_text("// feature\n")
        feature = self.commit("conflicting feature edit")
        self.git("switch", "-q", "main")
        merge = subprocess.run(["git", "merge", "--no-ff", "--no-edit", feature],
                               cwd=self.repo, capture_output=True)
        self.assertNotEqual(merge.returncode, 0)
        self.assertEqual(self.git("diff", "--name-only", "--diff-filter=U"), "src/legacy.ts")
        self.assertEqual(self.git("rev-parse", "HEAD"), target)
        self.check_range(target, "refs/pull/1/merge", 2)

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
