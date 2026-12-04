#!/usr/bin/env python3
import argparse,hashlib,json,subprocess
from pathlib import Path
RULES={"admin":["src/","tests/","scripts/","package.json","bun.lock","tsconfig","vite.config","playwright.config",".github/workflows/"]}
FULL=[".github/workflows/","scripts/ci/","bun.lock","package.json","Dockerfile","docker/","deploy/"]
def main():
 p=argparse.ArgumentParser();p.add_argument("--base",required=True);p.add_argument("--head",default="HEAD");p.add_argument("--repo-family",choices=RULES,required=True);p.add_argument("--output",default="ci-impact.json");a=p.parse_args()
 paths=sorted(set(filter(None,subprocess.check_output(["git","diff","--name-only","--diff-filter=ACDMRT",a.base+"..."+a.head],text=True).splitlines())))
 full=any(x==q or x.startswith(q) for x in paths for q in FULL)
 scopes=["lint-typecheck","unit-test","e2e","api-contract","security","build"] if full else sorted(set(s for x in paths for s in (["lint-typecheck","unit-test","e2e","api-contract","security","build"] if any(x==q or x.startswith(q) or q in x for q in RULES[a.repo_family]) else [])))
 if paths and not scopes: full=True;scopes=["lint-typecheck","unit-test","e2e","api-contract","security","build"]
 report={"schema_version":1,"repo_family":a.repo_family,"base":a.base,"head":a.head,"changed_paths":paths,"affected_scopes":scopes,"full_suite_required":full,"impact_fingerprint":hashlib.sha256((a.repo_family+"\n"+a.base+"\n"+a.head+"\n"+"\n".join(paths)).encode()).hexdigest(),"policy":"conservative-v1; unknown/workflow/toolchain changes require full suite","note":"Impact analysis is not a PASS receipt; skipping requires independently verified trusted evidence."}
 Path(a.output).write_text(json.dumps(report,indent=2)+"\n");print(json.dumps(report,indent=2))
if __name__=="__main__":main()
