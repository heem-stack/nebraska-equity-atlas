"""Shared row construction for the staged econdev_credit files (row shape per CONTRACT.md item 8)."""
import datetime, json, os
from pathlib import Path

DOMAIN = "economics"
LEVEL_NAME = {"state": "Nebraska"}

def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def mk(ind, label, level, gid, gname, race, rlabel, year, value, unit, source, table, vintage, *, num=None, den=None, suppressed=False,
       reason=None, source_flag=None, quality=None, period=None, place_fips=None, decimals=None):
    if suppressed:
        value = None
    if value is not None:
        value = round(value, 2) if unit == "percent_0_100" else (round(value, 2) if unit == "usd" else int(round(value)))
    r = {"indicator_id": ind, "indicator": label, "domain": DOMAIN, "geography_id": gid, "geography_name": gname, "geo_type": level, "geography_level": level,
         "race_group": race, "raceth_label": rlabel, "value": value, "year": year, "unit": unit, "source": source, "table": table, "vintage": vintage,
         "moe": None, "numerator": num, "denominator": den, "suppressed": bool(suppressed), "suppression_reason": reason if suppressed else None,
         "quality_flag": quality, "period": period}
    for k in ("moe", "numerator", "denominator", "suppression_reason", "quality_flag", "period"):   # compact: drop empty optional fields (value stays, null when suppressed)
        if r[k] is None: del r[k]
    if source_flag: r["source_flag"] = source_flag
    if place_fips: r["place_fips"] = place_fips
    return r

def write_rows(path, rows):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(rows, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)
    return path.stat().st_size
