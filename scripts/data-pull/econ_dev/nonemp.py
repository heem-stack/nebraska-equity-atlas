"""Nonemployer Statistics (NES) 2010-2024: businesses with no paid employees, state and county, all NAICS and 2-digit sectors.

Source: Census API /data/<year>/nonemp (primary). Independent verification: the NES bulk county files (verify_nonemp.py).
Reuses the existing ids nonemployer_establishments / nonemployer_receipts (existing file geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json
holds 2015-2024 state+county): this script stages 2010-2014 for those ids plus new sector ids for every year, and records its own
2015-2024 comparison with the existing file. No race detail: NES by owner race is the ABS/NES-D script (abs.py).
Dollars: receipts are published in $1,000 NOMINAL dollars of the data year; converted to dollars, not inflation-adjusted.
NES uses noise infusion (NRCPTOT_N) and omits cells that fail disclosure review: an absent county x sector row is 'not published', never zero.
"""
import json, collections
import common as K
from common import DATA

SRC = "U.S. Census Bureau, Nonemployer Statistics (NES)"
YEARS = list(range(2010, 2025))
SECT = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities", "23": "Construction",
        "31-33": "Manufacturing", "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information",
        "52": "Finance and insurance", "53": "Real estate and rental and leasing", "54": "Professional, scientific, and technical services",
        "55": "Management of companies and enterprises", "56": "Administrative and support and waste management and remediation services",
        "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation",
        "72": "Accommodation and food services", "81": "Other services (except public administration)", "99": "Industries not classified"}
EXISTING = DATA / "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json"


def nv(y):
    return "NAICS2007" if y <= 2011 else "NAICS2012" if y <= 2016 else "NAICS2017" if y <= 2021 else "NAICS2022"


def declare(st):
    st.declare("nonemployer_establishments", "Nonemployer businesses", "count", 0, "neutral",
               "Nonemployer Statistics: businesses with no paid employees and annual receipts of $1,000 or more (mostly sole proprietorships), all industries. Noise-infused by the Census Bureau.",
               SRC, "none", "No race detail in this series (owner race is in abs_nonemployer_firms).", False, "n/a", "business_counts", extends="nonemployer_establishments")
    st.declare("nonemployer_receipts", "Nonemployer receipts", "usd", 0, "neutral",
               "Nonemployer Statistics receipts in NOMINAL dollars of the data year (published in $1,000, converted to dollars; not adjusted for inflation).",
               SRC, "none", "No race detail in this series.", False, "nominal", "business_counts", extends="nonemployer_receipts")
    st.declare("econdev_nonemp_establishments_by_sector", "Nonemployer businesses by industry sector", "count", 0, "neutral",
               "Nonemployer Statistics establishments by NAICS 2-digit sector (the measure field names the sector; NAICS edition of the data year). A county x sector cell the Census does not publish has no row in the source and is recorded as not published.",
               SRC, "none", "No race detail in this series.", False, "n/a", "business_by_industry")
    st.declare("econdev_nonemp_receipts_by_sector", "Nonemployer receipts by industry sector", "usd", 0, "neutral",
               "Nonemployer Statistics receipts by NAICS 2-digit sector, NOMINAL dollars of the data year (published in $1,000, converted to dollars).",
               SRC, "none", "No race detail in this series.", False, "nominal", "business_by_industry")


def bulk_flags(y):
    """{(geoid, naics): {'est': flag, 'rcp': flag}} from the NES bulk county and state files: the API returns a withheld cell (flag D) as 0 with no flag."""
    import csv, io, time, urllib.request, zipfile
    out = {}
    yy = str(y)[2:]
    for lv in ("co", "st"):
        p = K.CACHE_ROOT / "verify_nonemp" / f"nonemp{yy}{lv}.zip"
        if not p.exists():
            p.parent.mkdir(parents=True, exist_ok=True)
            time.sleep(0.3)
            p.write_bytes(urllib.request.urlopen(urllib.request.Request(f"https://www2.census.gov/programs-surveys/nonemployer-statistics/datasets/{y}/historical-datasets/nonemp{yy}{lv}.zip", headers={"User-Agent": "nebraska-equity-atlas-research/1.0"}), timeout=180).read())
        z = zipfile.ZipFile(p)
        rd = csv.reader(io.StringIO(z.read(z.namelist()[0]).decode("latin-1")))
        h = [x.strip().strip('"').lstrip("\ufeff").lower() for x in next(rd)]
        for rec in rd:
            r = dict(zip(h, rec))
            if r.get("st", r.get("fipstate")) != "31":
                continue
            if (r.get("lfo") or "-") not in ("-", "", "00") or (r.get("rcptsize") or r.get("rcpsize") or "001") not in ("001", "1", ""):
                continue
            gid = "31" if lv == "st" else "31" + (r.get("cty") or r.get("fipscty") or "").zfill(3)
            fe = (r.get("estab_f") or r.get("nestab_f") or "").strip(); fr = (r.get("rcptot_f") or r.get("nrcptot_f") or "").strip()
            code = (r.get("naics") or "").strip()
            out[(gid, code)] = {"est": fe, "rcp": fr}
    return out


