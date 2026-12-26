"""Compare the staged Nebraska 7(a) and 504 state totals (loan count and gross approval dollars) with SBA's PUBLISHED approvals-by-congressional-district reports
(data.sba.gov datasets 7a-504-activity-reports-fy2022-year-end and ...-fy2025-year-end; Nebraska = districts NE-01, NE-02, NE-03). FY2018-FY2025.
The reports are as of each fiscal year end (2022-09-30 and 2025-09-30); the staged FOIA file is as of 2026-09-30, so later additions can differ slightly for the newest year.
Adds 'published_comparison' to fix-reports/econ-dev-credit-verification.json (loans part)."""
import io, json, urllib.request
from pathlib import Path
import pandas as pd
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / "public" / "data"
REP = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
UA = {"User-Agent": "NebraskaEquityAtlas-research (public open-data pull)"}
B = "https://data.sba.gov/sites/default/files/distribution/"
SRC = {"fy2025_report": B + "SBA-OCA-CKAN-002/approvalsbycongdistactivity-fy2025-20250930.xlsx", "fy2022_report": B + "SBA-OCA-CKAN-004/sba-approvals-by-congressional-district-as-of-220930.xlsx"}
pub = {}   # (program, fy) -> {report: (n, usd)}
for rep, u in SRC.items():
    xl = pd.ExcelFile(io.BytesIO(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=120).read()))
    for prog, sh in (("7A", "7(a)"), ("504", "504")):
        df = xl.parse(sh, header=None, dtype=str).fillna("")
        hdr = df.iloc[0].tolist(); ne = df[df[0].str.match(r"^NE - 0[123]$")]
        assert len(ne) == 3, (rep, sh, len(ne))
        for j, h in enumerate(hdr):
            if str(h).endswith(" #"):
                fy = int(str(h)[:4]); n = sum(int(float(x)) for x in ne[j]); usd = sum(float(x) for x in ne[j + 1])
                pub.setdefault((prog, fy), {})[rep] = (n, usd)
st = {}
for r in json.loads((DATA / "geo_indicators_econdev_credit_sba_loans_state_county_2010_2026.json").read_text(encoding="utf-8")):
    if r["geo_type"] == "state":
        p = "7A" if r["indicator_id"].startswith("sba7a") else "504"
        if r["indicator_id"].endswith("_loans"): st[(p, r["year"], "n")] = r["value"]
        if r["indicator_id"].endswith("gross_approval_usd"): st[(p, r["year"], "usd")] = r["value"]
rows = []
for (prog, fy), reps in sorted(pub.items()):
    for rep, (n, usd) in reps.items():
        sn, su = st[(prog, fy, "n")], st[(prog, fy, "usd")]
        rows.append({"program": prog, "fiscal_year": fy, "report": rep, "published_loans": n, "staged_loans": sn, "published_usd": usd, "staged_usd": su, "loans_equal": n == sn, "usd_equal": abs(usd - su) < 1,
                     "usd_ratio_staged_to_published": round(su / usd, 4)})
summ = {"cells": len(rows), "equal_both": sum(1 for r in rows if r["loans_equal"] and r["usd_equal"]), "rows": rows}
out = REP / "econ-dev-credit-verification.json"; v = json.loads(out.read_text(encoding="utf-8")); v["loans"]["published_comparison"] = summ; v["loans"].pop("published_totals", None)
out.write_text(json.dumps(v, indent=1), encoding="utf-8")
print(summ["cells"], summ["equal_both"])
for r in rows:
    if not (r["loans_equal"] and r["usd_equal"]): print(r)
