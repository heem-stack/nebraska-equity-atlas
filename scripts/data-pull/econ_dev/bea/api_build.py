"""Stage the BEA series that the bulk-zip staging did not have and that the BEA API serves (topic-econ-dev, API-only scope).

New files (not the registered econdev_bea files; nothing registered is touched):
  public/data/geo_indicators_econdev_bea_api_state_portion_rpp_2010_2025.json   Nebraska metropolitan / nonmetropolitan portion regional price parities (PARPP, PAIRPD)
  public/data/geo_indicators_econdev_bea_api_us_pce_price_2010_2025.json        national PCE price indexes (NIPA Table 2.3.4), annual, 2017 = 100
  scripts/data-pull/manifests/econ_dev_bea_api.json, econ_dev_bea_api_indicator_metadata.json
Reconciliation (printed and written to .cache/econ_dev/bea/api_build_reconcile.json):
  * PCE price index vs NIPA nominal / real PCE (Tables 2.3.5 and 2.3.6): 100 x current dollars / chained dollars must equal the published index.
  * Portion RPPs vs the staged state RPP (SARPP all items) and the staged Nebraska MSAs (MARPP).
Plain python from this folder. Needs the cache that api_pull.py / the calls below fill (BEA_API_KEY read in-process by api_lib; never printed).
"""
import collections, datetime as dt, json, re
from decimal import Decimal
from pathlib import Path
import api_lib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
PUB = ROOT / "public" / "data"
MAN = ROOT / "scripts" / "data-pull" / "manifests"
YEARS = ",".join(str(y) for y in range(2010, 2026))
SRC_REG = "U.S. Bureau of Economic Analysis (BEA), Regional Economic Accounts"
SRC_NIPA = "U.S. Bureau of Economic Analysis (BEA), National Income and Product Accounts (NIPA), Table 2.3.4 (price indexes for personal consumption expenditures by major type of product)"
NOW = dt.datetime.utcnow().replace(microsecond=0)
PRECISION = {
    "precision_coverage": None,
    "precision_basis": "source_publishes_none",
    "precision_note": "The source publishes no margin of error, standard error or counts for this series, so its precision cannot be assessed; show 'Reliability not reported'.",
}
RELI = "No MOE or sample size published; BEA estimates from administrative records. Reliability classification: 'unknown' by the project standard (no MOE) although the source is not a sample survey."
RACE_NOTE = "BEA publishes no race detail for these series; every row has race_group 'all'. Values describe all residents or all consumer purchases, not any race."


def nval(s):
    return Decimal(str(s).replace(",", "").strip())


def prod_date(res):
    t = res.get("UTCProductionTime") or ""
    try:
        d = dt.datetime.fromisoformat(t[:19])
        return d.strftime("%B %-d, %Y") if hasattr(d, "strftime") and False else f"{d.strftime('%B')} {d.day}, {d.year}"
    except Exception:
        return "BEA API"


# ---------------------------------------------------------------- portion RPPs
PORTIONS = {"31998": ("metro_portion", "Nebraska metropolitan portion"), "31999": ("nonmetro_portion", "Nebraska nonmetropolitan portion")}
RPP_LINES = {1: ("all_items", "all items"), 2: ("goods", "goods"), 3: ("services_housing", "services: housing (rents)"),
             4: ("services_utilities", "services: utilities"), 5: ("services_other", "services: other")}


