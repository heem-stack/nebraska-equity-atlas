"""County Business Patterns (CBP) 2010-2023 and ZIP Code Business Patterns (ZBP), from the Census Bureau's open bulk files.

PRIMARY path = bulk files (https://www2.census.gov/programs-surveys/cbp/datasets/<year>/cbp<yy>st.zip, cbp<yy>co.zip, zbp<yy>totals.zip):
they carry the per-field disclosure flags (emp_nf / qp1_nf / ap_nf: D = withheld to avoid disclosing a firm, S = does not meet
publication standards, G/H/J = noise-infused value published with a noise band, N = not available) and the employment-size-range
letter (empflag) that the Census API drops. Independent verification path = the Census API (verify_cbp.py).

State, county and ZIP (ZCTA ids in the site crosswalk): all-NAICS totals. State and county: NAICS 2-digit sectors and
establishment employment-size classes. No race detail exists in CBP (race of owner: ABS/SBO scripts).

Reuses the EXISTING ids cbp_establishments / cbp_employment / cbp_annual_payroll. Existing file
geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json holds state+county 2015-2023 for them: this script stages
2010-2014 state/county and every year for ZIP, and records a comparison of its own 2015-2023 values with that file.
Dollars: payroll is published in $1,000 NOMINAL (current-year) dollars; converted to dollars, not inflation-adjusted.
Withheld cell => value null + suppressed + reason (never 0). Noise (G/H/J) cells keep their value with quality_flag.
Size class 'Under 5 employees': 2010-2017 files publish 1-4, 2018+ publish <5 (includes establishments with zero employees on March 12).
"""
import csv, io, json, sys, time, zipfile, urllib.request, collections
import common as K
from common import DATA, L

SRC = "U.S. Census Bureau, County Business Patterns (CBP) and ZIP Code Business Patterns (ZBP), open bulk files"
BASE = "https://www2.census.gov/programs-surveys/cbp/datasets"
BULK = K.CACHE_ROOT / "cbp" / "bulk"
BAND = {"a": "0-19 employees", "b": "20-99 employees", "c": "100-249 employees", "e": "250-499 employees", "f": "500-999 employees",
        "g": "1,000-2,499 employees", "h": "2,500-4,999 employees", "i": "5,000-9,999 employees", "j": "10,000-24,999 employees",
        "k": "25,000-49,999 employees", "l": "50,000-99,999 employees", "m": "100,000 or more employees"}
NOISE = {"G": "noise_under_2pct", "H": "noise_2_to_5pct", "J": "noise_5pct_or_more"}
SECTOR = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities",
          "23": "Construction", "31": "Manufacturing", "42": "Wholesale trade", "44": "Retail trade", "48": "Transportation and warehousing",
          "51": "Information", "52": "Finance and insurance", "53": "Real estate and rental and leasing",
          "54": "Professional, scientific, and technical services", "55": "Management of companies and enterprises",
          "56": "Administrative and support and waste management and remediation services", "61": "Educational services",
          "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation", "72": "Accommodation and food services",
          "81": "Other services (except public administration)", "99": "Industries not classified"}
# county-file size classes (column -> label); the 2010-2017 files name the first column n1_4, 2018+ n<5
SIZES = [("n<5", "n1_4", "Under 5 employees"), ("n5_9", None, "5 to 9 employees"), ("n10_19", None, "10 to 19 employees"),
         ("n20_49", None, "20 to 49 employees"), ("n50_99", None, "50 to 99 employees"), ("n100_249", None, "100 to 249 employees"),
         ("n250_499", None, "250 to 499 employees"), ("n500_999", None, "500 to 999 employees"), ("n1000", None, "1,000 or more employees")]
YEARS = list(range(2010, 2024))
EXISTING = DATA / "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json"


def fetch_zip(url, dest):
    if dest.exists() and dest.stat().st_size > 1000:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    last = None
    for a in range(4):
        try:
            time.sleep(0.3)
            with urllib.request.urlopen(url, timeout=180) as r:
                data = r.read()
            dest.write_bytes(data)
            return dest
        except Exception as e:  # noqa
            last = str(e)[:100]
            time.sleep(2 ** a)
    raise RuntimeError(f"download failed {url}: {last}")


def read_rows(zpath):
    """Rows with header names lower-cased and stripped of BOM/quotes (some vintages ship upper-case or quoted headers)."""
    z = zipfile.ZipFile(zpath)
    rd = csv.reader(io.StringIO(z.read(z.namelist()[0]).decode("latin-1")))
    hdr = [h.strip().strip('"').lstrip("\ufeff\xef\xbb\xbf").lower() for h in next(rd)]
    for rec in rd:
        yield dict(zip(hdr, rec))


