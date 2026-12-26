"""Shared constants/helpers for the Medicaid HCBS / developmental-disability (DD) staging scripts (topic-disability-dd, part hcbs_dd).

Sources (all open, US-government work or state agency public reports; terms recorded in README.md):
  * CMS data.medicaid.gov "Section 1915(c) waiver program participants" (T-MSIS Analytic Files, CY2020-2022, state)
  * CMS/Mathematica "Medicaid LTSS Annual Expenditures and Users" Excel data tables (T-MSIS Analytic Files, CY2019-2023, state, by race/ethnicity)
  * Nebraska DHHS Division of Developmental Disabilities (DDD) annual / biennial reports (published PDFs, state)

Rules: no keys needed for any of these; <= 4 requests/s (dd_common.get_bytes); raw responses cached under
scripts/data-pull/.cache/disability/raw (git-ignored); nothing is imputed; suppressed cells are null + reason, never 0.
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

ROOT = dd.ROOT
OUT = dd.OUT
RAW = os.path.join(dd.CACHE, 'raw')
WORK = os.path.join(dd.CACHE, 'hcbs_dd')            # extracted workbooks / intermediate, git-ignored
VERIFY_DIR = r'C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\hcbs_dd'
MANIFEST_DIR = dd.MANIFEST_DIR
os.makedirs(WORK, exist_ok=True)
os.makedirs(VERIFY_DIR, exist_ok=True)

STATE = '31'
STATE_NAME = 'Nebraska'
GEO = dict(geography_id='31', geography_level='state', geography_name='Nebraska')

LTSS_BASE = 'https://www.medicaid.gov/medicaid/long-term-services-supports/downloads/'
LTSS_ZIPS = {   # cache_name -> (zip file, calendar years inside)
    'medicaid_ltss_ltss-data-notes-taf-users-expenditures-2023.zip': ('ltss-data-notes-taf-users-expenditures-2023.zip', [2023]),
    'medicaid_ltss_ltss-expenditures-user-data-2022.zip': ('ltss-expenditures-user-data-2022.zip', [2022]),
    'medicaid_ltss_ltss-expenditures-user-data-2019-2021.zip': ('ltss-expenditures-user-data-2019-2021.zip', [2019, 2020, 2021]),
}
LTSS_YEARS = [2019, 2020, 2021, 2022, 2023]

CMS1915C_CSV = 'https://download.medicaid.gov/data/1915c-waiver-2020-2022-01162025.csv'
CMS1915C_API = 'https://data.medicaid.gov/api/1/datastore/query/4d4eaf55-33d3-4468-80b4-63553f4530ae/0'
MAJOR_ELIG_YEAR_API = 'https://data.medicaid.gov/api/1/datastore/query/bffd757a-3ae9-42fc-809a-820c2919496b/0'

NE_DDD_PDFS = {   # cache_name -> url   (dhhs.ne.gov /Reports: public, robots.txt allows; spaces percent-encoded)
    'ne_ddd_annual_fy2023.pdf': 'https://dhhs.ne.gov/Reports/DDD%20Annual%20Report%20-%20FY%202023.pdf',
    'ne_ddd_annual_fy2024.pdf': 'https://dhhs.ne.gov/Reports/DDD%20Annual%20Report%20FY24%20FINAL.pdf',
    'ne_ddd_annual_fy2025.pdf': 'https://dhhs.ne.gov/Reports/Division%20of%20Developmental%20Disabilities%20Annual%20Report%20-%202025.pdf',
    'ne_ddd_biennial_2021_22.pdf': 'https://dhhs.ne.gov/Reports/Developmental%20Disabilities%20Specialized%20Services%20Biennial%20Report%20-%202021-2022.pdf',
    'ne_ddd_biennial_2024.pdf': 'https://dhhs.ne.gov/Reports/Specialized%20Services%20for%20Persons%20with%20Developmental%20Disabilities%20Biennial%20Report%20-%202024.pdf',
    'ne_dd_waitlist_pres.pdf': 'https://dhhs.ne.gov/DD%20Documents/DD%20Waiting%20List%20Presentation.pdf',
}

# TAF LTSS race columns -> canonical slug (source labels are race alone non-Hispanic, Hispanic any race; AP I = Asian and Pacific Islander combined)
TAF_RACE = {
    'Asian and Pacific Islander, non-Hispanic': 'asian',
    'American Indian and Alaska Native, non-Hispanic': 'aian',
    'Black, non-Hispanic': 'black',
    'White, non-Hispanic': 'white',
    'Multiracial, non-Hispanic': 'multiracial',
    'Hispanic, any race': 'hispanic',
}
# short labels in B-tables ("% HCBS for Asian and Pacific Islander")
TAF_RACE_B = {'Asian and Pacific Islander': 'asian', 'American Indian and Alaska Native': 'aian', 'Black': 'black',
              'White': 'white', 'multiracial': 'multiracial', 'Hispanic': 'hispanic'}
# reader labels = the labels the sibling ACS files use (the results page maps them); the race basis (non-Hispanic race + Hispanic any race) is stated in the metadata
RACE_LABEL_NH = dict(dd.RACE_LABEL)


def num(v):
    """Parse a source cell into float/int; returns (value, flag). flag is the verbatim non-numeric token (e.g. 'DS', 'blank cell') else None."""
    if v is None:
        return None, 'blank'
    if isinstance(v, (int, float)):
        return v, None
    s = str(v).strip().replace(',', '')
    if s == '':
        return None, 'blank'
    if re.fullmatch(r'-?\d+(\.\d+)?', s):
        f = float(s)
        return (int(f) if f == int(f) and '.' not in s else f), None
    return None, str(v).strip()


def read_cached(name):
    return open(os.path.join(RAW, name), 'rb').read()
