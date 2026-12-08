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

# Nebraska county FIPS-to-name lookup (all 93 counties)
NE_COUNTY_NAMES = {
    '001': 'Adams', '003': 'Antelope', '005': 'Arthur', '007': 'Banner',
    '009': 'Blaine', '011': 'Boone', '013': 'Box Butte', '015': 'Boyd',
    '017': 'Brown', '019': 'Buffalo', '021': 'Burt', '023': 'Butler',
    '025': 'Cass', '027': 'Cedar', '029': 'Chase', '031': 'Cherry',
    '033': 'Cheyenne', '035': 'Clay', '037': 'Colfax', '039': 'Cuming',
    '041': 'Custer', '043': 'Dakota', '045': 'Dawes', '047': 'Dawson',
    '049': 'Deuel', '051': 'Dixon', '053': 'Dodge', '055': 'Douglas',
    '057': 'Dundy', '059': 'Fillmore', '061': 'Franklin', '063': 'Frontier',
    '065': 'Furnas', '067': 'Gage', '069': 'Garden', '071': 'Garfield',
    '073': 'Gosper', '075': 'Grant', '077': 'Greeley', '079': 'Hall',
    '081': 'Hamilton', '083': 'Harlan', '085': 'Hayes', '087': 'Hitchcock',
    '089': 'Holt', '091': 'Hooker', '093': 'Howard', '095': 'Jefferson',
    '097': 'Johnson', '099': 'Kearney', '101': 'Keith', '103': 'Keya Paha',
    '105': 'Kimball', '107': 'Knox', '109': 'Lancaster', '111': 'Lincoln',
    '113': 'Logan', '115': 'Loup', '117': 'McPherson', '119': 'Madison',
    '121': 'Merrick', '123': 'Morrill', '125': 'Nance', '127': 'Nemaha',
    '129': 'Nuckolls', '131': 'Otoe', '133': 'Pawnee', '135': 'Perkins',
    '137': 'Phelps', '139': 'Pierce', '141': 'Platte', '143': 'Polk',
    '145': 'Red Willow', '147': 'Richardson', '149': 'Rock', '151': 'Saline',
    '153': 'Sarpy', '155': 'Saunders', '157': 'Scotts Bluff', '159': 'Seward',
    '161': 'Sheridan', '163': 'Sherman', '165': 'Sioux', '167': 'Stanton',
    '169': 'Thayer', '171': 'Thomas', '173': 'Thurston', '175': 'Valley',
    '177': 'Washington', '179': 'Wayne', '181': 'Webster', '183': 'Wheeler',
    '185': 'York',
}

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


# ---------------------------------------------------------------------------
# 4. geo_crosswalk.json
#    Source: US Census TIGER/Line + Census Decennial 2020 API (no key needed)
#    Fields: geography_id, geography_type, name, parent_county, parent_cbsa
# ---------------------------------------------------------------------------
print("Exporting geo_crosswalk.json ...")
import urllib.request as _urlreq


def _census_fetch(url, timeout=90):
    """Fetch JSON from a Census/TIGER URL. Returns parsed object or None on error."""
    try:
        req = _urlreq.Request(url, headers={"User-Agent": "NebraskaEquityAtlas/1.0"})
        with _urlreq.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"  [warn] fetch failed: {exc} — url={url[:100]}")
        return None


def _tiger_zcta_ne():
    """Nebraska ZCTAs from TIGER WMS (layer 2, 2020 Census ZCTAs).
    Uses ZCTA5 prefix filter (68xxx and 69xxx = all Nebraska zip codes).
    Returns list of row dicts.
    """
    import urllib.parse as _up
    where = "ZCTA5 LIKE '68%' OR ZCTA5 LIKE '69%'"
    qs = _up.urlencode({
        "where": where,
        "outFields": "ZCTA5,GEOID,NAME",
        "returnGeometry": "false",
        "resultRecordCount": "2000",
        "f": "json",
    })
    url = (
        "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb"
        f"/tigerWMS_Current/MapServer/2/query?{qs}"
    )
    data = _census_fetch(url)
    if not data or "features" not in data or len(data["features"]) == 0:
        return []
    rows = []
    for feat in data["features"]:
        attrs = feat.get("attributes", {})
        geoid = str(attrs.get("GEOID") or attrs.get("ZCTA5") or "").strip()
        zcta5 = str(attrs.get("ZCTA5") or geoid).strip()
        name = str(attrs.get("NAME") or f"ZCTA {zcta5}").strip()
        if geoid:
            rows.append({
                "geography_id": geoid,
                "geography_type": "zcta",
                "name": name,
                "parent_county": "",
                "parent_cbsa": "",
            })
    return rows


