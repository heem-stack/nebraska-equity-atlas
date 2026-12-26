"""Assemble the staged rows for LAUS, CES, JOLTS and OEWS from the cached BLS API v1 responses (no network; run fetch_v1.py first).

Annual values are the mean of the 12 monthly values (months that BLS did not publish -> no annual value, suppressed row with reason).
Seasonal basis is stated in every label: LAUS and the annual CES / JOLTS values use NOT seasonally adjusted series (annual averages
published by BLS are unadjusted); the monthly series for CES and JOLTS are the seasonally adjusted headline series.
CBSA (metro) series have no geography level on the site, so they are written to out/bls_msa_series.json (staged, not wired).
Usage: python build_v1.py"""
import glob, json, re, statistics
from pathlib import Path
import common as C, series_plan as P

OUT = Path(__file__).parent / "out"; OUT.mkdir(exist_ok=True)
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def load_series():
    """{seriesID: {(year, 'M01'): float|None}} from every cached v1 response (this fork's cache + the older economics LAUS cache)."""
    V, NOTE = {}, {}
    # v1 first, keyed v2 responses last: where both exist for a cell the v2 value wins (reconcile_v2.py must report 0 mismatches first)
    files = (glob.glob(str(C.CACHE / "v1_*.json")) + glob.glob(str(C.ROOT / "scripts" / "data-pull" / ".cache" / "economics" / "bls_*.json"))
             + glob.glob(str(C.CACHE / "v2_*.json")))
    for f in files:
        d = json.loads(Path(f).read_text(encoding="utf-8"))
        for s in d.get("Results", {}).get("series", []):
            for p in s["data"]:
                v = None if p["value"] in ("-", "") else float(p["value"].replace(",", ""))
                V.setdefault(s["seriesID"], {})[(int(p["year"]), p["period"])] = v
                if p.get("footnotes") and any(x for x in p["footnotes"] if x):
                    NOTE.setdefault(s["seriesID"], {})[(int(p["year"]), p["period"])] = [x.get("text") for x in p["footnotes"] if x]
    return V, NOTE


def months(V, sid, y):
    d = V.get(sid, {})
    return [d.get((y, f"M{m:02d}")) for m in range(1, 13)], any((y, f"M{m:02d}") in d for m in range(1, 13))


def mean12(V, sid, y):
    vals, present = months(V, sid, y)
    if not present:
        return "no_series_data", None
    if any(v is None for v in vals):
        return "source_month_missing", None
    return None, sum(vals) / 12


PUBLISHED_ANNUAL = "bls_published_annual_average"


def ann(V, sid, y):
    """(reason, value, basis). The mean of the 12 monthly values; when a month was not published (October 2025: no household survey during the federal
    shutdown) the value is BLS's own published annual average (period M13) for that series, flagged with annual_basis. Never a mean of fewer than 12 months.
    Evidence for the fallback (reconcile in the report): for the count series the published annual average equals the 12-month mean in every year where both exist."""
    why, v = mean12(V, sid, y)
    if v is not None:
        return None, v, None
    m13 = V.get(sid, {}).get((y, "M13"))
    if why == "source_month_missing" and m13 is not None:
        return None, m13, PUBLISHED_ANNUAL
    return why, None, None


def last_month(V, sid):
    ks = [k for k, v in V.get(sid, {}).items() if v is not None and k[1].startswith("M") and k[1] != "M13"]
    return max(ks) if ks else None


