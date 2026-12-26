"""Annual Business Survey (ABS) company summary and Nonemployer Statistics by Demographics (NES-D), by race and ethnicity of OWNER.

Extends the existing file geo_indicators_economics_abs_state_county_2018_2024.json (state 2018-2024, county 2022-2024):
  * 2017 vintage: state, county, economic place (the Economic Census-based first ABS release);
  * economic place (city/village/town) for the vintages the API publishes it (2017, 2022, 2024) -> site place ids;
  * county for 2017 (2018-2021 and, for places, 2018-2021 and 2023 vintages are NOT published by Census: ledger rows say so);
  * heavy detail kept in a SEPARATE state file: sector x owner race and employment-size x owner race (state shard budget).
Same ids and formulas as the existing script (scripts/data-pull/economics/abs_business_ownership.py): a cell Census flags (*_F) is null,
never 0; 2018-2021 employer receipts are a placeholder and are not published; 2022/2023 county zeros without a flag are undisclosed.
Race = race of OWNER(S): a firm is counted in each race group present among its owners, so groups overlap and never sum; Hispanic is
any race (ETH_GROUP 020); White is not limited to non-Hispanic. 'year' is the ABS vintage (API YEAR).
Dollars: NOMINAL dollars of the data year (published in $1,000, converted). Relative standard errors (employer firms) are carried as
rse_percent and as a 90% moe (1.645 x RSE x value) so the reliability standard can classify them.
"""
import json, collections, sys
import common as K
from common import DATA

SRC_CS = "U.S. Census Bureau, Annual Business Survey (ABS), Company Summary"
SRC_ND = "U.S. Census Bureau, Nonemployer Statistics by Demographics (NES-D), Company Summary"
EXISTING = DATA / "geo_indicators_economics_abs_state_county_2018_2024.json"
MAP = {"all": ("00", "001"), "white": ("30", "001"), "black": ("40", "001"), "aian": ("50", "001"),
       "asian": ("60", "001"), "nhpi": ("70", "001"), "hispanic": ("00", "020")}
SECT = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities", "23": "Construction",
        "31-33": "Manufacturing", "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information",
        "52": "Finance and insurance", "53": "Real estate and rental and leasing", "54": "Professional, scientific, and technical services",
        "55": "Management of companies and enterprises", "56": "Administrative and support and waste management and remediation services",
        "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation",
        "72": "Accommodation and food services", "81": "Other services (except public administration)"}
RACE_NOTE = ("Race and ethnicity of the business OWNER(S), not of workers. A firm appears in every race group represented among its owners, so groups overlap and must not be summed; "
             "Hispanic is any race; White is not limited to non-Hispanic. Firms whose owners' race is not classified are in the 'all' total only.")
EMP_SIZE_NOTE = "ABS employment-size class of the firm (EMPSZFI)."


def naics_var(v):
    return "NAICS2017" if v < 2022 else "NAICS2022"