def build_portion():
    rows, meta = [], {}
    vint = None
    got = {}
    for geo, (slug, gname) in PORTIONS.items():
        for ln, (ls, ll) in RPP_LINES.items():
            res = api_lib.call({"method": "GetData", "DataSetName": "Regional", "TableName": "PARPP", "LineCode": str(ln), "GeoFips": geo, "Year": YEARS})["BEAAPI"]["Results"]
            vint = vint or prod_date(res)
            iid = f"econdev_bea_parpp_{slug}_{ls}"
            lab = f"{gname} regional price parity: {ll} (BEA, U.S. = 100)"
            for x in res["Data"]:
                yr = int(x["TimePeriod"])
                if re.match(r"^\(.*\)$", x["DataValue"].strip()):
                    v, sup, fl = None, True, x["DataValue"].strip()
                else:
                    v, sup, fl = float(nval(x["DataValue"])), False, None
                r = {"indicator_id": iid, "indicator": lab, "domain": "economics", "geography_id": "31", "geography_name": "Nebraska",
                     "geo_type": "state", "geography_level": "state", "race_group": "all", "raceth_label": "All", "value": v, "year": yr,
                     "unit": "index", "source": SRC_REG, "table": f"PARPP:{ln}", "suppressed": sup, "vintage": vint, "period": "annual"}
                if sup: r["source_flag"] = fl
                rows.append(r)
                got[(slug, ls, yr)] = v
            meta[iid] = dict(label=lab, unit="index", decimals=1, ln=ln, tb="PARPP", desc=res["Data"][0].get("Description", ""), gname=gname, slug=slug)
        res = api_lib.call({"method": "GetData", "DataSetName": "Regional", "TableName": "PAIRPD", "LineCode": "1", "GeoFips": geo, "Year": YEARS})["BEAAPI"]["Results"]
        iid = f"econdev_bea_pairpd_{slug}_implicit_regional_price_deflator"
        lab = f"{gname} implicit regional price deflator (BEA, U.S. = 100)"
        for x in res["Data"]:
            yr = int(x["TimePeriod"])
            v = None if re.match(r"^\(.*\)$", x["DataValue"].strip()) else float(nval(x["DataValue"]))
            r = {"indicator_id": iid, "indicator": lab, "domain": "economics", "geography_id": "31", "geography_name": "Nebraska", "geo_type": "state",
                 "geography_level": "state", "race_group": "all", "raceth_label": "All", "value": v, "year": yr, "unit": "index", "source": SRC_REG,
                 "table": "PAIRPD:1", "suppressed": v is None, "vintage": vint, "period": "annual"}
            if v is None: r["source_flag"] = x["DataValue"].strip()
            rows.append(r)
        meta[iid] = dict(label=lab, unit="index", decimals=1, ln=1, tb="PAIRPD", desc=res["Data"][0].get("Description", ""), gname=gname, slug=slug)
    # reconcile against staged SARPP (Nebraska all items) and staged MARPP Nebraska MSAs
    rec = {}
    try:
        st = json.load(open(PUB / "geo_indicators_econdev_bea_state_core_2010_2025.json", encoding="utf-8"))
        sarpp = {r["year"]: r["value"] for r in st if r["indicator_id"] == "econdev_bea_sarpp_all_items" and r["geography_id"] == "31"}
        cb = json.load(open(PUB / "geo_indicators_econdev_bea_cbsa_2010_2025.json", encoding="utf-8"))
        msa = collections.defaultdict(dict)
        for r in cb:
            if r["indicator_id"] == "econdev_bea_marpp_all_items" and r["value"] is not None:
                msa[r["year"]][r["geography_id"]] = r["value"]
    except Exception as e:  # noqa
        sarpp, msa = {}, {}
        rec["staged_compare_error"] = str(e)[:100]
    between, tot, outside = 0, 0, []
    msa_in_metro_range = 0; msa_tot = 0
    for yr in range(2010, 2026):
        a, b, s = got.get(("metro_portion", "all_items", yr)), got.get(("nonmetro_portion", "all_items", yr)), sarpp.get(yr)
        if None in (a, b, s): continue
        tot += 1
        if min(a, b) - 0.05 <= s <= max(a, b) + 0.05: between += 1
        else: outside.append((yr, a, b, s))
        for g, v in msa.get(yr, {}).items():
            msa_tot += 1
            if v >= b - 0.05: msa_in_metro_range += 1   # a metro area should not price below the nonmetro portion of its own state, with this tolerance
    rec["portion_all_items_state_value_between_portions"] = {"years_checked": tot, "within": between, "outside": outside}
    rec["nebraska_msa_all_items_at_or_above_nonmetro_portion"] = {"msa_year_cells": msa_tot, "at_or_above": msa_in_metro_range}
    rec["metro_minus_nonmetro_all_items_by_year"] = {y: round(got[("metro_portion", "all_items", y)] - got[("nonmetro_portion", "all_items", y)], 1)
                                                     for y in range(2010, 2026) if got.get(("metro_portion", "all_items", y)) is not None and got.get(("nonmetro_portion", "all_items", y)) is not None}
    return rows, meta, rec, vint