def to_num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def cell(row, col, nfcol, bandcol=None):
    """(value, flag, band, quality, reason) for one CBP field following the per-field flag."""
    nf = (row.get(nfcol) or "").strip() if nfcol else ""
    v = to_num(row.get(col))
    band = BAND.get((row.get(bandcol) or "").strip()) if bandcol else None
    if nf in ("D", "S"):
        return None, nf, band, None, {"D": "withheld_to_avoid_disclosure", "S": "does_not_meet_publication_standards"}[nf]
    if nf == "N" or v is None:
        return None, nf or None, band, None, "not_available"
    return v, (nf or None), None, NOISE.get(nf), None


def declare(st):
    d = " Employer establishments only (businesses with no paid employees are in Nonemployer Statistics)."
    st.declare("cbp_establishments", "Employer establishments", "count", 0, "neutral",
               "County Business Patterns: number of employer establishments (single physical locations with paid employees), all industries." + d,
               SRC, "none", "No race detail exists in the source (race of business owner is in the ABS and SBO series).", False, "n/a", "business_counts", extends="cbp_establishments")
    st.declare("cbp_employment", "Employer-establishment employment", "count", 0, "neutral",
               "County Business Patterns paid employees for the pay period including March 12, all industries. A withheld cell has no value; its employment size range (when the source gives one) is in value_band. Values carry Census noise infusion (quality_flag shows the noise band).",
               SRC, "none", "No race detail in the source.", False, "n/a", "business_counts", extends="cbp_employment")
    st.declare("cbp_annual_payroll", "Annual payroll, employer establishments", "usd", 0, "neutral",
               "County Business Patterns annual payroll in NOMINAL dollars of the data year (published in $1,000, converted to dollars; not adjusted for inflation).",
               SRC, "none", "No race detail in the source.", False, "nominal", "business_counts", extends="cbp_annual_payroll")
    st.declare("econdev_cbp_first_quarter_payroll", "First-quarter payroll, employer establishments", "usd", 0, "neutral",
               "County Business Patterns first-quarter (January-March) payroll in NOMINAL dollars of the data year (published in $1,000, converted to dollars).",
               SRC, "none", "No race detail in the source.", False, "nominal", "business_counts")
    st.declare("econdev_cbp_average_annual_pay", "Average annual pay per employee, employer establishments", "usd", 0, "higher_better",
               "Annual payroll divided by March employment for employer establishments, NOMINAL dollars of the data year (derived from CBP; Census does not publish it). Numerator = annual payroll in dollars, denominator = paid employees. Not a wage rate: employment is a March count while payroll covers the year.",
               SRC, "none", "No race detail in the source.", False, "nominal", "business_counts")
    for i, nm, u in (("establishments", "Employer establishments", "count"), ("employment", "Employer-establishment employment", "count"),
                     ("annual_payroll", "Annual payroll, employer establishments", "usd")):
        st.declare(f"econdev_cbp_{i}_by_sector", f"{nm} by industry sector", u, 0, "neutral",
                   f"County Business Patterns {nm.lower()} by NAICS 2-digit economic sector (the measure field names the sector; sector definitions follow the NAICS edition of the data year: 2007 for 2010-2011, 2012 for 2012-2016, 2017 for 2017-2023)." + (" NOMINAL dollars of the data year." if u == "usd" else ""),
                   SRC, "none", "No race detail in the source.", False, "nominal" if u == "usd" else "n/a", "business_by_industry")
    st.declare("econdev_cbp_establishments_by_size", "Employer establishments by employment size class", "count", 0, "neutral",
               "County Business Patterns establishments by number of paid employees at the establishment (the measure field names the class). 'Under 5 employees' is 1-4 in 2010-2017 files and fewer than 5 in 2018+ files. A class the source marks N is null, not zero.",
               SRC, "none", "No race detail in the source.", False, "n/a", "business_by_size")


def fips_name(gt, gid, names):
    return "Nebraska" if gt == "state" else names.get(gid, gid)


