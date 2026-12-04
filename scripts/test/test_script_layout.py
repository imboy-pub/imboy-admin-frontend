from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from scripts.check_script_layout import ROOT_ALLOWLIST, check


class ScriptLayoutTest(unittest.TestCase):
    def make_root(self, directory: str) -> Path:
        root = Path(directory)
        scripts = root / "scripts"
        scripts.mkdir()
        for name in ROOT_ALLOWLIST:
            (scripts / name).touch()
        (scripts / "README.md").write_text("# Scripts\n", encoding="utf-8")
        (scripts / "AGENTS.md").write_text("# Rules\n", encoding="utf-8")
        (scripts / "check_script_layout.py").write_text("# guard\n", encoding="utf-8")
        return root

    def test_accepts_current_allowlist_and_documentation_files(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = self.make_root(directory)
            self.assertEqual(check(root), [])

    def test_rejects_unregistered_root_script(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = self.make_root(directory)
            (root / "scripts" / "unexpected.sh").touch()
            errors = check(root)
            self.assertEqual(len(errors), 1)
            self.assertIn("unexpected.sh", errors[0])

    def test_rejects_missing_allowlisted_script(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = self.make_root(directory)
            (root / "scripts" / sorted(ROOT_ALLOWLIST)[0]).unlink()
            errors = check(root)
            self.assertEqual(len(errors), 1)
            self.assertIn("missing", errors[0])

    def test_rejects_missing_scripts_directory(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(check(Path(directory)), ["scripts/ directory is missing"])


if __name__ == "__main__":
    unittest.main()