# ---------------------------------------------------------------- NIPA PCE price indexes
NIPA_LINES = {1: ("total", "all personal consumption expenditures (PCE)"), 2: ("goods", "goods"), 3: ("durable_goods", "durable goods"),
              8: ("nondurable_goods", "nondurable goods"), 9: ("food_beverages_offpremises", "food and beverages purchased for off-premises consumption"),
              11: ("gasoline_energy_goods", "gasoline and other energy goods"), 13: ("services", "services"), 15: ("housing_utilities", "housing and utilities"),
              16: ("health_care", "health care"), 17: ("transportation_services", "transportation services"),
              25: ("excl_food_energy", "PCE excluding food and energy (core PCE)"), 29: ("housing", "housing")}


def nipa(tb):
    res = api_lib.call({"method": "GetData", "DataSetName": "NIPA", "TableName": tb, "Frequency": "A", "Year": YEARS})["BEAAPI"]["Results"]
    return res


def build_pce():
    r4, r5, r6 = nipa("T20304"), nipa("T20305"), nipa("T20306")
    vint = prod_date(r4)
    sc = {x["LineNumber"]: x["SeriesCode"] for x in r4["Data"]}
    cur = {(x["SeriesCode"], x["TimePeriod"]): nval(x["DataValue"]) * (Decimal(10) ** int(x["UNIT_MULT"])) for x in r5["Data"] if "," in x["DataValue"] or True}
    chn = {(x["SeriesCode"], x["TimePeriod"]): nval(x["DataValue"]) * (Decimal(10) ** int(x["UNIT_MULT"])) for x in r6["Data"]}
    idx = {(x["SeriesCode"], x["TimePeriod"]): nval(x["DataValue"]) for x in r4["Data"]}
    rows, meta = [], {}
    maxdiff = Decimal(0); checked = 0; worst = None; skipped = 0
    for ln, (slug, lab0) in NIPA_LINES.items():
        code = sc[str(ln)]
        iid = f"econdev_bea_nipa_pce_price_index_{slug}"
        lab = f"U.S. price index for personal consumption expenditures: {lab0} (BEA, 2017 = 100)"
        for yr in range(2010, 2026):
            v = idx.get((code, str(yr)))
            if v is None:
                continue
            rows.append({"indicator_id": iid, "indicator": lab, "domain": "economics", "geography_id": "1000000000000000", "geography_name": "United States",
                         "geo_type": "us", "geography_level": "us", "race_group": "all", "raceth_label": "All", "value": float(v), "year": yr, "unit": "index",
                         "source": SRC_NIPA, "table": f"NIPA T20304:{ln}", "suppressed": False, "vintage": vint, "period": "annual"})
            ccode, xcode = code[:-1] + "C", code[:-1] + "X"
            n_, c_ = cur.get((ccode, str(yr))), chn.get((xcode, str(yr)))
            if n_ is not None and c_ is not None and c_ != 0:
                d = abs(Decimal(100) * n_ / c_ - v); checked += 1
                if d > maxdiff: maxdiff = d; worst = (slug, yr, str(round(Decimal(100) * n_ / c_, 3)), str(v))
            else:
                skipped += 1
        meta[iid] = dict(label=lab, unit="index", decimals=1, ln=ln, tb="NIPA T20304", desc=lab0, gname="United States", slug=slug)
    rec = {"price_index_vs_100x_current_over_chained": {"cells_checked": checked, "cells_without_both_series": skipped, "max_abs_diff_index_points": str(maxdiff.quantize(Decimal("0.0001"))), "worst_cell": worst}}
    return rows, meta, rec, vint


# ---------------------------------------------------------------- outputs
def mdef(m, kind, vint):
    if kind == "portion":
        return (f"{m['desc']}. BEA Regional table {m['tb']}, line {m['ln']}, geography '{m['gname']}' (the metropolitan or nonmetropolitan PORTION of Nebraska, BEA codes 31998 and 31999). "
                f"Unit as published: Index; index (U.S. = 100), as published. Calendar-year estimates. The value is stored on the Nebraska state geography under its own indicator id, "
                f"so it is never mixed with the statewide regional price parity (econdev_bea_sarpp_*). A portion's index describes price levels where its residents live, not any race. No race detail: BEA publishes none, so race_group is 'all'. "
                f"No margin of error is published. BEA data pulled through the BEA API; production time {vint}.")
    return (f"{m['desc']}. NIPA Table 2.3.4, line {m['ln']}: Fisher price index, annual, 2017 = 100.0 (BEA unit 'Level'). A NATIONAL series (geography United States): "
            f"BEA publishes no state or county PCE price index, so do not read it as a Nebraska price level (for Nebraska use the regional price parities, econdev_bea_sarpp_*). "
            f"Use it to compare price change over time; it is not inflation-adjusted by us. No race detail: BEA publishes none, so race_group is 'all'. No margin of error is published. BEA data pulled through the BEA API; production time {vint}.")


