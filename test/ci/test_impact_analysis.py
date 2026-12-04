import importlib.util,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def load():
 s=importlib.util.spec_from_file_location('impact',ROOT/'scripts/ci/impact_analysis.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
class ImpactTests(unittest.TestCase):
 def test_admin_component_does_not_mark_all_scopes(self):
  m=load();scopes,full,_=m.classify(['src/components/Button.tsx'],'admin');self.assertFalse(full);self.assertIn('lint-typecheck',scopes);self.assertIn('unit-test',scopes);self.assertNotIn('e2e',scopes)
 def test_workflow_change_forces_full_suite(self):
  m=load();scopes,full,_=m.classify(['.github/workflows/ci.yml'],'admin');self.assertTrue(full);self.assertEqual(set(m.RULES['admin']),set(scopes))
 def test_unknown_path_forces_full_suite(self):
  m=load();scopes,full,reasons=m.classify(['unknown/new.file'],'admin');self.assertTrue(full);self.assertTrue(reasons)
if __name__=='__main__':unittest.main()
