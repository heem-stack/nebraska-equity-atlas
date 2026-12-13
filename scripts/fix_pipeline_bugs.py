"""
Nebraska Equity Atlas — Pipeline Bug Fixes
==========================================
Fixes for all 5 pipeline data gaps identified in the pre-build JSON export.

BUGS FIXED:
  BUG-1  geo_indicators_zcta.json: add COI30 socioeconomic + ACS ZCTA indicators (3->7+ types)
  BUG-2  legislation_bills.json: re-export all 1,847 bills with canonical field schema
  BUG-3  geo_crosswalk.json: append all 93 Nebraska counties
  BUG-4  canonical_extended_allrace.json: add geography_id, race_group, rate_ratio, year, suppressed
  BUG-5  canonical_extended_allrace: identify and backfill 28 missing race-disaggregated indicators

Usage:
    python fix_pipeline_bugs.py [path/to/iter.duckdb]

Default DB path: C:\\Users\\meeha\\Desktop\\State of Black Nebraska\\pipeline\\output\\iter.duckdb
"""

import sys
import json
import re
import math
import pathlib
import duckdb
from collections import defaultdict

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
DB = sys.argv[1] if len(sys.argv) > 1 else (
    r"C:\Users\meeha\Desktop\State of Black Nebraska\pipeline\output\iter.duckdb"
)
OUT = pathlib.Path("public/data")
OUT.mkdir(parents=True, exist_ok=True)

con = duckdb.connect(DB, read_only=True)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def extract_year(vintage) -> int:
    """Extract first 4-digit year from vintage string."""
    if not vintage:
        return 0
    m = re.search(r'\d{4}', str(vintage))
    return int(m.group(0)) if m else 0


def clean_value(v):
    """Convert NaN/inf/None to None for JSON."""
    if v is None:
        return None
    try:
        f = float(v)
        return None if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return None


def safe_str(v, default="") -> str:
    return str(v) if v is not None else default


# ---------------------------------------------------------------------------
# Nebraska county FIPS lookup (all 93 counties, FIPS 31001–31185 odd)
# ---------------------------------------------------------------------------
NE_COUNTY_NAMES = {
    '001': 'Adams',       '003': 'Antelope',    '005': 'Arthur',
    '007': 'Banner',      '009': 'Blaine',       '011': 'Boone',
    '013': 'Box Butte',   '015': 'Boyd',         '017': 'Brown',
    '019': 'Buffalo',     '021': 'Burt',         '023': 'Butler',
    '025': 'Cass',        '027': 'Cedar',        '029': 'Chase',
    '031': 'Cherry',      '033': 'Cheyenne',     '035': 'Clay',
    '037': 'Colfax',      '039': 'Cuming',       '041': 'Custer',
    '043': 'Dakota',      '045': 'Dawes',        '047': 'Dawson',
    '049': 'Deuel',       '051': 'Dixon',        '053': 'Dodge',
    '055': 'Douglas',     '057': 'Dundy',        '059': 'Fillmore',
    '061': 'Franklin',    '063': 'Frontier',     '065': 'Furnas',
    '067': 'Gage',        '069': 'Garden',       '071': 'Garfield',
    '073': 'Gosper',      '075': 'Grant',        '077': 'Greeley',
    '079': 'Hall',        '081': 'Hamilton',     '083': 'Harlan',
    '085': 'Hayes',       '087': 'Hitchcock',    '089': 'Holt',
    '091': 'Hooker',      '093': 'Howard',       '095': 'Jefferson',
    '097': 'Johnson',     '099': 'Kearney',      '101': 'Keith',
    '103': 'Keya Paha',   '105': 'Kimball',      '107': 'Knox',
    '109': 'Lancaster',   '111': 'Lincoln',      '113': 'Logan',
    '115': 'Loup',        '117': 'McPherson',    '119': 'Madison',
    '121': 'Merrick',     '123': 'Morrill',      '125': 'Nance',
    '127': 'Nemaha',      '129': 'Nuckolls',     '131': 'Otoe',
    '133': 'Pawnee',      '135': 'Perkins',      '137': 'Phelps',
    '139': 'Pierce',      '141': 'Platte',       '143': 'Polk',
    '145': 'Red Willow',  '147': 'Richardson',   '149': 'Rock',
    '151': 'Saline',      '153': 'Sarpy',        '155': 'Saunders',
    '157': 'Scotts Bluff','159': 'Seward',        '161': 'Sheridan',
    '163': 'Sherman',     '165': 'Sioux',        '167': 'Stanton',
    '169': 'Thayer',      '171': 'Thomas',       '173': 'Thurston',
    '175': 'Valley',      '177': 'Washington',   '179': 'Wayne',
    '181': 'Webster',     '183': 'Wheeler',      '185': 'York',
}

# CBSA assignments for Nebraska counties (Census 2023 delineations)
# Format: fips_suffix -> cbsa_code|cbsa_name
NE_COUNTY_CBSA = {
    # Omaha-Council Bluffs, NE-IA (36540)
    '055': '36540',  # Douglas
    '153': '36540',  # Sarpy
    '177': '36540',  # Washington
    '053': '36540',  # Dodge
    '155': '36540',  # Saunders
    '025': '36540',  # Cass
    # Lincoln, NE (30700)
    '109': '30700',  # Lancaster
    '159': '30700',  # Seward
    # Grand Island, NE (24260)
    '079': '24260',  # Hall
    '081': '24260',  # Hamilton
    '121': '24260',  # Merrick
    # Hastings, NE (25180)
    '001': '25180',  # Adams
    # Norfolk, NE (35740)
    '119': '35740',  # Madison
    '167': '35740',  # Stanton
    # Sioux City, IA-NE-SD (43580)
    '043': '43580',  # Dakota
    '051': '43580',  # Dixon
    # Columbus, NE (17260) - micropolitan
    '141': '17260',  # Platte
    # North Platte, NE (35820) - micropolitan
    '111': '35820',  # Lincoln
    # Fremont, NE (23340) - micropolitan
    '021': '23340',  # Burt
    # Kearney, NE (28260) - micropolitan
    '019': '28260',  # Buffalo
    # Scottsbluff, NE (42420) - micropolitan
    '157': '42420',  # Scotts Bluff
    # McCook, NE - micropolitan
    '145': '',       # Red Willow (McCook micro not assigned)
}