def laus_rows(V, names):
    rows, gaps = [], []
    L_RATE = ("bls_laus_unemployment_rate", "Unemployment rate (BLS LAUS, annual average)")
    L_LF = ("bls_laus_labor_force", "Labor force (BLS LAUS, annual average)")
    geos = [("31", "Nebraska", "state")] + [(f, n, "county") for f, n in sorted(names.items())]
    ymax = 2026
    for gid, gname, lvl in geos:
        for y in range(2010, ymax + 1):
            if lvl == "state":
                lf_s, u_s, e_s, r_s = (P.laus_state(m) for m in ("006", "004", "005", "003"))
                w1, lf, b1 = ann(V, lf_s, y); w2, un, b2 = ann(V, u_s, y); w3, em, b3 = ann(V, e_s, y)
                ok = lf is not None and un is not None
                lfv, rate, unv, emv = (round(lf) if ok else None), (round(100 * un / lf, 1) if ok else None), (round(un) if ok else None), (round(em) if em is not None else None)
                why = w1 or w2
                ex_r = {"annual_basis": PUBLISHED_ANNUAL} if ok and (b1 or b2) else {}
                ex_l = {"annual_basis": PUBLISHED_ANNUAL} if ok and b1 else {}
                ex_u = {"annual_basis": PUBLISHED_ANNUAL} if ok and b2 else {}
                ex_e = {"annual_basis": PUBLISHED_ANNUAL} if em is not None and b3 else {}
                rows += [C.row(L_RATE[0], L_RATE[1], gid, gname, lvl, y, rate, "percent_0_100", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason=why, **ex_r),
                         C.row(L_LF[0], L_LF[1], gid, gname, lvl, y, lfv, "count", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason=why, **ex_l),
                         C.row("bls_laus_unemployed", "Unemployed persons (BLS LAUS, annual average)", gid, gname, lvl, y, unv, "count", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason=why or w2, **ex_u),
                         C.row("bls_laus_employed", "Employed persons (BLS LAUS, annual average)", gid, gname, lvl, y, emv, "count", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason=w3, **ex_e)]
            else:
                rs, lfs = P.laus_county(gid, "003"), P.laus_county(gid, "006")
                rv, rpres = months(V, rs, y); lv, lpres = months(V, lfs, y)
                if not rpres and not lpres:
                    gaps.append((gid, y)); continue
                full_l = lpres and all(v is not None for v in lv)
                full_r = rpres and all(v is not None for v in rv) and full_l
                rate = round(100 * sum(r / 100 * l for r, l in zip(rv, lv)) / sum(lv), 1) if full_r else None
                lfv = round(sum(lv) / 12) if full_l else None
                b_l = b_r = None
                if lfv is None and lpres:                       # a month is missing: use BLS's published annual average of the labor force
                    wl, lf13, b_l = ann(V, lfs, y)
                    lfv = round(lf13) if lf13 is not None else None
                if rate is None and rpres:                      # annual rate from the published annual levels (= the labor-force-weighted mean of the monthly rates)
                    wu, un13, b_u = ann(V, P.laus_county(gid, "004"), y)
                    wl2, lf13b, b_l2 = ann(V, lfs, y)
                    if un13 is not None and lf13b:
                        rate, b_r = round(100 * un13 / lf13b, 1), PUBLISHED_ANNUAL
                rows += [C.row(L_RATE[0], L_RATE[1], gid, gname, lvl, y, rate, "percent_0_100", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason="source_month_missing" if rpres and rate is None else "no_series_data",
                               **({"annual_basis": PUBLISHED_ANNUAL} if b_r else {})),
                         C.row(L_LF[0], L_LF[1], gid, gname, lvl, y, lfv, "count", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual", reason="source_month_missing" if lpres and lfv is None else "no_series_data",
                               **({"annual_basis": PUBLISHED_ANNUAL} if b_l else {}))]
                # employed / unemployed counts (keyed v2 pull): same annual-average rule, rows exist only where the series was pulled
                for m, ind, lab in (("004", "bls_laus_unemployed", "Unemployed persons (BLS LAUS, annual average)"), ("005", "bls_laus_employed", "Employed persons (BLS LAUS, annual average)")):
                    sid_c = P.laus_county(gid, m)
                    cv, cpres = months(V, sid_c, y)
                    if cpres:
                        wc, cval, bc = ann(V, sid_c, y)
                        rows.append(C.row(ind, lab, gid, gname, lvl, y, round(cval) if cval is not None else None, "count", f"BLS-LAUS-{y}", "LAUS-monthly-to-annual",
                                          reason=None if cval is not None else "source_month_missing", **({"annual_basis": PUBLISHED_ANNUAL} if bc else {})))
    # drop rows that are empty only because the query has not run yet (no series data at all) -> they are listed as gaps, not published as suppressed
    rows = [r for r in rows if not (r["value"] is None and r["suppression_reason"] == "no_series_data")]
    return rows, gaps


