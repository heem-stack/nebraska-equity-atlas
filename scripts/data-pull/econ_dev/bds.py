"""Business Dynamics Statistics (BDS) 2010-2023: firms, establishments, jobs created and destroyed, establishment entry and exit, firm deaths.

Source: Census API timeseries/bds (annual, 1978-2023; this script stages 2010-2023). State and county totals; state detail by firm age, firm size
and NAICS 2-digit sector. No race detail (BDS has none). Year = the year of the March 12 employment count the change ends at (job creation in year t
is the change from March of t-1 to March of t). Rates are percent of the average of employment in t-1 and t (the 'DHS denominator'): BDS never sets a
rate to a value without its counts; counts are Census-disclosure-reviewed (county cells are noise-protected, not suppressed). These are
ESTABLISHMENT/FIRM dynamics (business formation and failure), not the Business Formation Statistics applications series (bfs.py).
"""
import collections, sys
import common as K

SRC = "U.S. Census Bureau, Business Dynamics Statistics (BDS)"
Y0 = 2010
SECT = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities", "23": "Construction",
        "31-33": "Manufacturing", "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information",
        "52": "Finance and insurance", "53": "Real estate and rental and leasing", "54": "Professional, scientific, and technical services",
        "55": "Management of companies and enterprises", "56": "Administrative and support and waste management and remediation services",
        "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation",
        "72": "Accommodation and food services", "81": "Other services (except public administration)"}
# variable -> (id suffix, label, unit, decimals, direction, definition)
TOT = {
    "FIRM": ("firms", "Firms (BDS)", "count", 0, "neutral", "BDS number of firms with paid employees in March of the year."),
    "ESTAB": ("establishments", "Establishments (BDS)", "count", 0, "neutral", "BDS number of establishments with paid employees in March of the year."),
    "EMP": ("employment", "Employment (BDS)", "count", 0, "neutral", "BDS paid employment in March of the year."),
    "JOB_CREATION": ("job_creation", "Jobs created in the year", "count", 0, "higher_better", "Jobs added from March of the prior year to March of the year by opening and expanding establishments."),
    "JOB_DESTRUCTION": ("job_destruction", "Jobs lost in the year", "count", 0, "lower_better", "Jobs lost from March of the prior year to March of the year by closing and contracting establishments."),
    "NET_JOB_CREATION": ("net_job_creation", "Net jobs created in the year", "count", 0, "higher_better", "Jobs created minus jobs lost over the 12 months ending March of the year (can be negative)."),
    "JOB_CREATION_RATE": ("job_creation_rate", "Job creation rate", "percent", 1, "higher_better", "Jobs created divided by the average of employment in the prior and current year (BDS DHS denominator), percent."),
    "JOB_DESTRUCTION_RATE": ("job_destruction_rate", "Job destruction rate", "percent", 1, "lower_better", "Jobs lost divided by the average of employment in the prior and current year, percent."),
    "NET_JOB_CREATION_RATE": ("net_job_creation_rate", "Net job creation rate", "percent", 1, "higher_better", "Net jobs created divided by the average of employment in the prior and current year, percent (can be negative)."),
    "ESTABS_ENTRY": ("establishment_entry", "Establishments opened in the year", "count", 0, "neutral", "Establishments with paid employees that did not exist the prior March and exist this March."),
    "ESTABS_EXIT": ("establishment_exit", "Establishments closed in the year", "count", 0, "neutral", "Establishments that existed the prior March and have no paid employees this March."),
    "ESTABS_ENTRY_RATE": ("establishment_entry_rate", "Establishment entry rate", "percent", 1, "higher_better", "Establishments opened divided by the average number of establishments in the prior and current year, percent."),
    "ESTABS_EXIT_RATE": ("establishment_exit_rate", "Establishment exit rate", "percent", 1, "neutral", "Establishments closed divided by the average number of establishments in the prior and current year, percent."),
    "FIRMDEATH_FIRMS": ("firm_exits", "Firms that exited in the year", "count", 0, "neutral", "Firms (all establishments closed) that existed the prior March and have no paid employees this March."),
    "REALLOCATION_RATE": ("reallocation_rate", "Job reallocation rate", "percent", 1, "neutral", "Sum of the job creation and job destruction rates minus the absolute value of the net rate: churn of jobs across establishments."),
}
GETVARS = ",".join(TOT) + ",DENOM"
# rate -> numerator part. Job rates use the published DHS denominator (DENOM = average of employment in t-1 and t). Establishment rates use the average of
# the published ESTAB counts of t-1 and t, which is how BDS defines them; the script checks num / den against the published rate and drops the pair on a mismatch.
RATE_PARTS = {"JOB_CREATION_RATE": "JOB_CREATION", "JOB_DESTRUCTION_RATE": "JOB_DESTRUCTION", "NET_JOB_CREATION_RATE": "NET_JOB_CREATION",
              "REALLOCATION_RATE": "REALLOC", "ESTABS_ENTRY_RATE": "ESTABS_ENTRY", "ESTABS_EXIT_RATE": "ESTABS_EXIT"}
