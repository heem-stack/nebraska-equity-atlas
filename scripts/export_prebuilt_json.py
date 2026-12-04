"""
Export pre-aggregated JSON files from iter.duckdb for fast R2 loading.

Actual table schemas found in iter.duckdb (differ from original plan):
- canonical_extended: wide-format (indicator_id, domain, black, white, vintage, ...)
  No geography_id, race_group, or year columns. State-level Nebraska data only.
- canonical_extended_allrace: long-format (indicator_id, domain, race_code, race_label, value, vintage, ...)
  No geography_id or year columns. State-level Nebraska data only.
- geo_crosswalk: does NOT exist. geo_summary built from ACS 2023 state pop table.

Adaptations made:
- canonical_extended.json: unpivot black/white columns -> race_group rows; geography_id='NE'; year from vintage
- canonical_extended_allrace.json: canonical_extended_allrace with race_label->race_group; geography_id='NE'; year from vintage
- geo_summary.json: built from acs_api.acs5_2023_ne_pop_race_state ACS table (or minimal fallback)
"""

import sys
import json
import re
import math
import pathlib
import duckdb

DB = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\meeha\Desktop\State of Black Nebraska\pipeline\output\iter.duckdb"
OUT = pathlib.Path("public/data")
OUT.mkdir(parents=True, exist_ok=True)

con = duckdb.connect(DB, read_only=True)


def extract_year(vintage: str) -> int:
    """Extract first 4-digit year from a vintage string like '2020-2024', '2024 (CPS)', '2022'."""
    if not vintage:
        return 0
    m = re.search(r'\d{4}', str(vintage))
    return int(m.group(0)) if m else 0


def clean_value(v):
    """Convert NaN/inf to None for JSON serialization."""
    if v is None:
        return None
    try:
        f = float(v)
        if math.isnan(f) or math.isinf(f):
            return None
        return f
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------
# 1. canonical_extended.json
#    Source: canonical_extended (wide) — unpivot black/white to race_group rows
#    IndicatorRow fields: indicator_id, domain, geography_id, race_group, value, year
# ---------------------------------------------------------------------------
print("Exporting canonical_extended.json ...")
df_wide = con.execute(
    "SELECT indicator_id, domain, black, white, vintage FROM canonical_extended"
).fetchdf()

rows_ce = []
for _, row in df_wide.iterrows():
    year = extract_year(row["vintage"])
    for race_group, col in [("Black", "black"), ("White", "white")]:
        rows_ce.append({
            "indicator_id": str(row["indicator_id"]),
            "domain": str(row["domain"]) if row["domain"] is not None else "",
            "geography_id": "NE",
            "race_group": race_group,
            "value": clean_value(row[col]),
            "year": year,
        })

with open(OUT / "canonical_extended.json", "w", encoding="utf-8") as f:
    json.dump(rows_ce, f)
print(f"  Written {len(rows_ce)} rows -> {OUT / 'canonical_extended.json'}")


# ---------------------------------------------------------------------------
# 2. canonical_extended_allrace.json
#    Source: canonical_extended_allrace — all race groups (including ALL)
#    IndicatorRow fields: indicator_id, domain, geography_id, race_group, value, year
# ---------------------------------------------------------------------------
print("Exporting canonical_extended_allrace.json ...")
df_allrace = con.execute(
    "SELECT indicator_id, domain, race_label, value, vintage FROM canonical_extended_allrace"
).fetchdf()

rows_ar = []
for _, row in df_allrace.iterrows():
    year = extract_year(row["vintage"])
    rows_ar.append({
        "indicator_id": str(row["indicator_id"]),
        "domain": str(row["domain"]) if row["domain"] is not None else "",
        "geography_id": "NE",
        "race_group": str(row["race_label"]) if row["race_label"] is not None else "",
        "value": clean_value(row["value"]),
        "year": year,
    })

with open(OUT / "canonical_extended_allrace.json", "w", encoding="utf-8") as f:
    json.dump(rows_ar, f)
print(f"  Written {len(rows_ar)} rows -> {OUT / 'canonical_extended_allrace.json'}")


# ---------------------------------------------------------------------------
# 3. geo_summary.json
#    Source: ACS 2023 state pop table (B02001_001E = total pop)
#    Fields: geography_id, geography_type, name, population
# ---------------------------------------------------------------------------
print("Exporting geo_summary.json ...")
GEO_TABLE = "acs_api.acs5_2023_ne_pop_race_state__6298b748fb"
try:
    df_pop = con.execute(
        f'SELECT NAME, B02001_001E FROM "{GEO_TABLE}" LIMIT 1'
    ).fetchdf()
    if len(df_pop) > 0:
        geo_summary = [{
            "geography_id": "NE",
            "geography_type": "state",
            "name": str(df_pop.iloc[0]["NAME"]),
            "population": int(df_pop.iloc[0]["B02001_001E"]),
        }]
    else:
        raise ValueError("Empty ACS table")
except Exception as e:
    print(f"  Warning: could not read ACS pop table ({e}); using static fallback.")
    geo_summary = [{
        "geography_id": "NE",
        "geography_type": "state",
        "name": "Nebraska",
        "population": 1965926,
    }]

with open(OUT / "geo_summary.json", "w", encoding="utf-8") as f:
    json.dump(geo_summary, f)
print(f"  Written {len(geo_summary)} rows -> {OUT / 'geo_summary.json'}")

print("Done.")