def ids_core(st):
    ra = RACE_NOTE
    st.declare("abs_employer_firms", "Employer firms by owner race", "count", 0, "higher_better",
               "Annual Business Survey: employer firms (businesses with paid employees) by race/ethnicity of owner. Firms can have owners of several races.", SRC_CS, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership", extends="abs_employer_firms")
    st.declare("abs_employer_firm_employment", "Employees of employer firms by owner race", "count", 0, "higher_better",
               "Annual Business Survey: paid employees of employer firms by owner race. A withheld cell carries an employment size range in value_band.", SRC_CS, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership", extends="abs_employer_firm_employment")
    st.declare("abs_employer_firm_payroll", "Annual payroll of employer firms by owner race", "usd", 0, "higher_better",
               "Annual Business Survey: annual payroll of employer firms by owner race, NOMINAL dollars of the data year (published in $1,000).", SRC_CS, "owner_race_any_ethnicity", ra, False, "nominal", "business_ownership", extends="abs_employer_firm_payroll")
    st.declare("abs_employer_firm_receipts", "Sales/receipts of employer firms by owner race", "usd", 0, "higher_better",
               "Annual Business Survey: sales, value of shipments or revenue of employer firms by owner race, NOMINAL dollars (published in $1,000). Not published in the 2018-2021 vintages.", SRC_CS, "owner_race_any_ethnicity", ra, False, "nominal", "business_ownership", extends="abs_employer_firm_receipts")
    st.declare("abs_employer_firm_share", "Share of employer firms by owner race", "percent", 1, "higher_better",
               "Employer firms owned by this race group as a percent of all employer firms in the area (groups overlap).", SRC_CS, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership", extends="abs_employer_firm_share")
    st.declare("abs_nonemployer_firms", "Nonemployer firms by owner race", "count", 0, "higher_better",
               "Nonemployer Statistics by Demographics: firms without paid employees by race/ethnicity of owner (administrative records, not a survey).", SRC_ND, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership", extends="abs_nonemployer_firms")
    st.declare("abs_nonemployer_receipts", "Receipts of nonemployer firms by owner race", "usd", 0, "higher_better",
               "NES-D receipts of nonemployer firms by owner race, NOMINAL dollars (published in $1,000).", SRC_ND, "owner_race_any_ethnicity", ra, False, "nominal", "business_ownership", extends="abs_nonemployer_receipts")
    st.declare("abs_nonemployer_firm_share", "Share of nonemployer firms by owner race", "percent", 1, "higher_better",
               "Nonemployer firms owned by this race group as a percent of all nonemployer firms in the area (groups overlap).", SRC_ND, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership", extends="abs_nonemployer_firm_share")


def ids_heavy(st):
    ra = RACE_NOTE
    for i, nm, u, d, src in (("employer_firms", "Employer firms", "count", "ABS employer firms", SRC_CS), ("employer_employment", "Employees of employer firms", "count", "ABS paid employees of employer firms", SRC_CS),
                             ("employer_receipts", "Sales/receipts of employer firms", "usd", "ABS sales/receipts of employer firms, NOMINAL dollars (published in $1,000; not published in 2018-2021 vintages)", SRC_CS),
                             ("nonemployer_firms", "Nonemployer firms", "count", "NES-D firms without paid employees", SRC_ND), ("nonemployer_receipts", "Receipts of nonemployer firms", "usd", "NES-D receipts of nonemployer firms, NOMINAL dollars (published in $1,000)", SRC_ND)):
        st.declare(f"econdev_abs_{i}_by_sector", f"{nm} by owner race and industry sector", u, 0, "higher_better",
                   f"{d}, by NAICS 2-digit sector (the measure field names the sector) and race/ethnicity of owner.", src, "owner_race_any_ethnicity", ra, False, "nominal" if u == "usd" else "n/a", "business_ownership_by_industry")
    st.declare("econdev_abs_employer_firms_by_size", "Employer firms by owner race and employment size of firm", "count", 0, "neutral",
               "ABS employer firms by number of employees of the firm (the measure field names the size class) and race/ethnicity of owner.", SRC_CS, "owner_race_any_ethnicity", ra, False, "n/a", "business_ownership_by_size")


OVERLAY = []  # precision fields for rows that already exist in the served file (not re-staged): merged by stat-datawriter on (indicator_id, geography_id, year, race_group)


def fnum(x):
    return K.num(x)


def V(r, var):
    f = r.get(var + "_F")
    if f not in (None, "", " "):
        return None, f
    return fnum(r.get(var)), None


# Relative standard error (percent) published beside each employer-firm measure (ABSCS). Nonemployer measures (FIRMNOPD, RCPNOPD) have NO published
# precision field (the ABSNESD variable list has _S only for the employer and all-firm measures), so those rows carry none and are flagged in the definition.
SE_VAR = {"FIRMPDEMP": "FIRMPDEMP_S", "EMP": "EMP_S", "PAYANN": "PAYANN_S", "RCPPDEMP": "RCPPDEMP_S"}


def rse_moe(r, var, v):
    """(rse_percent, 90% moe in the unit of v) from the published relative standard error; (None, None) when the cell is withheld or has no published RSE."""
    sv = SE_VAR.get(var)
    rse = fnum(r.get(sv)) if (sv and v is not None) else None
    if rse is None:
        return None, None
    return rse, round(1.645 * v * rse / 100, 2)


def src_label(ds, vint):
    """Row source text. NES-D rows spell out the programme name (administrative records) instead of the bare code ABSNESD-yyyy."""
    return f"{SRC_ND} ({ds.upper()}-{vint})" if ds == "absnesd" else f"{ds.upper()}-{vint}"


def kdol(v):
    return None if v is None else v * 1000


EMPBAND = {"a": "0-19 employees", "b": "20-99 employees", "c": "100-249 employees", "e": "250-499 employees", "f": "500-999 employees", "g": "1,000-2,499 employees",
           "h": "2,500-4,999 employees", "i": "5,000-9,999 employees", "j": "10,000-24,999 employees", "k": "25,000-49,999 employees", "l": "50,000-99,999 employees", "m": "100,000 or more employees"}
FLAGWHY = {"D": "withheld_to_avoid_disclosing_a_firm", "S": "does_not_meet_publication_standards", "X": "not_applicable", "N": "not_available", "A": "not_available", "W": "withheld", "O": "not_available"}


def fetch(ds, vint, geo_for, geo_in, extra=None):
    nv = naics_var(vint)
    base = "NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,"
    if ds == "abscs":
        var = "FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S,EMP,EMP_F,EMP_S,PAYANN,PAYANN_F,PAYANN_S,RCPPDEMP,RCPPDEMP_F,RCPPDEMP_S,"
    else:
        var = "FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F,"
    p = {"get": base + var + nv, "for": geo_for, nv: "00"}
    if geo_in:
        p["in"] = geo_in
    if extra:
        p.update(extra)
        if extra.get("get_extra"):
            p["get"] += "," + p.pop("get_extra")
    rows = K.census(f"{vint}/{ds}", p, f"{ds}{vint}")
    return [r for r in rows if r.get("SEX") == "001" and r.get("VET_GROUP") == "001"]


def place_fips(r):
    ec = r.get("economic place") or r.get("place") or ""
    nm = r.get("NAME", "")
    if nm.startswith("Balance of") or nm.endswith("County, Nebraska") or "County" in nm.split(",")[0].split()[-1:]:
        return None
    return "31" + ec[-5:] if ec else None


def build(st, vints, existing_keys, heavy=False):
    cmp_rows = []
    drop_places = collections.Counter()
    bridge = K.ne_places()
    flags_seen = collections.Counter()
    for vint in vints:
        for gt, gf, gi in (("state", "state:31", None), ("county", "county:*", "state:31"), ("place", "economic place:*", "state:31")):
            if heavy and gt != "state":
                continue
            for ds in ("abscs", "absnesd"):
                try:
                    rs = fetch(ds, vint, gf, gi)
                except RuntimeError as e:
                    print("fetch fail", ds, vint, gt, str(e)[:80], file=sys.stderr); rs = []
                if not rs:
                    continue
                by = {}
                for r in rs:
                    if gt == "state":
                        gid = "31"
                    elif gt == "county":
                        gid = "31" + r["county"]
                    else:
                        gid = place_fips(r)
                        if gid is None:
                            continue
                    by[(gid, r["RACE_GROUP"], r["ETH_GROUP"])] = r
                gids = sorted({k[0] for k in by})
                for gid in gids:
                    if gt == "place" and gid not in bridge:
                        drop_places[(vint, gid)] += 1
                        continue
                    tot_row = by.get((gid, "00", "001"))
                    for race, (rg, eg) in MAP.items():
                        r = by.get((gid, rg, eg))
                        if not r:
                            continue
                        yr = int(r["YEAR"])
                        name = "Nebraska" if gt == "state" else (r["NAME"] if gt == "county" else bridge[gid]["name"])
                        if ds == "abscs":
                            cells = {}
                            for ind, var, conv, unit in (("abs_employer_firms", "FIRMPDEMP", None, "count"), ("abs_employer_firm_employment", "EMP", None, "count"),
                                                         ("abs_employer_firm_payroll", "PAYANN", kdol, "usd"), ("abs_employer_firm_receipts", "RCPPDEMP", kdol, "usd")):
                                v, f = V(r, var)
                                if ind == "abs_employer_firm_receipts" and 2018 <= vint <= 2021:
                                    v, f = None, "placeholder_not_published"
                                cells[ind] = (conv(v) if conv else v, f, unit, var)
                            n = cells["abs_employer_firms"][0]
                            tot = V(tot_row, "FIRMPDEMP")[0] if tot_row else None
                            shid = "abs_employer_firm_share"
                        else:
                            cells = {}
                            for ind, var, conv, unit in (("abs_nonemployer_firms", "FIRMNOPD", None, "count"), ("abs_nonemployer_receipts", "RCPNOPD", kdol, "usd")):
                                v, f = V(r, var)
                                cells[ind] = (conv(v) if conv else v, f, unit, var)
                            n = cells["abs_nonemployer_firms"][0]
                            tot = V(tot_row, "FIRMNOPD")[0] if tot_row else None
                            shid = "abs_nonemployer_firm_share"
                        cells[shid] = (None if n is None or not tot else round(100 * n / tot, 2), None, "percent", None)
                        for ind, (v, f, unit, var) in cells.items():
                            if f:
                                flags_seen[f] += 1
                            # known quirk: 2022/2023 vintages code undisclosed county cells as 0 (2024 uses null); same rule for unflagged zero cells at county/place
                            if gt in ("county", "place") and v == 0 and ind not in (shid,) and race != "all":
                                v, f = None, f or "zero_without_flag_treated_as_undisclosed"
                            ek = (ind, "31" if gt == "state" else (gid if gt == "county" else bromide(gid, bridge)), yr, race)
                            band = EMPBAND.get(f) if (var == "EMP" and f) else None
                            rse, moe = rse_moe(r, var, v) if ds == "abscs" else (None, None)
                            reason = None
                            if v is None:
                                reason = FLAGWHY.get(f, f"source_flag_{f}" if f else "not_published")
                            if ek in existing_keys:
                                cmp_rows.append({"key": list(ek), "staged": v, "existing": existing_keys[ek]})
                                nn, dd = (n, tot) if ind == shid else (None, None)
                                if v is not None and any(x is not None for x in (moe, rse, nn, dd)):
                                    OVERLAY.append({"indicator_id": ind, "geography_id": ek[1], "year": yr, "race_group": race, "value": v, "moe": moe,
                                                    "moe_level": 0.9 if moe is not None else None, "rse_percent": rse, "numerator": nn, "denominator": dd})
                                continue
                            st.add(ind, st.meta[ind]["label"], gt, gid, name, yr, v, unit, src_label(ds, vint), ds.upper(), race,
                                   flag=f, band=band, moe=moe, rse=rse, reason=reason, vintage=str(vint),
                                   num_=n if ind == shid else None, den_=tot if ind == shid else None,
                                   extra={"moe_level": 0.9} if moe is not None else None)
    return cmp_rows, drop_places, flags_seen


def bromide(gid, bridge):
    return bridge[gid]["city_id"] if gid in bridge else gid


def build_heavy(st, vints):
    """Sector x owner race and employment size x owner race at state level (separate file)."""
    for vint in vints:
        nv = naics_var(vint)
        for ds in ("abscs", "absnesd"):
            ext = {"INDLEVEL": "2", nv: "*"} if True else None
            try:
                rs = fetch(ds, vint, "state:31", None, extra={nv: "*", "INDLEVEL": "2"})
            except RuntimeError as e:
                print("heavy fail", ds, vint, str(e)[:80], file=sys.stderr); rs = []
            tot = {}
            for r in rs:
                code = r.get(nv)
                if code not in SECT:
                    continue
                key = (r["RACE_GROUP"], r["ETH_GROUP"])
                race = next((k for k, v in MAP.items() if v == key), None)
                if race is None:
                    continue
                yr = int(r["YEAR"])
                if ds == "abscs":
                    spec = (("econdev_abs_employer_firms_by_sector", "FIRMPDEMP", None, "count"), ("econdev_abs_employer_employment_by_sector", "EMP", None, "count"),
                            ("econdev_abs_employer_receipts_by_sector", "RCPPDEMP", kdol, "usd"))
                else:
                    spec = (("econdev_abs_nonemployer_firms_by_sector", "FIRMNOPD", None, "count"), ("econdev_abs_nonemployer_receipts_by_sector", "RCPNOPD", kdol, "usd"))
                for ind, var, conv, unit in spec:
                    v, f = V(r, var)
                    if ind.endswith("employer_receipts_by_sector") and ds == "abscs" and 2018 <= vint <= 2021:
                        v, f = None, "placeholder_not_published"
                    v = conv(v) if (conv and v is not None) else v
                    rse, moe = rse_moe(r, var, v) if ds == "abscs" else (None, None)
                    st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", yr, v, unit, src_label(ds, vint), ds.upper(), race, measure=SECT[code],
                           flag=f, band=(EMPBAND.get(f) if var == "EMP" and f else None), moe=moe, rse=rse,
                           reason=(FLAGWHY.get(f, f"source_flag_{f}") if (v is None and f) else ("not_published" if v is None else None)), vintage=str(vint),
                           extra={"moe_level": 0.9} if moe is not None else None)
        print("heavy", vint, "ok", flush=True)


def run():
    K.use_cache("abs")
    st = K.Stage("abs"); ids_core(st)
    hv = K.Stage("abs_detail"); ids_heavy(hv)
    ex = {}
    for r in json.loads(EXISTING.read_text(encoding="utf-8")):
        ex[(r["indicator_id"], r["geography_id"], r["year"], r["race_group"])] = r["value"]
    vints = list(range(2017, 2025))
    cmp_rows, dropped, flags = build(st, vints, ex)
    print("flags seen", dict(flags), "places dropped (not in bridge)", len(dropped))
    build_heavy(hv, vints)
    return st, hv, cmp_rows, dropped


if __name__ == "__main__":
    st, hv, cmp_rows, dropped = run()
    st.write("geo_indicators_econdev_abs_state_county_place_2017_2024.json", "scripts/data-pull/econ_dev/abs.py", SRC_CS + "; " + SRC_ND, "ABSCS, ABSNESD (all NAICS)",
             "Adds 2017 vintage state/county/place and economic place for 2022 and 2024; existing file keeps state 2018-2024 and county 2022-2024")
    hv.write("geo_indicators_econdev_abs_state_detail_2017_2024.json", "scripts/data-pull/econ_dev/abs.py", SRC_CS + "; " + SRC_ND, "ABSCS, ABSNESD (NAICS 2-digit sector x owner race)",
             "State-only sector detail by owner race; separate file because of state shard budget")
    mism = [c for c in cmp_rows if c["staged"] != c["existing"]]
    json.dump({"compared": len(cmp_rows), "mismatches": len(mism), "mismatch_rows": mism[:300], "places_not_in_bridge": [list(k) for k in dropped]},
              open(K.CACHE_ROOT / "abs" / "compare_existing.json", "w"), indent=1)
    print("compare with existing ABS file:", len(cmp_rows), "mismatches", len(mism))
    import pathlib
    ovd = pathlib.Path(__file__).parent / "overlays"; ovd.mkdir(exist_ok=True)
    tmp = ovd / "abs_precision_overlay_existing_rows.json.tmp"
    tmp.write_text(json.dumps({"description": "Precision fields (moe 90%, rse_percent, numerator, denominator) for ABS rows already in geo_indicators_economics_abs_state_county_2018_2024.json. "
                               "Merge on (indicator_id, geography_id, year, race_group); value is given only to verify the match. Not a row file: never ingest as rows.",
                               "source": SRC_CS, "n": len(OVERLAY), "rows": OVERLAY}, separators=(",", ":")), encoding="utf-8")
    tmp.replace(ovd / "abs_precision_overlay_existing_rows.json")
    print("overlay rows for existing ABS keys:", len(OVERLAY))
    led = K.NOTES / "coverage-ledger-econ-dev-abs.csv"
    st.ledger(led); hv.ledger(led)