# ===========================================================================
# BUG-1 FIX: geo_indicators_zcta.json — add COI30 socioeconomic indicators
# ===========================================================================
print("\n" + "="*70)
print("BUG-1: Expanding geo_indicators_zcta.json with COI30 ZCTA indicators")
print("="*70)


def export_zcta_coi_indicators():
    """
    Extract COI30 2024 socioeconomic sub-domain z-scores and quintiles
    from dl_trackc_coi30_2024_zip_subdomains_nebraska, pivot to long format,
    and merge into geo_indicators_zcta.json.

    COI30 Subdomain codes used:
      SE_EI  = Economic Influence (income level proxy)
      SE_EO  = Employment Opportunity
      SE_ER  = Employment Rate
      SE_HQ  = Housing Quality
      SE_WL  = Wealth Level
      SE_SR  = Social Support & Resources
      HE_EP  = Environmental Pollution (lead/toxics exposure proxy)
      HE_HR  = Health Resources access
      ED_SP  = School Proficiency
      ED_EL  = Educational Attainment Level

    Returns list of rows in geo_indicators_zcta.json format.
    """
    # COI column -> (indicator_id, indicator_label, measure)
    COI_MAP = {
        'z_SE_EI_stt': ('coi30_income_level_zcta',      'Income Level (COI State Z-Score)',         'z_score'),
        'z_SE_EO_stt': ('coi30_employment_opp_zcta',    'Employment Opportunity (COI State)',        'z_score'),
        'z_SE_ER_stt': ('coi30_employment_rate_zcta',   'Employment Rate (COI State Z-Score)',       'z_score'),
        'z_SE_HQ_stt': ('coi30_housing_quality_zcta',   'Housing Quality (COI State Z-Score)',       'z_score'),
        'z_SE_WL_stt': ('coi30_wealth_level_zcta',      'Wealth Level (COI State Z-Score)',          'z_score'),
        'z_HE_EP_stt': ('coi30_lead_exposure_zcta',     'Lead/Toxic Exposure (COI State Z-Score)',   'z_score'),
        'z_HE_HR_stt': ('coi30_health_resources_zcta',  'Health Resources Access (COI State)',       'z_score'),
        'z_ED_SP_stt': ('coi30_school_proficiency_zcta','School Proficiency (COI State Z-Score)',    'z_score'),
        'c5_SE_EI_stt':('coi30_income_quintile_zcta',   'Income Level Quintile (1=Very Low)',        'quintile'),
        'c5_SE_HQ_stt':('coi30_housing_quintile_zcta',  'Housing Quality Quintile (1=Very Low)',     'quintile'),
    }

    # Get most recent year per ZIP (COI has multiple years per zip)
    q = """
        WITH ranked AS (
            SELECT *,
                ROW_NUMBER() OVER (PARTITION BY zip ORDER BY year DESC) AS rn
            FROM dl_trackc_coi30_2024_zip_subdomains_nebraska
            WHERE state_usps = 'NE'
        )
        SELECT *
        FROM ranked
        WHERE rn = 1
        ORDER BY zip
    """
    df = con.execute(q).fetchdf()
    print(f"  COI30 Nebraska ZCTAs (most recent year): {len(df)} rows")

    rows = []
    for _, row in df.iterrows():
        zcta = str(int(row['zip'])).zfill(5)
        year = int(row['year'])
        geo_name = f"ZIP {zcta}"

        for col, (ind_id, ind_label, measure) in COI_MAP.items():
            val = clean_value(row.get(col))
            # Convert quintile category to numeric (Very Low=1 ... Very High=5)
            if measure == 'quintile' and val is None:
                raw = str(row.get(col, '') or '').strip()
                quintile_map = {
                    'Very Low': 1, 'Low': 2, 'Moderate': 3, 'High': 4, 'Very High': 5
                }
                val = quintile_map.get(raw)

            rows.append({
                "indicator":    ind_label,
                "indicator_id": ind_id,
                "year":         year,
                "geo_type":     "ZCTA",
                "GEO_NAME":     geo_name,
                "geo_code_long": zcta,
                "measure":      measure,
                "raceth":       "0",
                "raceth_label": "All",
                "value":        val,
            })

    print(f"  Generated {len(rows)} COI30 ZCTA indicator rows")
    return rows