def run(years=YEARS):
    K.use_cache("cbp")
    st = K.Stage("cbp"); declare(st)
    zs = K.Stage("cbp_zip"); declare(zs)
    sc = K.Stage("cbp_sector"); declare(sc)      # sector detail goes to its own files (25 MB file limit, and the datawriter may route it separately)
    sc2 = K.Stage("cbp_sector"); declare(sc2)    # 2017-2023 half (2010-2016 in sc)
    names = {}
    for r in json.loads((DATA / "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json").read_text(encoding="utf-8")):
        if r["geography_level"] == "county":
            names[r["geography_id"]] = r["geography_name"]
    existing = {}
    for r in json.loads(EXISTING.read_text(encoding="utf-8")):
        if r["indicator_id"].startswith("cbp_"):
            existing[(r["indicator_id"], r["geography_id"], r["year"])] = r["value"]
    zcta_ok = K.ne_zctas()
    cmp_rows = []
    zip_notes = {}

    def totals(S, gt, gid, gname, y, row, src, tbl):
        e = cell(row, "emp", "emp_nf", "empflag")
        p = cell(row, "ap", "ap_nf", None)
        q = cell(row, "qp1", "qp1_nf", None)
        est = to_num(row.get("est"))
        # payroll rows follow their own flag; employment band from empflag (older files)
        pay = None if p[0] is None else p[0] * 1000
        q1 = None if q[0] is None else q[0] * 1000
        out = [("cbp_establishments", est, "count", None, None, None, None, None),
               ("cbp_employment", e[0], "count", e[1], e[2], e[3], e[4], None),
               ("cbp_annual_payroll", pay, "usd", p[1], None, p[3], p[4], None),
               ("econdev_cbp_first_quarter_payroll", q1, "usd", q[1], None, q[3], q[4], None)]
        avg = None if (pay is None or e[0] in (None, 0)) else round(pay / e[0], 0)
        out.append(("econdev_cbp_average_annual_pay", avg, "usd", None, None, None, "needs_published_payroll_and_employment" if avg is None else None, (pay, e[0])))
        for ind, v, unit, flag, band, qual, reason, nd in out:
            if gt in ("state", "county") and ind.startswith("cbp_") and y >= 2015:
                ek = (ind, gid, y)
                cmp_rows.append({"key": list(ek), "staged": v, "existing": existing.get(ek)})
                continue
            S.add(ind, S.meta[ind]["label"], gt, gid, gname, y, v, unit, src, tbl, "all", flag=flag, band=band, quality=qual,
                  reason=reason if v is None else None, num_=nd[0] if nd else None, den_=nd[1] if nd else None, vintage=str(y))

    for y in years:
        yy = str(y)[2:]
        src = f"CBP-{y}"
        co = fetch_zip(f"{BASE}/{y}/cbp{yy}co.zip", BULK / f"cbp{yy}co.zip")
        sf = fetch_zip(f"{BASE}/{y}/cbp{yy}st.zip", BULK / f"cbp{yy}st.zip")
        zb = fetch_zip(f"{BASE}/{y}/zbp{yy}totals.zip", BULK / f"zbp{yy}totals.zip")
        n_seen = collections.Counter()
        for r in read_rows(sf):
            if r["fipstate"] != "31" or r.get("lfo", "-") != "-":
                continue
            nv = r["naics"]
            if nv == "------":
                totals(st, "state", "31", "Nebraska", y, r, src, "CBP")
            elif nv.endswith("----") and nv[:2] in SECTOR and nv[2:] == "----":
                sector(sc if y <= 2016 else sc2, "state", "31", "Nebraska", y, r, nv[:2], src)
                n_seen["state_sector"] += 1
        for r in read_rows(co):
            if r["fipstate"] != "31":
                continue
            if r["fipscty"] == "999":      # statewide / county-unallocated bucket in the bulk file, not a county
                continue
            gid = "31" + r["fipscty"]
            nv = r["naics"]
            if nv == "------":
                totals(st, "county", gid, names.get(gid, gid), y, r, src, "CBP")
                sizes(st, "county", gid, names.get(gid, gid), y, r, src)
            elif nv.endswith("----") and nv[:2] in SECTOR:
                sector(sc if y <= 2016 else sc2, "county", gid, names.get(gid, gid), y, r, nv[:2], src)
                n_seen["county_sector"] += 1
        for r in read_rows(sf):
            if r["fipstate"] == "31" and r.get("lfo", "-") == "-" and r["naics"] == "------":
                sizes_state(st, y, r, src)
        n_zip = n_drop = 0
        zsrc = f"ZIP Code Business Patterns, the ZIP tabulation of County Business Patterns (ZBP-{y})" if y <= 2017 else f"CBP-{y}"
        for r in read_rows(zb):
            z = r["zip"]
            if z[:2] not in ("68", "69"):
                continue
            if z in zcta_ok:
                totals(zs, "zcta", z, f"ZCTA5 {z}", y, r, zsrc, "ZBP" if y <= 2017 else "CBP")
                n_zip += 1
            else:
                n_drop += 1
        zip_notes[y] = {"zip_rows_matching_site_zctas": n_zip, "zip_rows_not_in_site_crosswalk": n_drop, "site_zctas": len(zcta_ok)}
        print(y, zip_notes[y], dict(n_seen), flush=True)
    return st, zs, (sc, sc2), cmp_rows, zip_notes


