"""Tests for exact-SHA Admin contract receipt generation."""

import hashlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ci"))
from create_admin_contract_receipt import create  # noqa: E402


class AdminReceiptTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.report = Path(self.temp.name) / "report.xml"
        self.report.write_text('<testsuites tests="7" failures="0" skipped="0"><testsuite>' + "".join(
            f'<testcase name="case-{i}"/>' for i in range(7)
        ) + "</testsuite></testsuites>", encoding="utf-8")
        self.env = {
            "ADMIN_SHA": "a" * 40, "ADMIN_TREE": "b" * 40,
            "BACKEND_SHA": "c" * 40, "BACKEND_TREE": "d" * 40,
            "RUN_ID": "123", "RUN_ATTEMPT": "1",
            "EVENT_NAME": "workflow_dispatch", "REF_NAME": "main",
            "CONTRACT_OUTCOME": "success",
        }

    def test_receipt_binds_both_exact_revisions_and_report_digest(self):
        result = create(self.report, self.env)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["repositories"]["admin"]["commit"], "a" * 40)
        self.assertEqual(result["repositories"]["backend"]["commit"], "c" * 40)
        self.assertEqual(result["check"]["report_sha256"], hashlib.sha256(self.report.read_bytes()).hexdigest())
        self.assertEqual((result["check"]["passed"], result["check"]["failed"], result["check"]["skipped"]), (7, 0, 0))

    def test_rejects_non_dispatch_or_non_main_receipt(self):
        for key, value in (("EVENT_NAME", "push"), ("REF_NAME", "dev")):
            with self.subTest(key=key):
                env = {**self.env, key: value}
                with self.assertRaises(ValueError):
                    create(self.report, env)

    def test_rejects_invalid_or_missing_sha(self):
        for key in ("ADMIN_SHA", "ADMIN_TREE", "BACKEND_SHA", "BACKEND_TREE"):
            env = {**self.env, key: "short"}
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    create(self.report, env)

    def test_rejects_wrong_attempt_or_failed_contract_step(self):
        for key, value in (("RUN_ATTEMPT", "2"), ("CONTRACT_OUTCOME", "failure")):
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    create(self.report, {**self.env, key: value})

    def test_rejects_failed_or_skipped_cases(self):
        for fragment in ('<failure message="no"/>', '<skipped message="skip"/>'):
            self.report.write_text('<testsuites tests="7" failures="0" skipped="0"><testsuite>' + "".join(
                f'<testcase name="case-{i}">{fragment if i == 0 else ""}</testcase>' for i in range(7)
            ) + "</testsuite></testsuites>", encoding="utf-8")
            with self.subTest(fragment=fragment):
                with self.assertRaises(ValueError):
                    create(self.report, self.env)

    def test_rejects_wrong_case_count(self):
        self.report.write_text('<testsuites tests="1" failures="0" skipped="0"><testsuite><testcase name="one"/></testsuite></testsuites>', encoding="utf-8")
        with self.assertRaises(ValueError):
            create(self.report, self.env)

    def test_rejects_dtd_and_entity_declarations(self):
        self.report.write_text(
            '<!DOCTYPE testsuite [<!ENTITY x "expanded">]><testsuite>' +
            ''.join(f'<testcase name="case-{i}"/>' for i in range(7)) +
            '</testsuite></testsuites>',
            encoding="utf-8",
        )
        with self.assertRaisesRegex(ValueError, "DTD and entity"):
            create(self.report, self.env)


if __name__ == "__main__":
    unittest.main()