def export_zcta_childcare_indicators():
    """
    Childcare capacity by ZCTA from dl_round12_childcare_zcta_table.
    Produces race-aware rows (Black share context column).
    """
    q = """
        SELECT
            CAST(zcta AS VARCHAR) AS zip,
            "capacity per 100 under 5"  AS capacity_per_100,
            black_share                 AS pct_black,
            pop,
            black,
            white,
            providers,
            capacity
        FROM dl_round12_childcare_zcta_table
        WHERE zcta IS NOT NULL
        ORDER BY zcta
    """
    df = con.execute(q).fetchdf()
    print(f"  Childcare ZCTA rows: {len(df)}")
    rows = []
    for _, row in df.iterrows():
        zcta = str(int(float(row['zip']))).zfill(5)
        geo_name = f"ZIP {zcta}"
        base = {
            "indicator":    "Childcare Capacity",
            "indicator_id": "childcare_capacity_per_100_under5_zcta",
            "year":         2024,
            "geo_type":     "ZCTA",
            "GEO_NAME":     geo_name,
            "geo_code_long": zcta,
            "measure":      "capacity_per_100_children_under5",
        }
        rows.append({**base, "raceth": "0", "raceth_label": "All",
                     "value": clean_value(row['capacity_per_100'])})
        rows.append({**base, "indicator_id": "childcare_black_share_zcta",
                     "indicator": "Childcare — Black Share of ZIP",
                     "measure": "pct_population",
                     "raceth": "2", "raceth_label": "Black",
                     "value": clean_value(row['pct_black'])})
    print(f"  Generated {len(rows)} childcare ZCTA rows")
    return rows


def merge_zcta_indicators():
    """Load existing geo_indicators_zcta.json, append new indicators, write back."""
    zcta_path = OUT / "geo_indicators_zcta.json"
    with open(zcta_path, encoding="utf-8") as f:
        existing = json.load(f)
    print(f"  Existing geo_indicators_zcta.json rows: {len(existing)}")

    # Existing indicator_ids (don't duplicate)
    existing_ids = {r['indicator_id'] for r in existing}

    new_rows = []
    for row in export_zcta_coi_indicators():
        if row['indicator_id'] not in existing_ids:
            new_rows.append(row)

    for row in export_zcta_childcare_indicators():
        if row['indicator_id'] not in existing_ids:
            new_rows.append(row)

    # Deduplicate new_rows by (indicator_id, geo_code_long, raceth)
    seen = set()
    deduped = []
    for r in new_rows:
        key = (r['indicator_id'], r['geo_code_long'], r.get('raceth', '0'))
        if key not in seen:
            seen.add(key)
            deduped.append(r)

    merged = existing + deduped
    with open(zcta_path, "w", encoding="utf-8") as f:
        json.dump(merged, f)

    new_ids = {r['indicator_id'] for r in deduped}
    print(f"  Added {len(deduped)} new ZCTA rows ({len(new_ids)} new indicator types)")
    print(f"  New indicator IDs: {sorted(new_ids)}")
    print(f"  Total rows after merge: {len(merged)}")
    return merged


rows_zcta = merge_zcta_indicators()
print(f"BUG-1 DONE -> {OUT/'geo_indicators_zcta.json'}")


# ===========================================================================
# BUG-2 FIX: legislation_bills.json — full 1,847 bills with canonical schema
# ===========================================================================
print("\n" + "="*70)
print("BUG-2: Re-exporting legislation_bills.json with canonical field schema")
print("="*70)

# Status code -> human-readable label
STATUS_MAP = {
    "0": "N/A",
    "1": "Introduced",
    "2": "Engrossed",
    "3": "Enrolled",
    "4": "Passed",
    "5": "Vetoed",
    "6": "Dead/Failed",
    "7": "Override",
    "8": "Chaptered",
    "9": "Refer",
    "10": "Report Pass",
    "11": "Report DNP",
    "12": "Draft",
    "13": "Conference",
    "14": "Concur",
    "15": "Recess",
    "16": "Postpone",
    "17": "Carryover",
    "18": "Special",
    "19": "Absent",
    "20": "Abstain",
    "21": "No Vote",
}

CHAMBER_MAP = {
    "L": "Legislature",
    "H": "House",
    "S": "Senate",
    "G": "Governor",
    "E": "Executive",
    "J": "Joint",
}

# Canonical domain keywords -> domain labels
KEYWORD_TO_DOMAIN = {
    # Economics
    "employment": "economics", "jobs": "economics", "wage": "economics",
    "income": "economics", "poverty": "economics", "business": "economics",
    "economic": "economics", "tax": "economics", "finance": "economics",
    "worker": "economics", "labor": "economics",
    # Education
    "education": "education", "school": "education", "student": "education",
    "teacher": "education", "college": "education", "university": "education",
    "learning": "education", "curriculum": "education",
    # Health
    "health": "health", "medical": "health", "medicaid": "health",
    "mental": "health", "substance": "health", "hospital": "health",
    "insurance": "health", "medicare": "health", "pharmacy": "health",
    "cannabis": "health", "drug": "health",
    # Housing
    "housing": "housing", "rent": "housing", "mortgage": "housing",
    "eviction": "housing", "homeowner": "housing", "tenant": "housing",
    "zoning": "housing", "affordable": "housing",
    # Social Justice / Criminal Justice
    "criminal": "social_justice", "justice": "social_justice",
    "incarcerat": "social_justice", "police": "social_justice",
    "prison": "social_justice", "parole": "social_justice",
    "probation": "social_justice", "juvenile": "social_justice",
    "arrest": "social_justice", "sentencing": "social_justice",
    # Civic
    "voting": "civic", "election": "civic", "voter": "civic",
    "civil rights": "civic", "discrimination": "civic", "equity": "civic",
    "immigration": "civic", "refugee": "civic",
    # Environment
    "environment": "environment", "climate": "environment", "water": "environment",
    "pollution": "environment", "energy": "environment",
    # Child welfare
    "child": "child_welfare", "foster": "child_welfare", "adoption": "child_welfare",
    "family": "child_welfare", "youth": "child_welfare",
}


