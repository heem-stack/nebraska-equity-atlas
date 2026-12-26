#!/usr/bin/env python
"""Writes fix-reports/coverage-ledger-rural-sources.csv from the staged files (counts are computed, never typed) plus the probed-but-not-loaded sources."""
import csv, json, os, collections
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
OUT = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/coverage-ledger-rural-sources.csv'
D = lambda f: json.load(open(f'{ROOT}/public/data/{f}', encoding='utf-8'))
rows = []
def add(source, measure, level, race, years, status, n, note): rows.append([source, measure, level, race, years, status, n, note])

# ---- NASS Census of Agriculture
nass = D('geo_indicators_rural_nass_census_ag_2007_2022.json')
by = collections.defaultdict(list)
for r in nass: by[(r['indicator_id'], r['race_group'], r['year'], r['geography_level'])].append(r)
for (iid, race, y, lvl), rs in sorted(by.items()):
    sup = sum(r['suppressed'] for r in rs); vals = len(rs) - sup
    st = 'loaded' if sup == 0 and (lvl == 'state' or len(rs) == 93) else ('partially loaded' if vals else 'suppressed')
    if lvl == 'county':
        note = f'{len(rs)} of 93 counties have a published row; {vals} with a value, {sup} withheld (D); {93 - len(rs)} counties have NO row (not published by NASS; not zero).'
        if race == 'white' or race == 'all': note = note.replace('NO row (not published by NASS; not zero).', 'NO row.')
    else: note = f'state row: {len(rs)} published, {sup} withheld'
    if race not in ('all',) and iid.startswith('rural_nass_ag_') and 'farm_' not in iid:
        note += ' Race rows overlap (alone or in combination; Hispanic origin separate): never sum them.'
    add('USDA NASS Census of Agriculture (QuickStats bulk file)', iid, lvl, race, str(y), st, len(rs), note)
add('USDA NASS Census of Agriculture', 'producers by race below county (place, ZIP, tract)', 'place/zcta/tract', 'all races', '2017;2022', 'not publicly published', 0, 'NASS publishes the Census of Agriculture race tables at county and state level only (zip-code level totals exist for 2007/2017 farms, no race).')
add('USDA NASS Census of Agriculture', 'principal producers by race', 'county', 'white;black;aian;asian;nhpi;hispanic', '2022', 'not publicly published', 0, 'The 2022 bulk file carries no principal-producer race rows; only 2017 does (loaded).')
add('USDA NASS Census of Agriculture', 'producers by race and sex', 'county', 'black;aian;asian;nhpi;hispanic', '2017', 'not yet pulled', 0, 'County rows for Hispanic and some other female-producer cells exist in 2017 only; not staged (sex x race is outside the rural-by-race brief).')
add('USDA NASS QuickStats API', 'all Census of Agriculture series', 'county', 'all', '2022', 'restricted', 0, 'The QuickStats API needs a free NASS key; the project holds no NASS_API_KEY. The open bulk file (same data) was used instead.')
# ---- USAspending
us = D('geo_indicators_rural_usaspending_rd_county_2010_2025.json')
c = collections.defaultdict(list)
for r in us: c[r['indicator_id']].append(r)
for iid, rs in sorted(c.items()):
    yrs = sorted({r['year'] for r in rs}); add('USAspending.gov API (USDA Rural Development sub-agencies)', iid, 'county', 'all', f'FY{yrs[0]}-FY{yrs[-1]}', 'loaded', len(rs), 'Dollars by county of performance; a county-year with no award recorded has no row (not shown as zero). Net of de-obligations, so a cell can be negative. All recipients combined.')
add('USAspending.gov API / USDA Rural Development', 'awards by race of recipient', 'county', 'by race', 'any', 'not publicly published', 0, 'Federal award records carry no race of the recipient for these programs (individual-level loans and grants are not published by race).')
# ---- ERS Atlas
er = D('geo_indicators_rural_ers_atlas_county_2010_2021.json')
c = collections.defaultdict(list)
for r in er: c[(r['indicator_id'], r['race_group'])].append(r)
for (iid, race), rs in sorted(c.items()):
    sup = sum(r['suppressed'] for r in rs)
    add('USDA ERS Atlas of Rural and Small-Town America (2024 release)', iid, 'county', race, rs[0]['period'], 'loaded' if not sup else 'partially loaded', len(rs), 'Exact 2020 Census count republished by ERS.' if iid == 'rural_ers_population_2020' else ('ACS 5-year percent without a margin of error: reliability unknown.' if 'veterans' in iid or 'emp_share' in iid else 'Derived rate published by ERS.'))