def _census_api_zcta_ne():
    """Nebraska ZCTAs from Census API (fallback). Returns list of row dicts.

    NOTE: The Census API for ZCTA queries (zip code tabulation area) requires
    an API key. Without a key, the API returns HTML ("Missing Key" error page).
    This function is provided as a placeholder; the TIGER WMS primary source
    is preferred and returns all 586 Nebraska ZCTAs without a key.
    """
    # The Census Decennial 2020 PL API and ACS5 both require a key for ZCTA queries.
    # Attempting the request anyway in case the caller's environment has a key cached
    # or the API changes. Returns empty list on HTML/error response.
    url = (
        "https://api.census.gov/data/2020/dec/pl"
        "?get=NAME"
        "&for=zip%20code%20tabulation%20area:*"
        "&in=state:31"
    )
    data = _census_fetch(url)
    # Reject HTML responses (e.g. "Missing Key" error page)
    if not data or not isinstance(data, list) or len(data) < 2:
        return []
    headers = data[0]
    try:
        name_i = headers.index("NAME")
        zcta_i = headers.index("zip code tabulation area")
    except ValueError:
        return []
    rows = []
    for row in data[1:]:
        zcta5 = str(row[zcta_i]).strip()
        name = str(row[name_i]).strip()
        if zcta5:
            rows.append({
                "geography_id": zcta5,
                "geography_type": "zcta",
                "name": name or f"ZCTA {zcta5}",
                "parent_county": "",
                "parent_cbsa": "",
            })
    return rows


def _tiger_tract_ne():
    """Nebraska census tracts from TIGER WMS (layer 8). Returns list of row dicts."""
    url = (
        "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb"
        "/tigerWMS_Current/MapServer/8/query"
        "?where=STATE%3D%2731%27"
        "&outFields=TRACT%2CCOUNTY%2CSTATE%2CGEOID"
        "&returnGeometry=false"
        "&resultRecordCount=2000"
        "&f=json"
    )
    data = _census_fetch(url)
    if not data or "features" not in data or len(data["features"]) == 0:
        return []
    rows = []
    for feat in data["features"]:
        attrs = feat.get("attributes", {})
        geoid = str(attrs.get("GEOID") or "").strip()
        county = str(attrs.get("COUNTY") or "").strip()
        tract = str(attrs.get("TRACT") or "").strip()
        if geoid:
            county_name = NE_COUNTY_NAMES.get(county.zfill(3), f'County {county}')
            rows.append({
                "geography_id": geoid,
                "geography_type": "tract",
                "name": f"Census Tract {tract}, {county_name} County, NE",
                "parent_county": county,
                "parent_cbsa": "",
            })
    return rows


def _census_api_tract_ne():
    """Nebraska census tracts from Census Decennial 2020 PL API. Returns list of row dicts."""
    url = (
        "https://api.census.gov/data/2020/dec/pl"
        "?get=NAME"
        "&for=tract:*"
        "&in=state:31"
    )
    data = _census_fetch(url)
    if not data or len(data) < 2:
        return []
    headers = data[0]
    try:
        name_i = headers.index("NAME")
        tract_i = headers.index("tract")
        county_i = headers.index("county")
        state_i = headers.index("state")
    except ValueError:
        return []
    rows = []
    for row in data[1:]:
        state_fp = str(row[state_i]).strip().zfill(2)
        county_fp = str(row[county_i]).strip().zfill(3)
        tract_fp = str(row[tract_i]).strip().zfill(6)
        geoid = f"{state_fp}{county_fp}{tract_fp}"
        name = str(row[name_i]).strip()
        if geoid:
            rows.append({
                "geography_id": geoid,
                "geography_type": "tract",
                "name": name or f"Census Tract {tract_fp}",
                "parent_county": county_fp,
                "parent_cbsa": "",
            })
    return rows


# --- Fetch ZCTAs (TIGER WMS → Census API fallback) ---
zcta_rows = _tiger_zcta_ne()
_zcta_source = "TIGER WMS"
if len(zcta_rows) < 100:
    print(f"  TIGER WMS returned {len(zcta_rows)} ZCTAs; falling back to Census Decennial 2020 API ...")
    zcta_rows = _census_api_zcta_ne()
    _zcta_source = "Census Decennial 2020 API"
print(f"  ZCTAs: {len(zcta_rows)} rows (source: {_zcta_source})")

# --- Fetch Tracts (TIGER WMS → Census API fallback) ---
tract_rows = _tiger_tract_ne()
_tract_source = "TIGER WMS"
if len(tract_rows) < 100:
    print(f"  TIGER WMS returned {len(tract_rows)} tracts; falling back to Census Decennial 2020 API ...")
    tract_rows = _census_api_tract_ne()
    _tract_source = "Census Decennial 2020 API"
print(f"  Tracts: {len(tract_rows)} rows (source: {_tract_source})")

crosswalk_rows = zcta_rows + tract_rows
if len(crosswalk_rows) == 0:
    raise RuntimeError(
        "geo_crosswalk: no rows fetched — Census API may be unreachable. "
        "Check internet connectivity and retry."
    )

with open(OUT / "geo_crosswalk.json", "w", encoding="utf-8") as f:
    json.dump(crosswalk_rows, f)
print(f"  Written {len(crosswalk_rows)} rows -> {OUT / 'geo_crosswalk.json'}")

print("All exports complete.")