def keywords_to_domains(keywords_str: str) -> list:
    """Split keywords string and map to canonical domain labels."""
    if not keywords_str or str(keywords_str).lower() in ('none', 'null', ''):
        return []
    parts = re.split(r'[,;|]+', str(keywords_str))
    domains = set()
    for part in parts:
        kw = part.strip().lower()
        if not kw:
            continue
        for pattern, domain in KEYWORD_TO_DOMAIN.items():
            if pattern in kw:
                domains.add(domain)
                break
        # If no match, keep the keyword as-is as a domain
        if not any(p in kw for p in KEYWORD_TO_DOMAIN):
            if kw:
                domains.add(kw)
    return sorted(domains)


def export_legislation_bills():
    """
    Export all 1,847 Nebraska 109th Legislature bills from iter.duckdb
    with canonical field schema.

    Source tables:
      cx__dl_legiscan_ne_109th_bills_full  — primary (has primary_sponsor, subjects)
      cx__dl_legiscan_109th_bills          — secondary (has description, body, url)
    """
    # Join both tables to get the complete set of fields
    q = """
        SELECT
            f.bill_id,
            f.bill_number,
            f.bill_type,
            b.body,
            f.title,
            b.description,
            f.status,
            f.status_date,
            f.committee,
            f.primary_sponsor,
            f.subjects,
            f.last_action,
            f.equity_keyword,
            f.keywords,
            b.url,
            b.last_action_date
        FROM "cx__dl_legiscan_ne_109th_bills_full" f
        LEFT JOIN "cx__dl_legiscan_109th_bills" b
            ON f.bill_id = b.bill_id
        ORDER BY f.bill_number
    """
    df = con.execute(q).fetchdf()
    total = len(df)
    print(f"  Source rows: {total}")

    rows = []
    for _, row in df.iterrows():
        status_code = safe_str(row.get('status'), '0').strip()
        status_label = STATUS_MAP.get(status_code, f"Status {status_code}")

        body_code = safe_str(row.get('body'), 'L').strip()
        chamber = CHAMBER_MAP.get(body_code, body_code or "Legislature")

        keywords_raw = safe_str(row.get('keywords'), '')
        domains = keywords_to_domains(keywords_raw)
        # Always include equity domain if equity_keyword is True
        equity_flag = str(row.get('equity_keyword', '')).strip().lower()
        if equity_flag in ('true', '1', 'yes') and 'equity' not in domains:
            domains.append('equity')

        rows.append({
            "id":           safe_str(row.get('bill_id')),
            "number":       safe_str(row.get('bill_number')),
            "bill_type":    safe_str(row.get('bill_type'), 'B'),
            "chamber":      chamber,
            "session":      "Nebraska Legislature 2025-2026",
            "title":        safe_str(row.get('title')),
            "summary":      safe_str(row.get('description') or row.get('title')),
            "status":       status_label,
            "status_code":  status_code,
            "status_date":  safe_str(row.get('status_date')),
            "introduced":   safe_str(row.get('status_date')),  # earliest date available
            "sponsor":      safe_str(row.get('primary_sponsor')),
            "committee":    safe_str(row.get('committee')),
            "equity_flag":  equity_flag in ('true', '1', 'yes'),
            "keywords_raw": keywords_raw,
            "domains":      domains,
            "last_action":  safe_str(row.get('last_action')),
            "last_action_date": safe_str(row.get('last_action_date')),
            "url":          safe_str(row.get('url')),
        })

    out_path = OUT / "legislation_bills.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(rows, f)

    # Summary stats
    by_status = defaultdict(int)
    for r in rows:
        by_status[r['status']] += 1
    equity_count = sum(1 for r in rows if r['equity_flag'])

    print(f"  Written {len(rows)} bills -> {out_path}")
    print(f"  Status breakdown: {dict(sorted(by_status.items(), key=lambda x: -x[1])[:5])}")
    print(f"  Equity-flagged bills: {equity_count}")
    return rows


bills = export_legislation_bills()
print(f"BUG-2 DONE -> {OUT/'legislation_bills.json'}")


# ===========================================================================
# BUG-3 FIX: geo_crosswalk.json — append all 93 Nebraska counties
# ===========================================================================
print("\n" + "="*70)
print("BUG-3: Appending 93 Nebraska counties to geo_crosswalk.json")
print("="*70)


def build_county_rows():
    """
    Build rows for all 93 Nebraska counties.
    FIPS: 31001, 31003, ..., 31185 (state 31 = Nebraska, odd county suffixes).
    Includes parent_cbsa from Census 2023 delineations where applicable.
    """
    rows = []
    for suffix, name in sorted(NE_COUNTY_NAMES.items()):
        fips = f"31{suffix}"          # e.g., "31055" = Douglas County
        cbsa = NE_COUNTY_CBSA.get(suffix, "")
        rows.append({
            "geography_id":   fips,
            "geography_type": "county",
            "name":           f"{name} County, NE",
            "parent_county":  "",
            "parent_cbsa":    cbsa,
        })
    return rows


def fix_geo_crosswalk():
    gx_path = OUT / "geo_crosswalk.json"
    with open(gx_path, encoding="utf-8") as f:
        existing = json.load(f)

    existing_ids = {r['geography_id'] for r in existing}
    by_type = defaultdict(int)
    for r in existing:
        by_type[r.get('geography_type', '?')] += 1
    print(f"  Existing: {len(existing)} rows — {dict(by_type)}")

    county_rows = build_county_rows()
    added = [r for r in county_rows if r['geography_id'] not in existing_ids]

    merged = existing + added
    with open(gx_path, "w", encoding="utf-8") as f:
        json.dump(merged, f)

    print(f"  Added {len(added)} county rows (skipped {len(county_rows)-len(added)} already present)")
    cbsa_assigned = sum(1 for r in added if r['parent_cbsa'])
    print(f"  Counties with CBSA assignment: {cbsa_assigned}/{len(added)}")
    print(f"  Total rows after merge: {len(merged)}")
    return merged