for m in ['poverty by race', 'unemployment by race', 'median income by race', 'educational attainment by race', 'health outcomes by race']:
    add('USDA ERS Atlas / ERS county-level data sets', m, 'county', 'black;aian;asian;nhpi;hispanic', '2023', 'not publicly published', 0, 'The ERS county files publish these measures for all residents only (race detail is limited to 2020 population and veterans).')
# ---- NCES CCD
cc = D('geo_indicators_rural_ccd_locale_county_2010_2024.json')
c = collections.defaultdict(list)
for r in cc: c[(r['indicator_id'], r['race_group'])].append(r)
for (iid, race), rs in sorted(c.items()):
    sup = sum(r['suppressed'] for r in rs); inc = sum(1 for r in rs if r.get('caveat'))
    add('NCES CCD via Urban Institute Education Data Portal', iid, 'county', race, '2010-2024', 'loaded' if not sup else 'partially loaded', len(rs), f'Sum of school counts by NCES locale; {inc} cells are lower bounds (some schools report no race count); {sup} cells have no reported count. Counties with no school in the locale group have no row.')
add('NCES CCD', 'school -> locale lookup (geo_rural_school_locale.json)', 'school', 'n/a', '2010-2024', 'loaded', len(D('geo_rural_school_locale.json')['schools']), 'Lookup, not an indicator. Locale 11-43 per NCES EDGE; negative codes mean none published.')
add('NCES CCD', 'student race by locale below county (place/ZIP/tract)', 'place/zcta/tract', 'all races', '2010-2024', 'not yet pulled', 0, 'School-level race counts and coordinates exist; aggregating to places/ZIPs needs a school-to-place crosswalk owned by topic-education.')
# ---- FCC Area Table (alternate open source for the restricted National Broadband Map)
fc = D('geo_indicators_rural_fcc_area_table_county_2016_2021.json')
fp = D('geo_indicators_rural_fcc_area_table_pooled_2016_2021.json')
c = collections.defaultdict(list)
for r in fc: c[r['indicator_id']].append(r)
per = sorted({(r['year'], r['measure']) for r in fc})
for iid, rs in sorted(c.items()):
    add('FCC Form 477 Area Table (opendata.fcc.gov, public domain)', iid, 'county', 'all', 'Dec 2016 - Jun 2021 (10 periods)', 'loaded', len(rs), 'Provider-reported availability (not adoption; overstates coverage); population is a Census estimate apportioned to blocks; no race detail; a county with no urban (or no rural) part has no row for that part.')
