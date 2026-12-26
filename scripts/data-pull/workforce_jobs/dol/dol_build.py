"""Pure transforms from DOL API rows to staged geo_indicators rows (no network, no key). Tested by test_dol.py.

UI state weekly claims (ETA 539, dataset 10306, columns st, rptdate, c2 week of unemployment claimed, c3 initial claims state UI,
c8 continued weeks claimed state UI): calendar-year totals for Nebraska. Initial claims are assigned to the year of the report
week-ending date (rptdate); continued weeks claimed to the year of the week of unemployment claimed (c2). A year is published
only when the source has a value for every week of it (52 or 53 weeks); an incomplete latest year is reported as a gap.

Registered apprenticeship (RAPIDS, dataset 10264, one row per apprentice record): counts of distinct apprentice_id by fiscal year,
table (new / active / exiter), county of residence (appr_county_fips) and race group. Race basis: DOL carries race and ethnicity
as separate fields; Hispanic or Latino (any race) is its own group and the other groups are by race alone; records with no
reported ethnicity are placed by their race (the note in the metadata says so); records with no reported race count toward 'all'
only, so the groups never overlap and never exceed 'all'.
"""
import collections, datetime, re

NE = "31"
RACE_LABEL = {"all": "All", "black": "Black", "white": "White", "hispanic": "Latino", "asian": "Asian American", "aian": "Native American",
              "nhpi": "Pacific Islander", "multiracial": "Mixed/other", "other": "Other"}


def num(x):
    if x is None or x == "":
        return None
    try:
        return float(str(x).replace(",", ""))
    except ValueError:
        return None


def parse_date(s):
    if not s:
        return None
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(s))
    return datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else None


def row(ind, label, gid, gname, level, year, value, unit, source, table, race="all", reason=None, **extra):
    r = {"indicator_id": ind, "indicator": label, "domain": "workforce", "geography_id": gid, "geography_name": gname, "geography_level": level,
         "geo_type": level, "race_group": race, "raceth_label": RACE_LABEL[race], "value": value, "unit": unit, "year": year,
         "suppressed": value is None, "suppression_reason": reason if value is None else None, "source": source, "table": table, "vintage": str(year)}
    r.update(extra)
    return r


# ---------------------------------------------------------------- UI claims
UI_IDS = {
    "initial": ("dol_ui_initial_claims_annual", "Initial unemployment insurance claims, state program (calendar-year total)"),
    "continued": ("dol_ui_continued_weeks_claimed_annual", "Continued weeks claimed, state unemployment insurance program (calendar-year total)"),
}


def ui_annual(rows, min_year=2010):
    """rows: dicts for one state. Returns (staged_rows, gaps list of strings, year_summary dict)."""
    init, cont = collections.defaultdict(dict), collections.defaultdict(dict)    # year -> {week_key: value or None}
    for r in rows:
        if str(r.get("st", "")).upper() not in ("NE", "NEBRASKA", "31"):
            continue
        d, wk = parse_date(r.get("rptdate")), parse_date(r.get("c2"))
        if d:
            init[d.year][d.isoformat()] = num(r.get("c3"))
        if wk:
            cont[wk.year][wk.isoformat()] = num(r.get("c8"))
    out, gaps, summ = [], [], {}
    for kind, store in (("initial", init), ("continued", cont)):
        ind, lab = UI_IDS[kind]
        for y in sorted(store):
            if y < min_year:
                continue
            weeks = store[y]
            complete = len(weeks) >= 52
            if not complete:
                gaps.append(f"{ind} {y}: only {len(weeks)} weeks published (incomplete year, not staged)"); continue
            miss = [k for k, v in weeks.items() if v is None]
            val = None if miss else int(round(sum(weeks.values())))
            out.append(row(ind, lab, NE, "Nebraska", "state", y, val, "count", f"DOL-ETA539-{y}", "ui_state_weekly_claims",
                           reason="source_week_missing" if miss else None, period=str(y), weeks_in_total=len(weeks)))
            summ.setdefault(kind, {})[y] = {"weeks": len(weeks), "value": val}
    return out, gaps, summ


