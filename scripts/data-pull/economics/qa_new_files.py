"""Run lint-new-file.mjs and strict validate.mjs on every economics/workforce file in the manifest (one at a time). Writes
manifests/economics_qa_results.json and prints failures. Usage: python qa_new_files.py [--only-new]"""
import json, subprocess, sys, os, re
import _lib as L
m = json.loads((L.MANIFEST_DIR / "economics.json").read_text(encoding="utf-8"))
root = L.ROOT
FILTER = re.compile(sys.argv[1]) if len(sys.argv) > 1 else None
res = {}
for e in m["entries"]:
    n = e["output_file"]
    if FILTER and not FILTER.search(n): continue
    lint = subprocess.run(["node", "scripts/data-pull/wiring/lint-new-file.mjs", n], cwd=root, capture_output=True, text=True)
    val = subprocess.run(["node", "scripts/data-quality/validate.mjs", "--file", f"public/data/{n}"], cwd=root, capture_output=True, text=True)
    lp = "PASS" in lint.stdout.splitlines()[-1] if lint.stdout.strip() else False
    vp = bool(re.search(r"^PASS", val.stdout, re.M))
    res[n] = {"lint": lp, "validate": vp}
    if not (lp and vp):
        res[n]["lint_tail"] = lint.stdout[-600:]; res[n]["validate_tail"] = val.stdout[-900:]
        print("FAIL", n, "lint", lp, "validate", vp, flush=True)
(L.MANIFEST_DIR / ("economics_qa_results.json" if not FILTER else "economics_qa_results_partial.json")).write_text(json.dumps(res, indent=1), encoding="utf-8")
print("checked", len(res), "failed", sum(1 for v in res.values() if not (v["lint"] and v["validate"])))