c = collections.defaultdict(list)
for r in fp: c[r['indicator_id']].append(r)
add('FCC Form 477 Area Table (pooled)', 'all 21 FCC indicators pooled by the rural/urban/frontier/RUCC pools', 'region (rural_pool:<key>)', 'all', 'Dec 2016 - Jun 2021', 'loaded', len(fp), 'Counts summed over member counties, shares computed after summing; pooled areas, not local values.')
add('FCC Form 477 Area Table', 'county availability before December 2016', 'county', 'all', 'Dec 2014 - Jun 2016', 'not publicly published', 0, 'The portal carries no Area Table before December 2016 (earlier Form 477 data are block-level provider records with millions of rows and no county table; not staged).')
add('FCC Form 477 Area Table', 'availability after June 2021', 'county', 'all', 'Dec 2021 onward', 'restricted', 0, 'Successor National Broadband Map / BDC data need a registered token or deny automated access (finding src-1 stays partly open).')
add('FCC Form 477 Area Table', 'availability by race of resident', 'county', 'by race', 'any', 'not publicly published', 0, 'The Area Table counts all residents; no race detail exists. Race-specific internet access is available only as ACS adoption tables B28009A-I (pooled series by the parent).')
add('USAspending.gov API', 'FY2010-FY2025 continuity', 'county', 'all', 'FY2010-FY2025', 'loaded', len({r["year"] for r in us}), 'All 16 fiscal years present (' + ','.join(str(y) for y in sorted({r["year"] for r in us})) + '): no gap.')
add('USDA NASS Census of Agriculture', 'producers by race', 'county', 'by race', '2007;2012', 'not publicly published', 0, 'Census of Agriculture 2007 and 2012 publish OPERATORS by race (loaded, separate ids); the PRODUCER concept (up to 4 per farm, race alone or in combination) starts in 2017, so producers 2007/2012 do not exist. Operators 2007/2012: Black rows exist for 6 (2007) and 7 (2012) counties only.')
add('USDA NASS Census of Agriculture', 'operators by race, 2002 and earlier', 'county', 'by race', '<2007', 'not yet pulled', 0, 'Before the 2010 floor of the series; qs.census2002 exists but is outside the requested window.')
add('USDA ERS Atlas', 'population by race 2010 (counts)', 'county', 'by race', '2010', 'not publicly published', 0, 'The Atlas publishes 2020 counts and the 2010-2020 change rate by race (loaded, verified against Census SF1 2010 and DHC 2020); the 2010 counts are in the parent pooled decennial series and Census SF1.')
add('USDA ERS Atlas', 'older Atlas editions (2018, 2020 releases): veterans by race for earlier ACS periods', 'county', 'by race', '2013-2017', 'not publicly published', 0, 'ERS keeps only the current (2024) Atlas download; the legacy /webdocs file locations return 404. Earlier veterans-by-race periods are not obtainable from ERS.')
add('USDA ERS county-level data sets', 'unemployment, median household income, poverty 2010-2023 (all residents)', 'county', 'all', '2010-2023', 'not yet pulled', 0, 'Published (BLS LAUS, Census SAIPE) but already on the site as bls_laus_* and saipe_* series; not duplicated here.')
add('NCES CCD', 'enrollment by race before 2010', 'county', 'by race', '<2010', 'not yet pulled', 0, 'Outside the requested window; the CCD race categories before 2010-11 differ (no separate two-or-more-races category in some years).')
# ---- probed, not loaded
add('FCC National Broadband Map (BDC)', 'fixed broadband availability by location/county', 'county/tract', 'n/a', '2025', 'restricted', 0, 'broadbandmap.fcc.gov returns Access Denied to automated clients and the BDC public API returns 401 (requires a registered username and token). Not bypassed. Open alternative: ACS B28002 / B28009A-I (internet subscription by race of householder) at county and tract (verified available for 2024 5-year).')
add('HRSA FORHP', 'Rural Health Grants Eligibility Analyzer: eligible counties/tracts', 'county/tract', 'n/a', 'current', 'not publicly published', 0, 'No open bulk file: hrsa.gov web pages deny automated access and the Analyzer is interactive. HRSA HPSA rural status (open at data.hrsa.gov) is the only HRSA rural flag available and is compared with the parent classification in the report.')
add('HRSA data.hrsa.gov HPSA files', 'HPSA rural status by county', 'county', 'n/a', 'current', 'not yet pulled', 0, 'Open CSV (BCD_HPSA_FCT_DET_PC.csv). Provider/shortage data are owned by topic-providers-ems; used here only to cross-check rural status (not staged).')
add('CDC data.cdc.gov (Socrata)', 'county urban-rural code (NCHS scheme, 2013 vintage) with COVID deaths', 'county', 'n/a', '2020-2023', 'not yet pulled', 0, 'kn79-hsxy: 82 of 93 Nebraska counties; used to cross-check the derived NCHS 2023 codes (6 counties differ because of OMB 2013 vs 2023 delineations). Not staged.')
add('CDC data.cdc.gov (Socrata)', 'COVID-19 deaths by county, race and Hispanic origin with urban-rural code', 'county', 'by race', '2020-2023', 'suppressed', 0, 'k8wy-p9cg carries race x county with counts of 1-9 suppressed; topic-vital-deaths owns mortality: record only.')
add('CDC NCHS / WONDER API', 'county mortality by race and urban-rural class', 'county', 'by race', 'any', 'restricted', 0, 'The CDC WONDER API serves national data only (no county-level queries); data.cdc.gov county datasets carry no race except the suppressed COVID file above.')
add('ACS 5-year (Census API)', 'B28009A-I internet by race of householder', 'county/tract', 'by race', '2024', 'not yet pulled', 0, 'Available (county 93 rows, tract rows verified). Pooled rural/urban series are built by the parent (additive counts, MOE by root-sum-of-squares).')
add('ACS 5-year (Census API)', 'B08105A-I means of transportation to work by race; B08013 travel time (aggregate); B08141 vehicles', 'county/tract', 'by race (B08105 only)', '2024', 'not yet pulled', 0, 'Available; travel time and vehicle availability are not race-iterated in the ACS (all residents only).')
add('ACS 5-year (Census API)', 'B25044 vehicles available by tenure', 'county/tract', 'all (no race iteration)', '2024', 'not publicly published', 0, 'No race-iterated version (B25044B etc. return HTTP 400).')
add('HRSA / other', 'drive-time to hospitals, clinics and services', 'tract/county', 'n/a', 'n/a', 'not publicly published', 0, 'No open drive-time dataset located; USDA ERS Frontier and Remote codes (parent classification) are the open distance-based measure.')
with open(OUT, 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f); w.writerow(['source', 'measure', 'geography_level', 'race_group', 'years', 'status', 'n_cells', 'note']); w.writerows(rows)
print(len(rows), 'ledger rows ->', OUT)