def write(path, rows):
    # CRLF would only matter for tracked CRLF files; new staged data files follow the existing LF/compact style of the econdev files
    path.write_text(json.dumps(rows, separators=(",", ":")), encoding="utf-8")


def main():
    pr, pm, prec, pv = build_portion()
    nr, nm, nrec, nv = build_pce()
    f1 = "geo_indicators_econdev_bea_api_state_portion_rpp_2010_2025.json"
    f2 = "geo_indicators_econdev_bea_api_us_pce_price_2010_2025.json"
    write(PUB / f1, pr); write(PUB / f2, nr)
    md = {}
    for kind, src, m, rows in (("portion", SRC_REG, pm, pr), ("nipa", SRC_NIPA, nm, nr)):
        for iid, x in m.items():
            vr = [r for r in rows if r["indicator_id"] == iid and r["value"] is not None]
            vint = pv if kind == "portion" else nv
            md[iid] = {"label": x["label"], "indicator": x["label"], "unit": x["unit"], "decimals": x["decimals"], "direction": "neutral",
                       "definition": mdef(x, kind, vint), "source": src, "domain": "economics", "race_basis": "none", "race_basis_note": RACE_NOTE,
                       "comparableAcrossRaces": False, "dollars": "n/a", "subtopic": "price_parities" if kind == "portion" else "price_indexes",
                       "bea_table": x["tb"], "bea_line_code": x["ln"], "bea_unit": "Index" if kind == "portion" else "Level (index, 2017 = 100)",
                       "unit_conversion": "index, as published", "naics": None, "tier": "detail", "geos": "s" if kind == "portion" else "us",
                       "release": vint, "bea_release_note": "pulled through the BEA API", "reliability_note": RELI,
                       "precision_coverage": {"value_rows": len(vr), "with_moe": 0, "with_counts": 0, "moe_level": None},
                       "precision_basis": "source_publishes_none", "precision_note": PRECISION["precision_note"],
                       "access": "BEA API (requires a free UserID key; the key is not stored in this repository)"}
    (MAN / "econ_dev_bea_api_indicator_metadata.json").write_text(json.dumps(md, indent=2), encoding="utf-8")
    now = NOW.isoformat() + "Z"
    entries = []
    for fn, rows, tables, inds, geo, nt in (
            (f1, pr, "PARPP, PAIRPD", sorted(pm), ["state"], "Nebraska metropolitan and nonmetropolitan portion regional price parities and deflators; stored on the state geography under separate indicator ids"),
            (f2, nr, "NIPA T20304 (checked against T20305, T20306)", sorted(nm), ["us"], "national PCE price indexes (2017 = 100); not a Nebraska series")):
        entries.append({"output_file": fn, "source": "U.S. Bureau of Economic Analysis (BEA); BEA API https://apps.bea.gov/api/data", "tables": tables,
                        "vintages": sorted({r["year"] for r in rows}), "geo_levels": geo, "indicators": inds, "rows": len(rows),
                        "suppressed_rows": sum(1 for r in rows if r["suppressed"]), "script": "scripts/data-pull/econ_dev/bea/api_build.py", "pulled_at": now, "note": nt})
    (MAN / "econ_dev_bea_api.json").write_text(json.dumps({"domain": "econ_dev_bea_api", "owner": "topic-econ-dev", "entries": entries, "updated_at": now}, indent=2), encoding="utf-8")
    rec = {"portion": prec, "pce": nrec, "rows": {f1: len(pr), f2: len(nr)}, "ids": {f1: len(pm), f2: len(nm)}}
    (ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea" / "api_build_reconcile.json").write_text(json.dumps(rec, indent=1, default=str), encoding="utf-8")
    print(json.dumps(rec, indent=1, default=str))


if __name__ == "__main__":
    main()