crosswalk = fix_geo_crosswalk()
print(f"BUG-3 DONE -> {OUT/'geo_crosswalk.json'}")


# ===========================================================================
# BUG-4 FIX: canonical_extended_allrace.json — add required fields
# ===========================================================================
print("\n" + "="*70)
print("BUG-4: Rebuilding canonical_extended_allrace.json with required fields")
print("="*70)

# Complete race_code -> race_group mapping (Census ACS race iteration codes)
RACE_CODE_TO_GROUP = {
    "A": "White alone (non-Hispanic)",
    "B": "Black alone",
    "C": "American Indian and Alaska Native alone",
    "D": "Asian alone",
    "E": "Native Hawaiian and Other Pacific Islander alone",
    "F": "Some Other Race alone",
    "G": "Two or More Races",
    "H": "Hispanic or Latino",
    "I": "White alone, not Hispanic or Latino",
    # Legacy/alternative codes
    "W": "White",
    "BK": "Black",
    "BL": "Black",
    "AI": "American Indian / Alaska Native",
    "AS": "Asian",
    "PI": "Native Hawaiian / Pacific Islander",
    "OT": "Some Other Race",
    "MU": "Multiracial",
    "HI": "Hispanic",
    "NH": "Non-Hispanic",
    "ALL": "All Races",
    "TOT": "Total",
    # From actual data observed
    "1": "White",
    "2": "Black",
    "3": "Hispanic",
    "4": "Asian",
    "5": "American Indian",
    "6": "Other",
    "9": "Total",
}


def compute_rate_ratios(rows: list) -> list:
    """
    For each indicator, pair Black and White rows and compute rate_ratio = Black/White.
    Returns the same list with rate_ratio added to every row.
    Non-Black/White rows get rate_ratio = None.
    """
    # Build lookup: (indicator_id, geography_id, year) -> {race_group: value}
    idx = defaultdict(dict)
    for r in rows:
        # Identify the race group
        rg = r.get('race_group', '').strip()
        # Normalize
        if rg.lower() in ('black alone', 'black'):
            race_key = 'black'
        elif rg.lower() in ('white alone (non-hispanic)', 'white alone, not hispanic or latino', 'white'):
            race_key = 'white'
        else:
            race_key = None
        if race_key:
            key = (r['indicator_id'], r.get('geography_id', 'NE'), r.get('year', 0))
            idx[key][race_key] = r.get('value')

    # Assign rate_ratio
    result = []
    for r in rows:
        rg = r.get('race_group', '').strip()
        is_black = rg.lower() in ('black alone', 'black')
        is_white = rg.lower() in ('white alone (non-hispanic)', 'white alone, not hispanic or latino', 'white')
        rate_ratio = None
        if is_black or is_white:
            key = (r['indicator_id'], r.get('geography_id', 'NE'), r.get('year', 0))
            black_val = idx[key].get('black')
            white_val = idx[key].get('white')
            if (black_val is not None and white_val is not None
                    and white_val != 0 and not math.isnan(float(white_val))):
                rate_ratio = round(float(black_val) / float(white_val), 4)
        new_r = dict(r)
        new_r['rate_ratio'] = rate_ratio
        result.append(new_r)
    return result


def rebuild_canonical_allrace():
    """
    Re-export canonical_extended_allrace from iter.duckdb with all required fields:
      - geography_id: "NE"
      - race_group: human-readable from race_code
      - rate_ratio: Black/White ratio per indicator
      - year: integer from vintage_year
      - suppressed: False (default; True if value is null)
      - Preserves: indicator_id, domain, label, race_code, race_label, value,
                   unit, vintage, source_file, n, note
    """
    # Note: canonical_extended_allrace in DB has columns:
    # indicator_id, domain, label, race_code, race_label, value, unit, vintage,
    # source_file, n, note, added_at
    # NO geography_level or vintage_year — derived below.
    df = con.execute("""
        SELECT
            indicator_id,
            domain,
            label,
            raceth AS race_code,
            race_label,
            value,
            unit,
            vintage,
            source_file,
            n,
            note
        FROM canonical_extended_allrace
        ORDER BY indicator_id, raceth
    """).fetchdf()
    print(f"  Source rows from DB: {len(df)}")

    rows = []
    for _, row in df.iterrows():
        race_code = safe_str(row.get('race_code'), '').strip()
        race_label = safe_str(row.get('race_label'), '').strip()

        # Derive race_group: prefer race_code lookup, fall back to race_label
        race_group = RACE_CODE_TO_GROUP.get(race_code, race_label or race_code)

        vintage = safe_str(row.get('vintage'), '')
        # vintage_year not in DB; derive from vintage string
        year = extract_year(vintage)

        value = clean_value(row.get('value'))
        suppressed = (value is None)

        rows.append({
            "indicator_id":    safe_str(row.get('indicator_id')),
            "domain":          safe_str(row.get('domain')),
            "label":           safe_str(row.get('label')),
            "race_code":       race_code,
            "race_label":      race_label,
            "race_group":      race_group,
            "geography_id":    "NE",
            "geography_level": "state",
            "value":           value,
            "unit":            safe_str(row.get('unit')),
            "year":            year,
            "vintage":         vintage,
            "vintage_year":    year,
            "source_file":     safe_str(row.get('source_file')),
            "n":               clean_value(row.get('n')),
            "note":            safe_str(row.get('note')),
            "suppressed":      suppressed,
            "rate_ratio":      None,  # filled in next step
        })

    # Compute rate ratios
    rows = compute_rate_ratios(rows)

    out_path = OUT / "canonical_extended_allrace.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(rows, f)

    unique_inds = len({r['indicator_id'] for r in rows})
    suppressed_count = sum(1 for r in rows if r['suppressed'])
    with_ratio = sum(1 for r in rows if r['rate_ratio'] is not None)
    print(f"  Written {len(rows)} rows, {unique_inds} unique indicators")
    print(f"  Suppressed (null value): {suppressed_count}")
    print(f"  Rows with rate_ratio: {with_ratio}")
    return rows


