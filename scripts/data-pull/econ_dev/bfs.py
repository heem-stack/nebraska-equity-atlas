"""Business Formation Statistics (BFS): business applications (EIN applications) and formations, Nebraska state (monthly file -> annual sums) and county (annual file).

Sources (open Census files; the BFS API only serves national series):
  state  https://www.census.gov/econ/bfs/csv/bfs_monthly.csv           (monthly, seasonally adjusted 'A' and unadjusted 'U'; sectors; US, regions, states)
  county https://www.census.gov/econ/bfs/xlsx/bfs_county_apps_annual.xlsx (annual business applications by county 2005-latest full year)
State annual values are the SUM of the 12 UNADJUSTED monthly values (only for years with all 12 months); the latest year is also given as a
'January through <last month>' value for every year (same months), so the current year is comparable to earlier years. BFS counts are
applications and formations of employer-eligible new businesses, NOT firms in operation (see bds.py for establishment entry and exit).
Series staged: BA_BA business applications, BA_HBA high-propensity applications, BA_WBA applications with planned wages, BA_CBA applications by corporations,
BF_BF4Q / BF_BF8Q business formations within 4 / 8 quarters of application. Not staged: BF_PBF* (projected) and BF_SBF* (observed plus projected) and BF_DUR* (average
duration is not additive across months): ledger rows say so. Race: none (BFS has no race detail).
"""
import csv, collections, re, sys, zipfile, urllib.request
from pathlib import Path
import common as K

SRC = "U.S. Census Bureau, Business Formation Statistics (BFS)"
CACHE = K.CACHE_ROOT / "bfs"
URL_M = "https://www.census.gov/econ/bfs/csv/bfs_monthly.csv"
URL_C = "https://www.census.gov/econ/bfs/xlsx/bfs_county_apps_annual.xlsx"
MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
SER = {"BA_BA": ("business_applications", "Business applications", "Business applications (EIN applications for new businesses, IRS Form SS-4), a leading indicator of new business formation."),
       "BA_HBA": ("high_propensity_applications", "High-propensity business applications", "Business applications with a high propensity of turning into a business with payroll (the Census model flags those with planned wages, corporation form, specific industries or other characteristics)."),
       "BA_WBA": ("applications_with_planned_wages", "Business applications with planned wages", "Business applications that report a planned date of first wages."),
       "BA_CBA": ("corporate_applications", "Business applications by corporations", "Business applications filed by corporations."),
       "BF_BF4Q": ("formations_4q", "Business formations within four quarters of application", "Business applications that became employer businesses (first payroll) within four quarters of the application quarter. Available only for applications old enough to be observed."),
       "BF_BF8Q": ("formations_8q", "Business formations within eight quarters of application", "Business applications that became employer businesses within eight quarters of the application quarter. Available only for applications old enough to be observed.")}
NOTE = "Counts are summed over unadjusted months; seasonal adjustment is not applied to annual sums."