def sector(S, gt, gid, gname, y, row, code, src):
    e = cell(row, "emp", "emp_nf", "empflag")
    p = cell(row, "ap", "ap_nf", None)
    est = to_num(row.get("est"))
    nm = SECTOR[code]
    pay = None if p[0] is None else p[0] * 1000
    for ind, v, unit, flag, band, qual, reason in (
            ("econdev_cbp_establishments_by_sector", est, "count", None, None, None, None),
            ("econdev_cbp_employment_by_sector", e[0], "count", e[1], e[2], e[3], e[4]),
            ("econdev_cbp_annual_payroll_by_sector", pay, "usd", p[1], None, p[3], p[4])):
        S.add(ind, S.meta[ind]["label"], gt, gid, gname, y, v, unit, src, "CBP", "all", measure=nm, flag=flag, band=band, quality=qual,
              reason=reason if v is None else None, vintage=str(y))


def sizes(S, gt, gid, gname, y, row, src):
    for col, alt, lab in SIZES:
        raw = row.get(col, row.get(alt)) if alt else row.get(col)
        v = to_num(raw)
        S.add("econdev_cbp_establishments_by_size", S.meta["econdev_cbp_establishments_by_size"]["label"], gt, gid, gname, y, v, "count", src, "CBP",
              "all", measure=lab, flag=(raw if v is None and raw else None), reason=("class_not_published_N" if v is None else None), vintage=str(y))


def sizes_state(S, y, row, src):
    cols = [("n<5", "n1_4"), ("n5_9", None), ("n10_19", None), ("n20_49", None), ("n50_99", None), ("n100_249", None), ("n250_499", None), ("n500_999", None), ("n1000", None)]
    for (col, alt, lab) in SIZES:
        raw = row.get(col, row.get(alt)) if alt else row.get(col)
        v = to_num(raw)
        S.add("econdev_cbp_establishments_by_size", S.meta["econdev_cbp_establishments_by_size"]["label"], "state", "31", "Nebraska", y, v, "count", src, "CBP",
              "all", measure=lab, flag=(raw if v is None and raw else None), reason=("class_not_published_N" if v is None else None), vintage=str(y))


if __name__ == "__main__":
    st, zs, sc, cmp_rows, notes = run()
    st.write("geo_indicators_econdev_cbp_state_county_2010_2023.json", "scripts/data-pull/econ_dev/cbp.py", SRC, "CBP bulk st/co files (all NAICS totals and size classes)",
             "2010-2014 back-fill of existing cbp_* ids plus new ids for all years; 2015-2023 totals live in geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json")
    sc[0].write("geo_indicators_econdev_cbp_sector_state_county_2010_2016.json", "scripts/data-pull/econ_dev/cbp.py", SRC, "CBP bulk st/co files, NAICS 2-digit sectors",
                "Sector detail for state and county; 2010-2016 (split from 2017-2023 for the 25 MB file limit)")
    sc[1].write("geo_indicators_econdev_cbp_sector_state_county_2017_2023.json", "scripts/data-pull/econ_dev/cbp.py", SRC, "CBP bulk st/co files, NAICS 2-digit sectors",
                "Sector detail for state and county; 2017-2023")
    zs.write("geo_indicators_econdev_cbp_zip_2010_2023.json", "scripts/data-pull/econ_dev/cbp.py", SRC, "ZBP totals 2010-2017, CBP/ZBP zip totals 2018-2023",
             "ZIP code business patterns for ZIPs that match the site's ZCTA ids; a ZIP absent from the source has no published establishments (not zero)")
    mism = [c for c in cmp_rows if c["staged"] != c["existing"] and not (c["staged"] is None and c["existing"] is None)]
    json.dump({"compared": len(cmp_rows), "mismatches": len(mism), "mismatch_rows": mism[:200], "zip_notes": notes},
              open(K.CACHE_ROOT / "cbp" / "compare_existing.json", "w"), indent=1)
    print("compare with existing 2015-2023 file:", len(cmp_rows), "mismatches", len(mism))
    led = K.NOTES / "coverage-ledger-econ-dev-cbp.csv"
    st.ledger(led); zs.ledger(led); sc[0].ledger(led); sc[1].ledger(led)