def run(years=YEARS):
    K.use_cache("nonemp")
    st = K.Stage("nonemp"); declare(st)
    existing = {}
    names = {}
    for r in json.loads(EXISTING.read_text(encoding="utf-8")):
        if r["indicator_id"].startswith("nonemployer_"):
            existing[(r["indicator_id"], r["geography_id"], r["year"])] = r["value"]
        if r["geography_level"] == "county":
            names[r["geography_id"]] = r["geography_name"]
    cmp_rows = []
    seen_sector_codes = collections.Counter()
    for y in years:
        v = nv(y)
        flags = bulk_flags(y)
        for gf, gi, gt in (("state:31", None, "state"), ("county:*", "state:31", "county")):
            # totals (receipts size class 001 = all)
            nm_var = "GEO_TTL" if y <= 2011 else "NAME"      # 2010-2011 vintages name the geography GEO_TTL
            p = {"get": f"{nm_var},NESTAB,NRCPTOT,NRCPTOT_N,RCPSZES,{v}", "for": gf, v: "00", "RCPSZES": "001"}
            if gi: p["in"] = gi
            tot = K.census(f"{y}/nonemp", p, f"tot_{y}")
            for r in tot:
                gid = "31" if gt == "state" else "31" + r["county"]
                nm = "Nebraska" if gt == "state" else r[nm_var]
                est = K.num(r["NESTAB"]); rc = K.num(r["NRCPTOT"])
                rc = None if rc is None else rc * 1000
                fl = flags.get((gid, "00"), {})
                if fl.get("est") in ("D", "S"): est = None
                if fl.get("rcp") in ("D", "S"): rc = None
                for ind, val, unit in (("nonemployer_establishments", est, "count"), ("nonemployer_receipts", rc, "usd")):
                    if y >= 2015:
                        ek = (ind, gid, y); cmp_rows.append({"key": list(ek), "staged": val, "existing": existing.get(ek)}); continue
                    st.add(ind, st.meta[ind]["label"], gt, gid, nm, y, val, unit, f"NES-{y}", "NES", "all", vintage=str(y),
                           reason=None if val is not None else "withheld_to_avoid_disclosure_bulk_flag_D")
            p2 = {"get": f"{nm_var},NESTAB,NRCPTOT,{v}", "for": gf, v: "*", "RCPSZES": "001"}
            if y > 2011:
                p2["INDLEVEL"] = "2"                         # 2-digit sector rows; the 2010-2011 vintages have no INDLEVEL, filtered below
            if gi: p2["in"] = gi
            sec = K.census(f"{y}/nonemp", p2, f"sec_{y}")
            for r in sec:
                code = r.get(v)
                if code == "00":
                    continue
                seen_sector_codes[code] += 1
                if code not in SECT:
                    continue
                gid = "31" if gt == "state" else "31" + r["county"]
                nm = "Nebraska" if gt == "state" else r[nm_var]
                est = K.num(r["NESTAB"]); rc = K.num(r["NRCPTOT"]); rc = None if rc is None else rc * 1000
                fl = flags.get((gid, code), {})
                if fl.get("est") in ("D", "S"): est = None
                if fl.get("rcp") in ("D", "S"): rc = None
                for ind, val, unit in (("econdev_nonemp_establishments_by_sector", est, "count"), ("econdev_nonemp_receipts_by_sector", rc, "usd")):
                    st.add(ind, st.meta[ind]["label"], gt, gid, nm, y, val, unit, f"NES-{y}", "NES", "all", measure=SECT[code], vintage=str(y),
                           reason=None if val is not None else "withheld_to_avoid_disclosure_bulk_flag_D")
        print(y, "ok", flush=True)
    print("sector codes in site list seen:", sorted(c for c in seen_sector_codes if c in SECT))
    return st, cmp_rows


if __name__ == "__main__":
    st, cmp_rows = run()
    st.write("geo_indicators_econdev_nonemp_state_county_2010_2024.json", "scripts/data-pull/econ_dev/nonemp.py", SRC, "NES /data/<year>/nonemp (all NAICS 2010-2014; 2-digit sectors 2010-2024)",
             "2010-2014 back-fill of nonemployer_establishments / nonemployer_receipts; sector detail for all years; 2015-2024 totals live in the existing economics file")
    mism = [c for c in cmp_rows if c["staged"] != c["existing"]]
    json.dump({"compared": len(cmp_rows), "mismatches": len(mism), "mismatch_rows": mism[:200]}, open(K.CACHE_ROOT / "nonemp" / "compare_existing.json", "w"), indent=1)
    print("compare with existing 2015-2024 file:", len(cmp_rows), "mismatches", len(mism))
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-nonemp.csv")
