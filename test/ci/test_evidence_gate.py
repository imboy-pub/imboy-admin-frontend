import importlib.util,json,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def load():
 s=importlib.util.spec_from_file_location('gate',ROOT/'scripts/ci/evidence_gate.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
class GateTests(unittest.TestCase):
 def test_missing_receipt_fails_closed(self):
  m=load()
  with tempfile.TemporaryDirectory() as d:
   p=Path(d);(p/'impact').write_text(json.dumps({'head':'abc','impact_fingerprint':'x','affected_scopes':['unit']}));(p/'receipts').write_text('{"receipts":[]}');(p/'expected').write_text('{}')
   import contextlib,io
   old=m.sys.argv
   try:
    m.sys.argv=['gate','--impact',str(p/'impact'),'--receipts',str(p/'receipts'),'--expected',str(p/'expected')];
    with contextlib.redirect_stdout(io.StringIO()):self.assertEqual(1,m.main())
   finally:m.sys.argv=old
if __name__=='__main__':unittest.main()