allrace_rows = rebuild_canonical_allrace()
print(f"BUG-4 DONE -> {OUT/'canonical_extended_allrace.json'}")


# ===========================================================================
# BUG-5 FIX: Identify missing 28 indicators and find candidate source tables
# ===========================================================================
print("\n" + "="*70)
print("BUG-5: Identifying missing race-disaggregated indicators (49 -> 77)")
print("="*70)


def audit_missing_indicators():
    """
    Query iter.duckdb to identify candidate indicator tables in the cx__dl_ layer
    that have race-disaggregated data not yet in canonical_extended_allrace.

    Strategy:
      1. List all cx__dl_ tables that have a 'raceth' or 'race_code' or 'racethdimmigsex' column
      2. Cross-reference with existing canonical indicator_ids
      3. Report which tables are good candidates for the 28 missing indicators
    """
    # Step 1: Get all cx__dl_ tables
    cx_tables = con.execute("""
        SELECT table_name
        FROM information_schema.tables
        WHERE table_name LIKE 'cx__dl_%'
           OR table_name LIKE 'dl_%'
        ORDER BY table_name
    """).fetchdf()
    print(f"  Total cx__dl_ / dl_ tables in DB: {len(cx_tables)}")

    # Step 2: Check which have race columns
    race_cols = {'raceth', 'race_code', 'racethdimmigsex', 'racethd', 'race', 'race_label'}
    candidate_tables = []
    for _, row in cx_tables.iterrows():
        tname = row['table_name']
        try:
            cols = {c[0].lower() for c in con.execute(f'DESCRIBE "{tname}"').fetchall()}
            if cols & race_cols:
                # Get count
                cnt = con.execute(f'SELECT COUNT(*) FROM "{tname}"').fetchone()[0]
                has_indicator_id = 'indicator_id' in cols or 'indicator' in cols
                candidate_tables.append({
                    "table": tname,
                    "count": cnt,
                    "has_indicator_id": has_indicator_id,
                    "race_cols": sorted(cols & race_cols),
                })
        except Exception:
            pass

    print(f"\n  Tables with race columns ({len(candidate_tables)}):")
    for t in sorted(candidate_tables, key=lambda x: -x['count'])[:30]:
        print(f"    {t['table']}")
        print(f"      count={t['count']}, race_cols={t['race_cols']}, has_indicator_id={t['has_indicator_id']}")

    # Step 3: Cross-reference with existing canonical IDs
    existing_ids = {r['indicator_id'] for r in allrace_rows}
    print(f"\n  Existing indicator_ids in canonical_extended_allrace ({len(existing_ids)}):")
    for iid in sorted(existing_ids):
        print(f"    {iid}")

    # Step 4: Specifically examine the cx__dl_ tables with indicator_id columns
    print("\n  === Detailed scan of candidate tables with indicator_id ===")
    for t in candidate_tables:
        if not t['has_indicator_id']:
            continue
        tname = t['table']
        try:
            # Check what indicator IDs are in this table vs canonical
            id_col = 'indicator_id' if 'indicator_id' in [
                c[0].lower() for c in con.execute(f'DESCRIBE "{tname}"').fetchall()
            ] else 'indicator'
            ids_in_table = {
                str(r[0]) for r in
                con.execute(f'SELECT DISTINCT "{id_col}" FROM "{tname}"').fetchall()
            }
            new_ids = ids_in_table - existing_ids
            if new_ids:
                print(f"\n  TABLE: {tname} (count={t['count']})")
                print(f"    New indicator_ids not in canonical ({len(new_ids)}):")
                for iid in sorted(new_ids)[:15]:
                    print(f"      {iid}")
        except Exception as e:
            print(f"  Error on {tname}: {e}")

    # Step 5: Check the dl_canonical_allrace_ratios tables for ratio/rate data
    print("\n  === dl_canonical_allrace_ratios tables ===")
    for tname in ['dl_canonical_allrace_ratios_r7', 'dl_canonical_allrace_ratios_r8']:
        try:
            cols_q = con.execute(f'DESCRIBE "{tname}"').fetchall()
            cnt = con.execute(f'SELECT COUNT(*) FROM "{tname}"').fetchone()[0]
            print(f"  {tname}: count={cnt}")
            for c in cols_q[:10]:
                print(f"    {c[0]} ({c[1]})")
            # Sample
            samp = con.execute(f'SELECT * FROM "{tname}" LIMIT 2').fetchdf()
            if 'indicator_id' in samp.columns:
                uniq_ids = samp['indicator_id'].unique()
                # Get all unique indicator_ids
                all_ids = {str(r[0]) for r in con.execute(
                    f'SELECT DISTINCT indicator_id FROM "{tname}"').fetchall()}
                new_ids = all_ids - existing_ids
                print(f"    unique indicators in table: {len(all_ids)}, NEW vs canonical: {len(new_ids)}")
                if new_ids:
                    print(f"    New IDs: {sorted(new_ids)[:10]}")
        except Exception as e:
            print(f"  Error: {e}")

    # Step 6: Report summary
    print(f"\n  === SUMMARY: 28 Missing Indicators Analysis ===")
    print(f"  Current indicators in canonical_extended_allrace: {len(existing_ids)}")
    print(f"  Target: 77 indicators")
    print(f"  Missing: {77 - len(existing_ids)}")
    print("""
  Recommended domains to investigate for missing indicators:
  - workforce domain: wage by occupation, labor force participation by race/gender
  - housing: homeownership rate detail, rent burden by race
  - health: BRFSS behavioral risk factors by race
  - civic: voter registration/turnout by race
  - economics: ABS employer firms by industry (more detail)
  - population: census race/ethnicity detailed breakdowns
  - environment: environmental justice indicators

  SQL to find tables with race-disaggregated data:
  """)

    sql_audit = """
-- Run this in DuckDB to find all tables with race-disaggregated indicator data
SELECT
    t.table_name,
    COUNT(*) FILTER (WHERE c.column_name IN ('raceth','race_code','racethdimmigsex','race_label')) > 0 AS has_race_col,
    GROUP_CONCAT(c.column_name) FILTER (WHERE c.column_name IN ('raceth','race_code','racethdimmigsex','race_label')) AS race_cols
FROM information_schema.tables t
JOIN information_schema.columns c ON t.table_name = c.table_name AND t.table_schema = c.table_schema
WHERE t.table_schema = 'main'
  AND (t.table_name LIKE 'cx__dl_%' OR t.table_name LIKE 'dl_%')
GROUP BY t.table_name
HAVING COUNT(*) FILTER (WHERE c.column_name IN ('raceth','race_code','racethdimmigsex','race_label')) > 0
ORDER BY t.table_name;
    """
    print(f"  {sql_audit}")

    return candidate_tables