RATE_CHECK = {"n": 0, "bad": 0, "worst": 0.0, "no_counts": 0}


def declare(st):
    for var, (suf, lab, unit, dec, dirn, d) in TOT.items():
        st.declare(f"econdev_bds_{suf}", lab, unit, dec, dirn, "Business Dynamics Statistics: " + d, SRC, "none", "No race detail exists in BDS.", False, "n/a", "business_dynamics")
    for dim, nm in (("firm_age", "firm age"), ("firm_size", "firm employment size"), ("sector", "industry sector")):
        for var in ("FIRM", "EMP", "NET_JOB_CREATION") if dim != "sector" else ("FIRM", "ESTAB", "EMP", "NET_JOB_CREATION"):
            suf, lab, unit, dec, dirn, d = TOT[var]
            st.declare(f"econdev_bds_{suf}_by_{dim}", f"{lab} by {nm}", unit, dec, "neutral" if var != "NET_JOB_CREATION" else "higher_better",
                       f"Business Dynamics Statistics: {d} Broken out by {nm} (the measure field names the class). State only.", SRC, "none", "No race detail exists in BDS.", False, "n/a", "business_dynamics")


def val(r, var):
    return K.num(r.get(var))


BULK = "https://www2.census.gov/programs-surveys/bds/tables/time-series/2023/"


def bulk_flags(fn):
    """{(geoid, year, naics_or_None, VAR): raw} for every non-numeric cell in a BDS bulk file. The Census API returns a withheld cell (D) as 0; the bulk file keeps the D."""
    import csv, time, urllib.request
    p = K.CACHE_ROOT / "bds" / fn
    p.parent.mkdir(parents=True, exist_ok=True)
    if not p.exists():
        time.sleep(0.3)
        p.write_bytes(urllib.request.urlopen(urllib.request.Request(BULK + fn, headers={"User-Agent": "nebraska-equity-atlas-research/1.0"}), timeout=180).read())
    out = {}
    for r in csv.DictReader(open(p, encoding="utf-8", errors="replace")):
        if r.get("st") != "31":
            continue
        gid = "31" + r["cty"].zfill(3) if "cty" in r else "31"
        for k, v in r.items():
            if k in ("year", "st", "cty", "sector", "naics") or v is None:
                continue
            if K.num(v) is None:
                out[(gid, int(r["year"]), r.get("sector"), k.upper())] = v
    return out


