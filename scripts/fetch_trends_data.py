"""
Fetch ACS 5-year estimates for Nebraska state-level indicators by race (2015-2024, the full
range currently published -- 2025 ACS5 is not yet released as of this script's last run).
Outputs public/data/canonical_trends_allrace.json for the /analyze/trends page.

Rerunnable: bump YEARS below once a new ACS5 vintage is published each December (verify first
that the same table/variable IDs this script uses are still valid for the new year -- ACS does
occasionally retire or renumber variables between releases).

Usage: python scripts/fetch_trends_data.py
"""
import json
import os
import sys
import urllib.request
from collections import Counter

BASE_URL = "https://api.census.gov/data/{year}/acs/acs5"
STATE_FIPS = "31"  # Nebraska
YEARS = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]

# Load Census API key from .env.local or environment
CENSUS_API_KEY = ""
try:
    with open(".env.local", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line.startswith("CENSUS_API_KEY="):
                CENSUS_API_KEY = line.split("=", 1)[1]
                break
except FileNotFoundError:
    pass
if not CENSUS_API_KEY:
    CENSUS_API_KEY = os.environ.get("CENSUS_API_KEY", "")

if CENSUS_API_KEY:
    print(f"Using Census API key: {CENSUS_API_KEY[:8]}...")
else:
    print("WARNING: No Census API key — requests may fail", file=sys.stderr)


def fetch(year, variables):
    """Fetch ACS variables for Nebraska state. Returns dict of {varname: value} or None."""
    var_str = ",".join(variables)
    key_part = f"&key={CENSUS_API_KEY}" if CENSUS_API_KEY else ""
    full_url = f"{BASE_URL.format(year=year)}?get={var_str}&for=state:{STATE_FIPS}{key_part}"
    try:
        with urllib.request.urlopen(full_url, timeout=30) as resp:
            body = resp.read().decode("utf-8")
        if body.strip().startswith("<"):
            print(f"  Warning: year={year} got HTML (not JSON)", file=sys.stderr)
            return None
        data = json.loads(body)
        if len(data) < 2:
            return None
        return dict(zip(data[0], data[1]))
    except Exception as e:
        print(f"  Warning: year={year} vars={variables[:2]}... failed: {e}", file=sys.stderr)
        return None


CENSUS_NULL = -666666666


def safe_float(val):
    try:
        v = float(val)
        if v <= CENSUS_NULL + 100000:
            return None
        return v
    except (TypeError, ValueError):
        return None


def safe_div(num, denom, multiply=1):
    n = num if isinstance(num, (int, float)) else safe_float(num)
    d = denom if isinstance(denom, (int, float)) else safe_float(denom)
    if n is None or d is None or d <= 0:
        return None
    if n < 0:
        return None
    return (n / d) * multiply


# Race suffix → (race_code, race_label)
RACE_SUFFIXES = {
    'B': ('black',    'Black'),
    'H': ('white',    'White (Non-Hispanic)'),
    'I': ('hispanic', 'Hispanic'),
    'D': ('asian',    'Asian'),
    'C': ('aian',     'AIAN'),
}

rows = []


def add_row(indicator_id, domain, label, unit, race_code, race_label, value, year):
    if value is None:
        return
    rows.append({
        "indicator_id": indicator_id,
        "domain": domain,
        "geography_id": "NE",
        "geography_level": "state",
        "race_group": race_code,
        "race_code": race_code,
        "race_label": race_label,
        "value": round(value, 2),
        "vintage_year": year,
        "year": year,
        "label": label,
        "unit": unit,
    })


# ── 1. POVERTY RATE ──────────────────────────────────────────────────────────
print("Fetching poverty rate (B17001)...")
for year in YEARS:
    for suffix, (rc, rl) in RACE_SUFFIXES.items():
        r = fetch(year, [f"B17001{suffix}_001E", f"B17001{suffix}_002E"])
        if r:
            add_row("trends.poverty_rate", "economics", "Poverty Rate", "percent",
                    rc, rl,
                    safe_div(r.get(f"B17001{suffix}_002E"), r.get(f"B17001{suffix}_001E"), 100),
                    year)
    r = fetch(year, ["B17001_001E", "B17001_002E"])
    if r:
        add_row("trends.poverty_rate", "economics", "Poverty Rate", "percent",
                "ne_state_avg", "NE State Avg",
                safe_div(r.get("B17001_002E"), r.get("B17001_001E"), 100),
                year)

# ── 2. MEDIAN HOUSEHOLD INCOME ───────────────────────────────────────────────
print("Fetching median household income (B19013)...")
for year in YEARS:
    for suffix, (rc, rl) in RACE_SUFFIXES.items():
        field = f"B19013{suffix}_001E"
        r = fetch(year, [field])
        if r:
            val = safe_float(r.get(field))
            add_row("trends.median_hh_income", "economics", "Median Household Income", "dollars",
                    rc, rl, val, year)
    r = fetch(year, ["B19013_001E"])
    if r:
        add_row("trends.median_hh_income", "economics", "Median Household Income", "dollars",
                "ne_state_avg", "NE State Avg",
                safe_float(r.get("B19013_001E")), year)

# ── 3. HOMEOWNERSHIP RATE ────────────────────────────────────────────────────
print("Fetching homeownership rate (B25003)...")
for year in YEARS:
    for suffix, (rc, rl) in RACE_SUFFIXES.items():
        r = fetch(year, [f"B25003{suffix}_001E", f"B25003{suffix}_002E"])
        if r:
            add_row("trends.homeownership_rate", "economics", "Homeownership Rate", "percent",
                    rc, rl,
                    safe_div(r.get(f"B25003{suffix}_002E"), r.get(f"B25003{suffix}_001E"), 100),
                    year)
    r = fetch(year, ["B25003_001E", "B25003_002E"])
    if r:
        add_row("trends.homeownership_rate", "economics", "Homeownership Rate", "percent",
                "ne_state_avg", "NE State Avg",
                safe_div(r.get("B25003_002E"), r.get("B25003_001E"), 100),
                year)

# ── 4. BACHELOR'S DEGREE RATE (25+) ──────────────────────────────────────────
print("Fetching bachelor's degree rate (C15002 collapsed tables)...")
# C15002X collapsed tables (race-specific):
#   001E = total 25+
#   006E = male bachelor's or higher
#   011E = female bachelor's or higher
# For state overall (C15002):
#   001E = total, 006E = male bachelor's+, 011E = female bachelor's+
#   (same structure as race-specific)
for year in YEARS:
    for suffix, (rc, rl) in RACE_SUFFIXES.items():
        r = fetch(year, [f"C15002{suffix}_001E", f"C15002{suffix}_006E", f"C15002{suffix}_011E"])
        if r:
            total = safe_float(r.get(f"C15002{suffix}_001E"))
            male_ba = safe_float(r.get(f"C15002{suffix}_006E")) or 0
            female_ba = safe_float(r.get(f"C15002{suffix}_011E")) or 0
            add_row("trends.bachelors_rate", "education",
                    "Bachelor's Degree Rate (25+)", "percent",
                    rc, rl, safe_div(male_ba + female_ba, total, 100), year)
    # State overall: bare C15002 (no race suffix) does not exist as a Census table group for
    # ANY year (confirmed 2015-2024 before this fix) -- this fetch silently failed every single
    # run, which is why ne_state_avg has always been missing from trends.bachelors_rate's 25
    # rows (5 races x 5 years, vs poverty/income/homeownership's 30 = 6 groups x 5 years).
    # B15003 (Educational Attainment for the Population 25 Years and Over, no race iteration)
    # is the real base table; bachelor's-or-higher = Bachelor's + Master's + Professional +
    # Doctorate (_022E..._025E) over the total (_001E).
    r = fetch(year, ["B15003_001E", "B15003_022E", "B15003_023E", "B15003_024E", "B15003_025E"])
    if r:
        total = safe_float(r.get("B15003_001E"))
        ba_plus = sum(safe_float(r.get(f"B15003_{v}E")) or 0 for v in ["022", "023", "024", "025"])
        add_row("trends.bachelors_rate", "education",
                "Bachelor's Degree Rate (25+)", "percent",
                "ne_state_avg", "NE State Avg", safe_div(ba_plus, total, 100), year)

# ── 5. UNINSURED RATE ────────────────────────────────────────────────────────
print("Fetching uninsured rate (C27001 collapsed tables)...")
# C27001X collapsed tables (race-specific):
#   001E = total
#   004E = under 19, without health insurance
#   007E = 19-64, without health insurance
#   010E = 65+, without health insurance
for year in YEARS:
    for suffix, (rc, rl) in RACE_SUFFIXES.items():
        fields = [f"C27001{suffix}_{f}" for f in ["001E", "004E", "007E", "010E"]]
        r = fetch(year, fields)
        if r:
            total = safe_float(r.get(fields[0]))
            unins = sum(safe_float(r.get(f)) or 0 for f in fields[1:])
            add_row("trends.uninsured_rate", "health", "Uninsured Rate", "percent",
                    rc, rl, safe_div(unins, total, 100), year)
    # State overall: bare C27001 (no race suffix) does not exist as a Census table group for
    # ANY year (confirmed 2015-2024) -- same silent-failure bug as bachelors_rate above, same
    # root cause (the race-ITERATED collapsed table has no un-iterated counterpart under that
    # table number). B27001 (Health Insurance Coverage Status by Sex by Age, no race iteration)
    # is the real base table: 18 "No health insurance coverage" cells (9 age brackets x 2 sexes)
    # over the total (_001E).
    NO_INSURANCE_VARS = [5, 8, 11, 14, 17, 20, 23, 26, 29, 33, 36, 39, 42, 45, 48, 51, 54, 57]
    fields = ["B27001_001E"] + [f"B27001_{v:03d}E" for v in NO_INSURANCE_VARS]
    r = fetch(year, fields)
    if r:
        total = safe_float(r.get("B27001_001E"))
        unins = sum(safe_float(r.get(f"B27001_{v:03d}E")) or 0 for v in NO_INSURANCE_VARS)
        add_row("trends.uninsured_rate", "health", "Uninsured Rate", "percent",
                "ne_state_avg", "NE State Avg", safe_div(unins, total, 100), year)

# ── OUTPUT ────────────────────────────────────────────────────────────────────
output_path = "public/data/canonical_trends_allrace.json"
with open(output_path, "w", encoding="utf-8") as f:
    json.dump(rows, f, indent=2)

print(f"\nDone! Wrote {len(rows)} rows to {output_path}")

counts = Counter((r["indicator_id"], r["vintage_year"]) for r in rows)
print("\nRow counts per indicator/year:")
for key in sorted(counts):
    print(f"  {key[0]} {key[1]}: {counts[key]} race groups")

unique_years = sorted({r["vintage_year"] for r in rows})
print(f"\nAll years with data: {unique_years}")
print("SUCCESS: trends page will show real multi-year charts" if len(unique_years) >= 2 else "WARNING: still only one year!")