def laus_monthly_rows(V, names):
    rows = []
    for gid, gname, lvl in [("31", "Nebraska", "state")] + [(f, n, "county") for f, n in sorted(names.items())]:
        for m, ind, lab, unit in (("003", "bls_laus_unemployment_rate_monthly", "Unemployment rate (BLS LAUS, monthly, not seasonally adjusted)", "percent_0_100"),
                                  ("006", "bls_laus_labor_force_monthly", "Labor force (BLS LAUS, monthly, not seasonally adjusted)", "count")):
            sid = P.laus_state(m) if lvl == "state" else P.laus_county(gid, m)
            for (y, per), v in sorted(V.get(sid, {}).items()):
                if per == "M13" or y < 2010: continue
                rows.append(C.row(ind, lab, gid, gname, lvl, y, v, unit, f"BLS-LAUS-{y}", "LAUS-monthly", measure=MONTHS[int(per[1:]) - 1],
                                  reason="source_value_not_published", period=f"{y}-{per[1:]}"))
    return rows


def state_series_rows(V):
    rows = []
    # JOLTS rates: annual = mean of 12 monthly SA rates (descriptive average of monthly rates, not a BLS published annual rate); monthly rows too.
    for el, nm in P.JOLTS_EL.items():
        if el == "OS": continue
        sid = P.jolts(el, "R")
        lab = {"JO": "Job openings rate", "HI": "Hires rate", "TS": "Total separations rate", "QU": "Quits rate", "LD": "Layoffs and discharges rate"}[el]
        nsa = sid.replace("JTS", "JTU", 1)
        for y in range(2010, 2027):
            use, basis = (nsa, "not seasonally adjusted") if nsa in V else (sid, "seasonally adjusted")
            why, v = mean12(V, use, y)
            if why == "no_series_data": continue
            rows.append(C.row(f"bls_jolts_{nm}_rate", f"{lab} (JOLTS, average of monthly rates)", "31", "Nebraska", "state", y, None if v is None else round(v, 2),
                              "percent_0_100", f"BLS-JOLTS-{y}", "JOLTS-state", reason=why, seasonal_basis=basis))
        for (y, per), val in sorted(V.get(sid, {}).items()):
            if y >= 2010 and per != "M13":
                rows.append(C.row(f"bls_jolts_{nm}_rate_monthly", f"{lab} (JOLTS, monthly, seasonally adjusted)", "31", "Nebraska", "state", y, val, "percent_0_100",
                                  f"BLS-JOLTS-{y}", "JOLTS-state-SA", measure=MONTHS[int(per[1:]) - 1], reason="source_value_not_published", period=f"{y}-{per[1:]}"))
    # CES: annual = mean of 12 monthly values (thousands -> persons). NSA preferred; SA used only if no NSA series has been pulled (flagged in basis field).
    for ind, nm in P.CES_SUPER.items():
        sa, nsa = P.ces_state(ind, "01"), P.ces_state(ind, "01").replace("SMS", "SMU", 1)
        for y in range(2010, 2027):
            sid, basis = (nsa, "not seasonally adjusted") if nsa in V else (sa, "seasonally adjusted")
            why, v = mean12(V, sid, y)
            if why == "no_series_data": continue
            rows.append(C.row("bls_ces_employment_by_industry", "Nonfarm employment by industry (CES, annual average)", "31", "Nebraska", "state", y,
                              None if v is None else int(round(v * 1000)), "count", f"BLS-CES-{y}", "CES-state", measure=nm, reason=why, seasonal_basis=basis))
    sid = P.ces_state("00000000", "01")
    for (y, per), val in sorted(V.get(sid, {}).items()):
        if y >= 2010 and per != "M13":
            rows.append(C.row("bls_ces_total_nonfarm_employment_monthly", "Total nonfarm employment (CES, monthly, seasonally adjusted)", "31", "Nebraska", "state", y,
                              None if val is None else int(round(val * 1000)), "count", f"BLS-CES-{y}", "CES-state-SA", measure=MONTHS[int(per[1:]) - 1],
                              reason="source_value_not_published", period=f"{y}-{per[1:]}"))
    return rows