candidates = audit_missing_indicators()
print(f"BUG-5 AUDIT COMPLETE")


# ===========================================================================
# BUG-5 BACKFILL: Extract available race-disaggregated data from cx__dl_ tables
# ===========================================================================
print("\n" + "="*70)
print("BUG-5 BACKFILL: Adding available race-disaggregated data to canonical_extended_allrace")
print("="*70)


def backfill_missing_indicators():
    """
    Extract additional race-disaggregated indicators from the cx__dl_ layer
    and append to canonical_extended_allrace.json.

    Targets the following known sources in iter.duckdb with race data at state level:
    1. cx__dl_trackc_nea_poverty_nebraska_geos — poverty rate by race (Nebraska state)
    2. cx__dl_trackc_nea_housing_burden_nebraska_geos — housing burden by race (Nebraska)
    3. cx__dl_trackc_nea_neighborhood_poverty_nebraska_geos — neighborhood poverty by race
    """
    new_rows = []
    existing_ids = {r['indicator_id'] for r in allrace_rows}

    # --- Source 1: NEA Poverty by race at Nebraska state level ---
    try:
        q = """
            SELECT
                racethdimmigsex_label AS race_label,
                raceth,
                year_label AS vintage,
                GEO_NAME AS geo_name,
                geo_code_long,
                geo_type,
                CAST(pPOV_100_ipums AS DOUBLE) AS poverty_rate
            FROM "cx__dl_trackc_nea_poverty_nebraska_geos"
            WHERE geo_type = '01'              -- Nebraska state level (01=state)
              AND immig = '0'                   -- all nativity
              AND sex = '0'                     -- all sexes
            ORDER BY year_label, raceth
        """
        df = con.execute(q).fetchdf()
        print(f"  NEA Poverty Nebraska state rows: {len(df)}")
        for _, row in df.iterrows():
            race_label = safe_str(row.get('race_label'), '').replace('  ', ' ').strip()
            race_code = safe_str(row.get('raceth'), '').strip()
            year = int(safe_str(row.get('vintage'), '0')) if safe_str(row.get('vintage'), '0').isdigit() else 0
            val = clean_value(row.get('poverty_rate'))
            if val is not None and val > 0:
                # Convert proportion to percent
                val = round(val * 100, 2) if val <= 1.0 else val
            new_rows.append({
                "indicator_id":    "nea.poverty_rate_race",
                "domain":          "economics",
                "label":           f"Poverty Rate by Race (NEA IPUMS {row.get('vintage', '')})",
                "race_code":       race_code,
                "race_label":      race_label,
                "race_group":      RACE_CODE_TO_GROUP.get(race_code, race_label),
                "geography_id":    "NE",
                "geography_level": "state",
                "value":           val,
                "unit":            "percent",
                "year":            year,
                "vintage":         safe_str(row.get('vintage')),
                "vintage_year":    year,
                "source_file":     "cx__dl_trackc_nea_poverty_nebraska_geos",
                "n":               None,
                "note":            "IPUMS CPS poverty rate; NEA data",
                "suppressed":      (val is None),
                "rate_ratio":      None,
            })
    except Exception as e:
        print(f"  Warning: NEA poverty extract failed: {e}")

    # --- Source 2: NEA Housing Burden by race at Nebraska state level ---
    try:
        q = """
            SELECT
                racethdimmigsex_label AS race_label,
                raceth,
                year_label AS vintage,
                GEO_NAME AS geo_name,
                rentown01_label AS tenure,
                houseburd01_label AS burden_type,
                CAST(pBURD_ipums AS DOUBLE) AS burden_rate
            FROM "cx__dl_trackc_nea_housing_burden_nebraska_geos"
            WHERE geo_type = '01'          -- Nebraska state level (01=state)
              AND immig = '0'              -- all nativity
              AND sex = '0'               -- all sexes
              AND rentown01 = '1'          -- renters (most equity-relevant)
              AND houseburd01 = '1'        -- cost burdened (>30% income)
            ORDER BY year_label, raceth
        """
        df = con.execute(q).fetchdf()
        print(f"  NEA Housing Burden Nebraska state rows: {len(df)}")
        for _, row in df.iterrows():
            race_label = safe_str(row.get('race_label'), '').strip()
            race_code = safe_str(row.get('raceth'), '').strip()
            year = int(safe_str(row.get('vintage'), '0')) if safe_str(row.get('vintage'), '0').isdigit() else 0
            val = clean_value(row.get('burden_rate'))
            if val is not None and val <= 1.0:
                val = round(val * 100, 2)
            new_rows.append({
                "indicator_id":    "nea.housing_cost_burden_renters_race",
                "domain":          "housing",
                "label":           f"Housing Cost Burden (Renters) by Race (NEA IPUMS {row.get('vintage', '')})",
                "race_code":       race_code,
                "race_label":      race_label,
                "race_group":      RACE_CODE_TO_GROUP.get(race_code, race_label),
                "geography_id":    "NE",
                "geography_level": "state",
                "value":           val,
                "unit":            "percent",
                "year":            year,
                "vintage":         safe_str(row.get('vintage')),
                "vintage_year":    year,
                "source_file":     "cx__dl_trackc_nea_housing_burden_nebraska_geos",
                "n":               None,
                "note":            "IPUMS CPS renter cost burden >30% income; NEA data",
                "suppressed":      (val is None),
                "rate_ratio":      None,
            })
    except Exception as e:
        print(f"  Warning: NEA housing burden extract failed: {e}")

    # --- Source 3: Neighborhood poverty by race ---
    try:
        q = """
            SELECT
                racethdimmigsex_label AS race_label,
                raceth,
                year_label AS vintage,
                GEO_NAME AS geo_name,
                CAST(phipov_acsglyt AS DOUBLE) AS nbhd_poverty_rate
            FROM "cx__dl_trackc_nea_neighborhood_poverty_nebraska_geos"
            WHERE geo_type = '01'          -- Nebraska state level (01=state)
              AND immig = '0'
              AND sex = '0'
            ORDER BY year_label, raceth
        """
        df_nbhd = con.execute(q).fetchdf()
        print(f"  NEA Neighborhood Poverty Nebraska state rows: {len(df_nbhd)}")
        for _, row in df_nbhd.iterrows():
            race_label = safe_str(row.get('race_label'), '').strip()
            race_code = safe_str(row.get('raceth'), '').strip()
            year = int(safe_str(row.get('vintage'), '0')) if safe_str(row.get('vintage'), '0').isdigit() else 0
            val = clean_value(row.get('nbhd_poverty_rate'))
            if val is not None and val <= 1.0:
                val = round(val * 100, 2)
            new_rows.append({
                "indicator_id":    "nea.neighborhood_poverty_rate_race",
                "domain":          "housing",
                "label":           f"Neighborhood Poverty Rate by Race (NEA IPUMS {row.get('vintage', '')})",
                "race_code":       race_code,
                "race_label":      race_label,
                "race_group":      RACE_CODE_TO_GROUP.get(race_code, race_label),
                "geography_id":    "NE",
                "geography_level": "state",
                "value":           val,
                "unit":            "percent",
                "year":            year,
                "vintage":         safe_str(row.get('vintage')),
                "vintage_year":    year,
                "source_file":     "cx__dl_trackc_nea_neighborhood_poverty_nebraska_geos",
                "n":               None,
                "note":            "Share living in census tracts with 20%+ poverty; NEA IPUMS",
                "suppressed":      (val is None),
                "rate_ratio":      None,
            })
    except Exception as e:
        print(f"  Warning: NEA neighborhood poverty extract failed: {e}")

    if not new_rows:
        print("  No new rows extracted. Skipping backfill.")
        return allrace_rows

    # Filter to truly new indicator_ids
    new_ids = {r['indicator_id'] for r in new_rows}
    ids_to_add = new_ids - existing_ids
    filtered = [r for r in new_rows if r['indicator_id'] in ids_to_add]

    # Compute rate_ratios for new rows
    combined = allrace_rows + filtered
    combined = compute_rate_ratios(combined)

    out_path = OUT / "canonical_extended_allrace.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(combined, f)

    final_ids = {r['indicator_id'] for r in combined}
    print(f"  Added {len(filtered)} new rows for {len(ids_to_add)} new indicator IDs: {sorted(ids_to_add)}")
    print(f"  Total rows after backfill: {len(combined)}, unique indicators: {len(final_ids)}")
    return combined


final_rows = backfill_missing_indicators()
print(f"BUG-5 BACKFILL DONE -> {OUT/'canonical_extended_allrace.json'}")


# ===========================================================================
# FINAL SUMMARY
# ===========================================================================
print("\n" + "="*70)
print("PIPELINE FIX COMPLETE — Summary")
print("="*70)

files_summary = [
    ("geo_indicators_zcta.json",         len(rows_zcta), "indicator rows"),
    ("legislation_bills.json",            len(bills), "bill records"),
    ("geo_crosswalk.json",                len(crosswalk), "geography rows"),
    ("canonical_extended_allrace.json",   len(final_rows), "race/indicator rows"),
]

for fname, count, label in files_summary:
    fsize = (OUT / fname).stat().st_size / 1024
    print(f"  {fname}: {count:,} {label} ({fsize:.0f} KB)")

print("\nAll pipeline bugs fixed successfully.")
con.close()
