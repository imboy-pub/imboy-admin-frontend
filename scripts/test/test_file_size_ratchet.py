from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "checks" / "file_size_ratchet.py"


class FileSizeRatchetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Ratchet Test")
        self.git("config", "user.email", "ratchet@example.invalid")
        (self.root / "src").mkdir()
        (self.root / "tests").mkdir()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def git(self, *args: str) -> str:
        result = subprocess.run(
            ["git", "-C", str(self.root), *args],
            check=True,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        return result.stdout

    def write_lines(self, path: str, count: int) -> None:
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("x\n" * count, encoding="utf-8")

    def commit(self, message: str) -> str:
        self.git("add", ".")
        self.git("commit", "--allow-empty", "-qm", message)
        return self.git("rev-parse", "HEAD").strip()

    def run_gate(self, base: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--root", str(self.root), "--base-ref", base],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

    def test_production_boundary_accepts_1200_and_rejects_new_1201(self) -> None:
        self.write_lines("src/valid.ts", 1200)
        base = self.commit("base")
        self.write_lines("src/new.ts", 1201)
        self.commit("new oversized production file")
        result = self.run_gate(base)
        self.assertEqual(1, result.returncode)
        self.assertIn("limit 1200", result.stderr)

    def test_test_boundary_accepts_2000_and_rejects_new_2001(self) -> None:
        self.write_lines("tests/valid.test.ts", 2000)
        base = self.commit("base")
        self.write_lines("tests/new.test.ts", 2001)
        self.commit("new oversized test file")
        result = self.run_gate(base)
        self.assertEqual(1, result.returncode)
        self.assertIn("limit 2000", result.stderr)

    def test_existing_oversized_file_may_shrink(self) -> None:
        self.write_lines("src/legacy.ts", 1300)
        base = self.commit("base")
        self.write_lines("src/legacy.ts", 1250)
        self.commit("shrink legacy file")
        self.assertEqual(0, self.run_gate(base).returncode)

    def test_existing_oversized_file_may_not_grow(self) -> None:
        self.write_lines("src/legacy.ts", 1300)
        base = self.commit("base")
        self.write_lines("src/legacy.ts", 1301)
        self.commit("grow legacy file")
        result = self.run_gate(base)
        self.assertEqual(1, result.returncode)
        self.assertIn("1300 -> 1301", result.stderr)

    def test_generated_and_vendor_files_are_excluded(self) -> None:
        base = self.commit("base")
        self.write_lines("src/model.generated.ts", 1500)
        self.write_lines("vendor/library.ts", 1500)
        self.commit("generated and vendored")
        self.assertEqual(0, self.run_gate(base).returncode)

    def test_unchanged_legacy_oversized_file_does_not_block(self) -> None:
        self.write_lines("src/legacy.ts", 1300)
        base = self.commit("base")
        self.write_lines("src/normal.ts", 10)
        self.commit("unrelated change")
        self.assertEqual(0, self.run_gate(base).returncode)


if __name__ == "__main__":
    unittest.main(verbosity=2)
