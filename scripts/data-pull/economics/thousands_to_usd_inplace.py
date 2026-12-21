"""One-off, idempotent: convert the 5 '$ thousands' ids in the already-written ABS and CBP/NES files to dollars IN PLACE
(data-integrity edited these files in place, so they are transformed rather than regenerated; the pull scripts now emit dollars natively)."""
import json, sys
import _lib as L
REN = {"abs_employer_firm_payroll_k": "abs_employer_firm_payroll", "abs_employer_firm_receipts_k": "abs_employer_firm_receipts",
       "abs_nonemployer_receipts_k": "abs_nonemployer_receipts", "cbp_annual_payroll_k": "cbp_annual_payroll", "nonemployer_receipts_k": "nonemployer_receipts"}
for name in ("geo_indicators_economics_abs_state_county_2018_2024.json", "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json"):
    p = L.DATA_DIR / name
    d = json.loads(p.read_text(encoding="utf-8")); n = 0
    for r in d:
        if r["indicator_id"] in REN:
            r["indicator_id"] = REN[r["indicator_id"]]
            for k in ("value", "moe", "raw_value_suppressed"):
                if r.get(k) is not None: r[k] = float(r[k]) * 1000
            r["unit"] = "usd"; r["indicator"] = r["indicator"].replace(" ($ thousands)", ""); n += 1
    L.write_json(p, d); print(name, "converted", n)
mp = L.MANIFEST_DIR / "economics_indicator_metadata.json"
meta = json.loads(mp.read_text(encoding="utf-8"))
for a, b in REN.items():
    if a in meta:
        e = meta.pop(a); e["unit"] = "usd"; e["scale"] = "usd"; e["indicator"] = e["indicator"].replace(" ($ thousands)", "")
        e["definition"] = e["definition"].replace("in $1,000", "(converted from $1,000 to dollars)"); meta[b] = e
mp.write_text(json.dumps(meta, indent=2, sort_keys=True), encoding="utf-8")