def run():
    K.use_cache("bds")
    st = K.Stage("bds"); declare(st)
    names = {}
    import json
    for r in json.loads((K.DATA / "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json").read_text(encoding="utf-8")):
        if r["geography_level"] == "county":
            names[r["geography_id"]] = r["geography_name"]

    flags = {}
    flags.update(bulk_flags("bds2023_st.csv")); flags.update(bulk_flags("bds2023_st_cty.csv"))
    print("non-numeric (withheld) bulk cells:", len(flags), collections.Counter(v for v in flags.values()).most_common(4))

    def emit_tot(gt, gid, nm, rows):
        # corrected values (withheld bulk cells are None) for every year, so the lagged establishment count is available for the rate denominators
        cv = {}
        for r in rows:
            y = int(r["YEAR"])
            cv[y] = {var: (None if flags.get((gid, y, None, var)) is not None else val(r, var)) for var in list(TOT) + ["DENOM"]}
        for r in rows:
            y = int(r["YEAR"])
            if y < Y0:
                continue
            for var, (suf, lab, unit, dec, dirn, d) in TOT.items():
                v = cv[y][var]
                f = flags.get((gid, y, None, var))
                num_ = den_ = None
                if var in RATE_PARTS:
                    c, lag = cv[y], cv.get(y - 1)
                    part = RATE_PARTS[var]
                    if part == "REALLOC":
                        n3 = (c["JOB_CREATION"], c["JOB_DESTRUCTION"], c["NET_JOB_CREATION"])
                        num_ = None if any(x is None for x in n3) else n3[0] + n3[1] - abs(n3[2])
                        den_ = c["DENOM"]
                    elif part.startswith("ESTABS"):
                        num_ = c[part]
                        den_ = None if (c["ESTAB"] is None or lag is None or lag["ESTAB"] is None) else (c["ESTAB"] + lag["ESTAB"]) / 2
                    else:
                        num_, den_ = c[part], c["DENOM"]
                    if v is None or num_ is None or not den_:
                        num_ = den_ = None
                        if v is not None:
                            RATE_CHECK["no_counts"] += 1
                    else:
                        RATE_CHECK["n"] += 1
                        dev = abs(100 * num_ / den_ - v)
                        RATE_CHECK["worst"] = max(RATE_CHECK["worst"], dev)
                        if dev > 0.06:       # published rates are rounded to 0.1 or finer
                            RATE_CHECK["bad"] += 1
                            num_ = den_ = None
                st.add(f"econdev_bds_{suf}", lab, gt, gid, nm, y, v, unit, f"BDS-{y}", "BDS", "all", vintage="2023", flag=f, num_=num_, den_=den_,
                       reason=None if v is not None else ("withheld_to_avoid_disclosure" if f == "D" else "not_published"))

    s = K.census("timeseries/bds", {"get": "YEAR," + GETVARS, "for": "state:31"}, "bds_state")
    emit_tot("state", "31", "Nebraska", s)
    c = K.census("timeseries/bds", {"get": "YEAR," + GETVARS, "for": "county:*", "in": "state:31"}, "bds_county")
    bygid = collections.defaultdict(list)
    for r in c:
        bygid["31" + r["county"]].append(r)
    for gid, rws in bygid.items():
        emit_tot("county", gid, names.get(gid, gid), rws)
    print("rate numerator/denominator check", RATE_CHECK, flush=True)
    print("totals state", len(s), "county", len(c), flush=True)
    for dim, var_dim, labvar in (("firm_age", "FAGE", "FAGE_LABEL"), ("firm_size", "EMPSZFI", "EMPSZFI_LABEL")):
        rows = K.census("timeseries/bds", {"get": f"YEAR,FIRM,EMP,NET_JOB_CREATION,{var_dim},{labvar}", "for": "state:31"}, f"bds_{dim}")
        for r in rows:
            y = int(r["YEAR"])
            if y < Y0 or r[var_dim] == "001":
                continue
            for var in ("FIRM", "EMP", "NET_JOB_CREATION"):
                suf, lab, unit, dec, dirn, d = TOT[var]
                ind = f"econdev_bds_{suf}_by_{dim}"
                v = val(r, var)
                st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", y, v, unit, f"BDS-{y}", "BDS", "all", measure=str(r[labvar]).strip(), vintage="2023",
                       reason=None if v is not None else "not_published")
        print(dim, len(rows), flush=True)
    rows = K.census("timeseries/bds", {"get": "YEAR,FIRM,ESTAB,EMP,NET_JOB_CREATION,NAICS,NAICS_LABEL", "for": "state:31"}, "bds_sector")
    seen = set()
    for r in rows:
        y = int(r["YEAR"])
        code = r["NAICS"]
        if y < Y0 or code not in SECT:
            continue
        seen.add(code)
        for var in ("FIRM", "ESTAB", "EMP", "NET_JOB_CREATION"):
            suf, lab, unit, dec, dirn, d = TOT[var]
            ind = f"econdev_bds_{suf}_by_sector"
            v = val(r, var)
            st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", y, v, unit, f"BDS-{y}", "BDS", "all", measure=SECT[code], vintage="2023",
                   reason=None if v is not None else "not_published")
    print("sector codes seen", sorted(seen), len(rows))
    return st


if __name__ == "__main__":
    st = run()
    st.write("geo_indicators_econdev_bds_state_county_2010_2023.json", "scripts/data-pull/econ_dev/bds.py", SRC, "BDS timeseries (totals state/county; firm age, firm size, sector at state)",
             "BDS has no race detail; years 2010-2023 of a 1978-2023 series")
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-bds.csv")