# ---------------------------------------------------------------- apprenticeship
APPR_IDS = {
    "new": ("dol_apprentices_new", "New registered apprentices (by federal fiscal year of start)"),
    "active": ("dol_apprentices_active", "Active registered apprentices (by federal fiscal year)"),
    "completed": ("dol_apprentices_completed", "Registered apprentices who completed their program (by federal fiscal year)"),
}


def race_group(race, ethnicity):
    """-> (group or None, ethnicity_reported bool). None = race not reported (counts toward 'all' only)."""
    e = str(ethnicity or "").strip().lower()
    hisp = bool(re.match(r"^(1\b|hispanic)", e)) and not e.startswith("non")
    eth_known = bool(re.match(r"^(1\b|2\b|hispanic|non)", e))
    if hisp:
        return "hispanic", True
    r = str(race or "").strip().lower()
    for pat, g in (("black", "black"), ("african", "black"), ("white", "white"), ("asian", "asian"), ("american indian", "aian"), ("alaska", "aian"),
                   ("native hawaiian", "nhpi"), ("pacific", "nhpi"), ("two or more", "multiracial"), ("multi", "multiracial")):
        if pat in r:
            return g, eth_known
    if re.match(r"^(other|8\b)", r):
        return "other", eth_known
    return None, eth_known


def table_kind(name, status):
    n = str(name or "").lower()
    if "new" in n:
        return "new"
    if "active" in n:
        return "active"
    if "exit" in n:
        return "completed" if str(status or "").strip().upper() in ("CO", "COMPLETED", "COMPLETER") else None
    return None


def county_fips(v):
    s = re.sub(r"\D", "", str(v or ""))
    if len(s) == 3:
        s = NE + s
    return s if len(s) == 5 and s.startswith(NE) else None


def apprenticeship_counts(rows, county_names):
    """rows: dicts of apprentice records for residents of Nebraska. Returns (staged_rows, summary)."""
    sets = collections.defaultdict(set)      # (kind, fy, gid, level, group) -> {apprentice ids}
    n_unknown_table = n_no_fy = n_no_county = n_eth_unknown = 0
    for r in rows:
        kind = table_kind(r.get("table_name"), r.get("apprentice_status_code"))
        if kind is None:
            n_unknown_table += 1; continue
        fy = num(r.get("fiscal_year"))
        if fy is None:
            n_no_fy += 1; continue
        fy = int(fy)
        aid = str(r.get("apprentice_id") or r.get("apprentice_number") or id(r))
        grp, eth = race_group(r.get("race"), r.get("ethnicity"))
        n_eth_unknown += 0 if eth else 1
        cf = county_fips(r.get("appr_county_fips"))
        n_no_county += 0 if cf else 1
        for gid, level in ((NE, "state"), (cf, "county")):
            if gid is None:
                continue
            sets[(kind, fy, gid, level, "all")].add(aid)
            if grp:
                sets[(kind, fy, gid, level, grp)].add(aid)
    out = []
    for (kind, fy, gid, level, grp), ids in sorted(sets.items()):
        ind, lab = APPR_IDS[kind]
        out.append(row(ind, lab, gid, "Nebraska" if level == "state" else county_names.get(gid, gid), level, fy, len(ids), "count", f"DOL-RAPIDS-FY{fy}",
                       "apprenticeship_data", race=grp, numerator=len(ids), fiscal_year=fy, period=f"FY{fy}"))
    return out, {"rows_in": len(rows), "unrecognized_table_or_status": n_unknown_table, "no_fiscal_year": n_no_fy, "no_valid_nebraska_county": n_no_county,
                 "ethnicity_not_reported": n_eth_unknown, "staged_rows": len(out)}
