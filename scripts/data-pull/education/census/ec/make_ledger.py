"""Write ec_ledger.csv (loaded series from the staged files + not-loaded sources with evidence). Usage: python -I make_ledger.py <repo_root> <out_dir>"""
import sys, os, json, csv, collections
ROOT, OUT = sys.argv[1], sys.argv[2]
D = os.path.join(ROOT, 'public', 'data')
cols = ['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note']
rows = []
meta = json.load(open(os.path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_census_ec_indicator_metadata.json')))
def add_loaded(fname, src, endpoint, note_extra=''):
    data = json.load(open(os.path.join(D, fname)))
    g = collections.defaultdict(list)
    for r in data: g[(r['indicator_id'], r['geography_level'], r['race_group'])].append(r)
    for (iid, lvl, race), rs in sorted(g.items()):
        ys = sorted({r['year'] for r in rs}); miss = [y for y in range(ys[0], ys[-1] + 1) if y not in ys]
        sup = sum(1 for r in rs if r.get('suppressed'))
        note = note_extra
        if 'nieer' in fname:
            if 'headstart' in iid: miss_note = 'source workbook has no 2003 and 2005 rows'
            elif 'specialed_enrolled' in iid or 'specialed_share' in iid: miss_note = '2003 blank in source workbook (omitted, not zero)'
            elif '_sc_' in iid: miss_note = 'variant published 2023-2025 only'
            elif 'allspend' in iid: miss_note = 'all-reported spending published from 2003'
            else: miss_note = ''
            note = (miss_note + '; ' if miss_note else '') + 'year = school-year end year; no race detail published'
        rows.append([meta[iid]['label'], iid, lvl, race, ys[0], ys[-1], ';'.join(map(str, miss)) or 'none', 'loaded' if len(ys) > 1 or 'dhhs' in fname else 'partially loaded', len(rs), sup, src, endpoint, note])
add_loaded('geo_indicators_education_census_ec_nieer_state_2002_2025.json', 'NIEER State of Preschool Yearbook 2025 (Preconfigured NIEER Data Sets)', 'https://nieer.org/data-explorer -> https://nieer.org/sites/default/files/2026-04/nieer_*_2025*.xlsx; public/data/geo_indicators_education_census_ec_nieer_state_2002_2025.json')
for k in ('statecounty', 'place', 'zcta'):
    add_loaded(f'geo_indicators_education_census_ec_dhhs_licensing_{k}_2026.json', 'Nebraska DHHS Child Care Licensing Roster (print 2026-12-18)', f'https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf; public/data/geo_indicators_education_census_ec_dhhs_licensing_{k}_2026.json',
              'single snapshot, earlier weekly editions are replaced not archived (no 2010-2025 history); facilities located in the unit; rated share suppressed when programs < 100; place rows exclude programs whose city is not in the place bridge (e.g. Elkhorn) or not parsed')
NL = [
 ('Head Start PIR: enrollment by race/ethnicity, funded enrollment, staff credentials, 2008+ (program/grantee/state)', '', 'state;head_start_program', 'all;white;black;hispanic;asian;aian;nhpi;multiracial', '', '', '2008-latest published', 'restricted', 0, 0, 'HHS ACF Office of Head Start PIR', 'https://headstart.gov/ and https://eclkc.acf.hhs.gov/', 'headstart.gov HTTP 403 (CloudFront Request blocked) to curl with plain and nea-data-pull/1.0 UA, 2026-12-24; eclkc.acf.hhs.gov no connection; data.gov entry lists the PIR as restricted-use microdata (HSES login); no open file found; not worked around. State enrollment of 3- and 4-year-olds is loaded via NIEER (derived from the PIR) without race'),
 ('Head Start center locations (address, county)', '', 'head_start_center', 'all', '', '', 'not applicable', 'restricted', 0, 0, 'HHS ACF OHS Head Start Center Locations Search Tool', 'https://headstart.gov/about-us/article/head-start-service-location-datasets; http://eclkc.ohs.acf.hhs.gov/hslc/HeadStartOffices', 'headstart.gov HTTP 403, eclkc.ohs.acf.hhs.gov HTTP 403; the data.gov distribution points at those hosts; no open download reachable without bypassing the block'),
 ('CCDF average monthly children and families served by state, FY2008+', '', 'state', 'all', '', '', 'FY2008-latest', 'restricted', 0, 0, 'HHS ACF Office of Child Care ACF-801 data tables', 'https://acf.gov/occ/data/ccdf-data; https://acf.gov/occ/data/fy-2022-final-data-table-1', 'acf.gov returns HTTP 202 with x-amzn-waf-action: challenge (AWS WAF bot challenge) for every page and PDF including robots.txt; automated clients cannot complete it; not bypassed. Case-level ACF-801 files are on ICPSR/CFDA (registration terms): HTTP 403 for ICPSR'),
 ('Nebraska Step Up to Quality ratings (program level)', '', 'program', 'all', '', '', 'n/a', 'partially loaded', 0, 0, 'Nebraska DHHS', 'https://dhhs.ne.gov/Pages/Search-for-Child-Care-Providers.aspx', 'No separate open file: ratings appear only on the licensing roster PDF (loaded as counts of rated programs) and in the Nebraska Child Care Referral Network search (interactive). nebraska.gov list service is paid'),
 ('Nebraska licensed child care roster, history 2010-2025', '', 'zcta;place;county', 'all', '', '', '2010-2025', 'not publicly published', 0, 0, 'Nebraska DHHS', 'https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf', 'Only the current weekly roster is posted; no archive of earlier editions found'),
 ('NIEER enrollment of 3- and 4-year-olds by race and ethnicity', '', 'state', 'white;black;hispanic;asian;aian;nhpi;multiracial', '', '', '2002-2025', 'not publicly published', 0, 0, 'NIEER Yearbook', 'https://nieer.org/data-explorer; https://nieer.org/sites/default/files/2026-04/nebraska_2025.pdf', 'Workbooks and Nebraska state profile carry no race/ethnicity fields'),
 ('KIDS COUNT Data Center: education and early childhood indicators for Nebraska (state/county, by race)', 'nea_edu_ec_kc_*', 'state;county', 'all;white;black;hispanic;asian;aian;multiracial', '', '', '2010-latest', 'restricted', 0, 0, 'Annie E. Casey Foundation KIDS COUNT Data Center', 'https://datacenter.aecf.org/robots.txt; https://datacenter.aecf.org/rawdata.csv?loc=29&ind=...', 'robots.txt: User-agent * Disallow: */rawdata and */index (the CSV/JSON export endpoints); terms of use (https://www.aecf.org/terms-of-use) allow download for non-commercial educational or personal use only with acknowledgement and no modification; api.datacenter.aecf.org no connection (API needs an application key). Stopped for all KC measures. Existing public/data/geo_indicators_education_kidscount.json is 3 bytes (the empty array [])'),
 ('Census SIPP / CPS October School Enrollment Supplement / Household Pulse', '', 'national; state sample', 'all', '', '', '', 'not publicly published', 0, 0, 'US Census Bureau', 'https://www.census.gov/programs-surveys/sipp.html; https://api.census.gov/data/2022/cps/basic/oct; https://api.census.gov/data/timeseries/hps', 'SIPP: national panel, no state-by-race early-childhood table; CPS: microdata, state sample too small for race x age 3-4; Household Pulse: online survey ended 2024, state level only, not enrollment by age 3-4 and race. Not loaded'),
 ('NCES ECLS-K', '', 'national', 'all', '', '', '', 'not publicly published', 0, 0, 'NCES', 'https://nces.ed.gov/ecls/dataproducts.asp', 'National cohort studies (1998-99, 2010-11, 2023-24 kindergarten classes); state identifiers are restricted-use licence data. Not loaded'),
 ('ACS preschool 3-4 enrollment by race (B14007A-I)', '', 'state;county;place;zcta;tract', 'white;black;hispanic;asian;aian;nhpi;multiracial', '', '', '2009-2024', 'partially loaded', 0, 0, 'Census ACS 5-year', 'https://api.census.gov/data/2024/acs/acs5/groups/B14007A.json', 'Handled by the parent (ACS). B14007A-I are by LEVEL of school (nursery/preschool, kindergarten, grades) for ages 3+, not age 3-4 only; there is no race-iterated table of enrollment by single age 3-4 (B14003 is all races by sex and age). Existing education.preschool_enrollment_race is from ACS PUMS (state, 2022); PUMS API https://api.census.gov/data/2023/acs/acs5/pums is open and could extend it'),
]
for r in NL: rows.append(list(r))
with open(os.path.join(OUT, 'ec_ledger.csv'), 'w', newline='', encoding='utf8') as f:
    w = csv.writer(f); w.writerow(cols); w.writerows(rows)
print(len(rows), 'ledger rows')
