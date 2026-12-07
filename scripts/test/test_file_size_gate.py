import unittest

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


if __name__ == "__main__":
    unittest.main()