def oews_rows(V):
    rows = []
    MAJ = {}
    for occ in P.OEWS_MAJOR:
        MAJ[occ] = None
    for occ in P.OEWS_MAJOR:
        for dt, (ind, lab, unit) in {"01": ("bls_oews_employment", "Employment by occupation group (OEWS)", "count"),
                                     "13": ("bls_oews_median_annual_wage", "Median annual wage by occupation group (OEWS)", "usd")}.items():
            sid = P.oews_state(occ, dt)
            for (y, per), v in sorted(V.get(sid, {}).items()):
                if y < 2010: continue
                rows.append(C.row(ind, lab, "31", "Nebraska", "state", y, None if v is None else int(round(v)), unit, f"BLS-OEWS-{y}", "OEWS-state",
                                  measure=OCC.get(occ, occ), reason="source_value_not_published", soc_group=occ[:2] + "-0000"))
    return rows


OCC = {"000000": "All occupations", "110000": "Management", "130000": "Business and financial operations", "150000": "Computer and mathematical",
       "170000": "Architecture and engineering", "190000": "Life, physical, and social science", "210000": "Community and social service",
       "230000": "Legal", "250000": "Educational instruction and library", "270000": "Arts, design, entertainment, sports, and media",
       "290000": "Healthcare practitioners and technical", "310000": "Healthcare support", "330000": "Protective service",
       "350000": "Food preparation and serving related", "370000": "Building and grounds cleaning and maintenance", "390000": "Personal care and service",
       "410000": "Sales and related", "430000": "Office and administrative support", "450000": "Farming, fishing, and forestry",
       "470000": "Construction and extraction", "490000": "Installation, maintenance, and repair", "510000": "Production",
       "530000": "Transportation and material moving"}


def msa_side_file(V):
    out = {}
    for a, nm in P.CES_MSA.items():
        for tag, sid in (("laus_rate", P.laus_msa(a, "003")), ("laus_labor_force", P.laus_msa(a, "006")), ("ces_total_nonfarm", P.ces_msa(a)), ("ces_total_private", f"SMU{P.NE}{a}05000000" + "01")):
            if sid in V:
                out[f"{a}|{nm}|{tag}"] = {f"{y}-{p[1:]}": v for (y, p), v in sorted(V[sid].items())}
    return out


if __name__ == "__main__":
    V, NOTE = load_series()
    names = C.county_names()
    print("series loaded:", len(V))
    laus, gaps = laus_rows(V, names)
    mon = laus_monthly_rows(V, names)
    st = state_series_rows(V)
    oe = oews_rows(V)
    for fn, rows in (("geo_indicators_workforce_bls_laus_annual_2010_2026.json", laus), ("geo_indicators_workforce_bls_laus_monthly_2010_2026.json", mon),
                     ("geo_indicators_workforce_bls_ces_jolts_state_2010_2026.json", st), ("geo_indicators_workforce_bls_oews_state_2010_2025.json", oe)):
        if rows:
            C.write_json(C.DATA_DIR / fn, rows); print("wrote", fn, len(rows))
    (OUT / "bls_msa_series.json").write_text(json.dumps(msa_side_file(V)), encoding="utf-8")
    (OUT / "laus_gaps.json").write_text(json.dumps(gaps), encoding="utf-8")
    print("laus county-year gaps (series not yet pulled):", len(gaps))