def fetch(url, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1000:
        return dest
    req = urllib.request.Request(url, headers={"User-Agent": "nebraska-equity-atlas-research/1.0"})
    dest.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return dest


def declare(st):
    for code, (suf, lab, d) in SER.items():
        st.declare(f"econdev_bfs_{suf}", lab, "count", 0, "higher_better" if code.startswith("BA") else "neutral", f"Business Formation Statistics: {d} Annual sum of unadjusted monthly counts. State level from the monthly file; county level (applications only) from the annual county file.",
                   SRC, "none", "No race detail exists in BFS.", False, "n/a", "business_formation")
        st.declare(f"econdev_bfs_{suf}_through_latest_month", f"{lab}, January through the latest published month", "count", 0, "higher_better" if code.startswith("BA") else "neutral",
                   f"Business Formation Statistics: {d} Sum of unadjusted monthly counts from January through the latest month the Census has published for the latest year, shown for every year over the same months so the current year is comparable. State only.",
                   SRC, "none", "No race detail exists in BFS.", False, "n/a", "business_formation")


def run():
    K.use_cache("bfs")
    st = K.Stage("bfs"); declare(st)
    m = fetch(URL_M, CACHE / "bfs_monthly.csv")
    ne = [r for r in csv.DictReader(open(m, encoding="utf-8")) if r["geo"] == "NE" and r["naics_sector"] == "TOTAL" and r["sa"] == "U" and r["series"] in SER]
    latest_year = max(int(r["year"]) for r in ne)
    last_month = 0
    for r in ne:
        if int(r["year"]) == latest_year and r["series"] == "BA_BA":
            last_month = max((i + 1 for i, k in enumerate(MON) if r[k] not in ("", None)), default=0)
    print("latest year", latest_year, "last published month", last_month)
    for r in ne:
        y = int(r["year"])
        if y < 2010:
            continue
        suf = SER[r["series"]][0]
        mv = [K.num(r[k]) if r[k] not in ("", None) else None for k in MON]
        full = all(v is not None for v in mv)
        ind = f"econdev_bfs_{suf}"
        v = sum(mv) if full else None
        if full or y < latest_year:
            st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", y, v, "count", f"BFS-{y}", "BFS", "all", vintage="2026-12", period=f"{y}-01 to {y}-12",
                   reason=None if v is not None else "months_not_published", quality=None if full else "incomplete_year")
        # same-months comparison (Jan..last_month of the latest year)
        sub = mv[:last_month]
        if last_month and all(x is not None for x in sub):
            ind2 = f"econdev_bfs_{suf}_through_latest_month"
            st.add(ind2, st.meta[ind2]["label"], "state", "31", "Nebraska", y, sum(sub), "count", f"BFS-{y}", "BFS", "all", vintage="2026-12",
                   period=f"{y}-01 to {y}-{last_month:02d}")
        elif last_month:
            # a month inside the same-months window is withheld by the source (D): the to-date sum is undefined, so carry a suppressed row
            # (never a silent gap, never 0). Nebraska BF_BF8Q: Jan-Feb 2012 and Aug-Sep 2010 are D.
            ind2 = f"econdev_bfs_{suf}_through_latest_month"
            st.add(ind2, st.meta[ind2]["label"], "state", "31", "Nebraska", y, None, "count", f"BFS-{y}", "BFS", "all", vintage="2026-12",
                   period=f"{y}-01 to {y}-{last_month:02d}", reason="months_not_published", quality="incomplete_year")
    # county annual applications
    c = fetch(URL_C, CACHE / "bfs_county_apps_annual.xlsx")
    import openpyxl
    wb = openpyxl.load_workbook(c, read_only=True, data_only=True)
    ws = wb[wb.sheetnames[0]]
    hdr = None; n = 0
    for row in ws.iter_rows(values_only=True):
        if hdr is None:
            if row and row[0] == "State" and row[1] == "County":
                hdr = list(row)
            continue
        d = dict(zip(hdr, row))
        if str(d.get("state_fips")).zfill(2) != "31":
            continue
        gid = "31" + str(int(d["county_fips"])).zfill(3)
        for col in hdr:
            mm = re.fullmatch(r"BA(\d{4})", str(col))
            if not mm:
                continue
            y = int(mm.group(1))
            if y < 2010:
                continue
            v = K.num(d[col])
            st.add("econdev_bfs_business_applications", "Business applications", "county", gid, K.county_names().get(gid, str(d["County"]).strip()), y, v, "count", f"BFS-{y}", "BFS", "all", vintage="2026-12",
                   period=f"{y}-01 to {y}-12", reason=None if v is not None else "not_published")
            n += 1
    print("county rows", n)
    return st


if __name__ == "__main__":
    st = run()
    st.write("geo_indicators_econdev_bfs_state_county_2010_2026.json", "scripts/data-pull/econ_dev/bfs.py", SRC, "BFS monthly CSV (state), county annual XLSX",
             "State annual sums of unadjusted months plus same-months comparison for the latest year; county applications only")
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-bfs.csv")
