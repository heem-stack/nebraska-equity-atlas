"""Extract the small test fixture (__tests__/fixtures/econ-dev-credit-fixture.json): every Nebraska PPP / 7(a) / 504 / EIDL loan of two small ZIP codes and one small county,
reduced to the fields the aggregation rules use (no names or street addresses). The jest test re-aggregates them in TypeScript and compares with the staged rows."""
import json, glob, collections, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]; C = ROOT / "scripts/data-pull/.cache/econ_dev/credit/sba_ne"
ppp = []
for fn in sorted(glob.glob(str(C / "ppp_*.ne.json"))): ppp += json.loads(Path(fn).read_text(encoding="utf-8"))["ne"]
ppp = [r for r in ppp if r["BorrowerState"] == "NE"]
z = collections.Counter(r["BorrowerZip"][:5] for r in ppp)
zips = [k for k, n in z.items() if 25 <= n <= 60][:2]
county = "ARTHUR"
sel = [r for r in ppp if r["BorrowerZip"][:5] in zips or (r["ProjectCountyName"].upper() == county and r["ProjectState"] == "NE")]
foia = []
for fn in ("foia7a_fy2010_2019", "foia7a_fy2020_present", "foia504_fy2010_present"): foia += json.loads(Path(C / f"{fn}.ne.json").read_text(encoding="utf-8"))["ne"]
foia = [r for r in foia if r["BorrState"] == "NE"]
fz = collections.Counter(r["BorrZip"][:5] for r in foia); fzips = [k for k, n in fz.items() if 8 <= n <= 25][:2]
fsel = [r for r in foia if r["BorrZip"][:5] in fzips or (r["ProjectCounty"].upper() == county and r["ProjectState"] == "NE")]
eidl = json.loads((C / "eidl_covid_ne.json").read_text(encoding="utf-8"))["ne"]
ez = collections.Counter(r["LEGALENTITYZIP5"] for r in eidl if r["ACTIONTYPE"] == "A"); ezips = [k for k, n in ez.items() if 8 <= n <= 25][:2]
esel = [r for r in eidl if r["LEGALENTITYZIP5"] in ezips or r["PRIMPLACEOFPERFORMANCECD"] == "NE**005"]
out = {"note": "fixture rows are real public SBA loan records reduced to the aggregation fields; no names or addresses", "ppp_zips": zips, "foia_zips": fzips, "eidl_zips": ezips, "county": {"name": "ARTHUR", "fips": "31005"},
       "ppp": [{k: r[k] for k in ("DateApproved", "BorrowerZip", "BorrowerState", "ProjectCountyName", "ProjectState", "InitialApprovalAmount", "JobsReported", "Race", "Ethnicity")} for r in sel],
       "foia": [{k: r[k] for k in ("Program", "ApprovalFY", "BorrZip", "BorrState", "ProjectCounty", "ProjectState", "GrossApproval", "SBAGuaranteedApproval", "ThirdPartyDollars", "JobsSupported")} for r in fsel],
       "eidl": [{k: r[k] for k in ("ACTIONTYPE", "FAIN", "LEGALENTITYZIP5", "LEGALENTITYSTATECD", "PRIMPLACEOFPERFORMANCECD", "FACEVALUEOFDIRECTLOANORLOANGUARANTEE")} for r in esel]}
(ROOT / "__tests__/fixtures/econ-dev-credit-fixture.json").write_text(json.dumps(out, indent=0), encoding="utf-8")
print(len(out["ppp"]), len(out["foia"]), len(out["eidl"]), zips, fzips, ezips)
