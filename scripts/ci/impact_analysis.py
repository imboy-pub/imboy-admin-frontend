#!/usr/bin/env python3
import argparse,fnmatch,hashlib,json,subprocess
from pathlib import Path
RULES={'admin':{'lint-typecheck':['src/**','tests/**','scripts/**','package.json','bun.lock','tsconfig*','eslint*','vite.config.*'],'unit-test':['src/**','tests/unit/**','tests/**','vitest.config.*','package.json','bun.lock'],'e2e':['src/**','tests/e2e/**','playwright.config.*','package.json','bun.lock'],'api-contract':['src/api/**','src/services/**','src/types/**','openapi/**','api-contract/**'],'security':['src/auth/**','src/security/**','src/crypto/**','package.json','bun.lock'],'build':['src/**','public/**','index.html','vite.config.*','package.json','bun.lock','Dockerfile*','docker/**']}}
FULL=['.github/workflows/**','scripts/ci/**','package.json','bun.lock','Dockerfile*','docker/**','deploy/**']
def match(path,pattern): return fnmatch.fnmatch(path,pattern) or (pattern.endswith('/**') and path.startswith(pattern[:-3]))
def classify(paths,family):
 rules=RULES[family]; affected=set(); reasons=[]; full=any(match(x,p) for x in paths for p in FULL)
 for path in paths:
  hits=[scope for scope,patterns in rules.items() if any(match(path,p) for p in patterns)]
  if not hits: full=True; reasons.append('unclassified path: '+path)
  affected.update(hits)
 if full: affected=set(rules)
 return sorted(affected),full,sorted(set(reasons))
def main():
 p=argparse.ArgumentParser();p.add_argument('--base',required=True);p.add_argument('--head',default='HEAD');p.add_argument('--repo-family',choices=RULES,required=True);p.add_argument('--output',default='ci-impact.json');a=p.parse_args()
 paths=sorted(set(filter(None,subprocess.check_output(['git','diff','--name-only','--diff-filter=ACDMRT',a.base+'...'+a.head],text=True).splitlines())))
 affected,full,reasons=classify(paths,a.repo_family); fingerprint=hashlib.sha256((a.repo_family+'\n'+a.base+'\n'+a.head+'\n'+'\n'.join(paths)).encode()).hexdigest()
 result={'schema_version':2,'repo_family':a.repo_family,'base':a.base,'head':a.head,'changed_paths':paths,'affected_scopes':affected,'full_suite_required':full,'full_suite_reasons':reasons,'impact_fingerprint':fingerprint,'policy':'scope-specific-v2; unknown paths and workflow/toolchain changes require full suite','note':'Impact classification is not a PASS receipt.'}
 Path(a.output).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
if __name__=='__main__':main()
