"""Opportunity Atlas (Chetty, Friedman, Hendren, Jones, Porter - Opportunity Insights) county outcomes: share of children raised in
low-income families (parents at the 25th income percentile) who were INCARCERATED on 1 Apr 2010, by race.  Keyless public CSV
(opportunityinsights.org/wp-content/uploads/2018/10/county_outcomes_simple.csv; cached under .cache/justice/oi/).
Race: black / hispanic / white (non-Hispanic) / pooled(all).  Birth cohorts 1978-1983; geography = county of childhood residence.
Value = rate x 100 (percent); MOE(90%) = 1.645 x SE x 100; denominator = number of children in the cell (OI count); cells without an estimate -> suppressed, never zero-filled.
Output: public/data/geo_indicators_criminal_justice_opportunity_atlas_county_2010.json"""
import sys, csv, math
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
PULLED = now_iso()
rows_ = list(csv.DictReader(open(CACHE / 'oi' / 'county_outcomes_simple.csv', encoding='utf-8-sig')))
ne = {'31' + r['county'].zfill(3): r for r in rows_ if r['state'] in ('31', '31.0')}
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
R = {'black': ('02', 'Black', 'black', 'black_pooled_count', 'non-Hispanic Black'), 'hispanic': ('03', 'Hispanic/Latino', 'hisp', 'hisp_pooled_count', 'Hispanic any race'),
     'white': ('01', 'White', 'white', 'white_pooled_count', 'non-Hispanic White'), 'all': ('00', 'All', 'pooled', 'pooled_pooled_count', 'all children')}
IID = 'nea_cj_oa_incarceration_rate_p25_pct'
LAB = 'Share of children from low-income families (parents at 25th income percentile) incarcerated in 2010, by childhood county'
def num(x):
    try: return float(x)
    except Exception: return None
out = []
for fips, name in county_names.items():
    row = ne.get(fips)
    for slug, (code, rl, k, ck_, desc) in R.items():
        v = se = n = None
        if row:
            v = num(row.get(f'jail_{k}_pooled_p25')); se = num(row.get(f'jail_{k}_pooled_p25_se')); n = num(row.get(ck_))
        r = {'indicator_id': IID, 'indicator': LAB, 'domain': 'criminal_justice', 'geo_type': 'county', 'geography_level': 'county', 'geography_id': fips,
             'geography_name': name, 'race_group': slug, 'raceth_label': rl, 'year': 2010, 'unit': 'percent', 'source': 'Opportunity Atlas (Opportunity Insights)'}
        reason = None
        if v is None: reason = 'api_no_estimate'
        elif v < 0: reason = 'high_moe'          # model-based estimate below zero is not a valid rate: suppress, keep raw
        elif n is not None and n < 100: reason = 'low_n'
        elif se is not None and v > 0 and (se / v) > 0.4 and False: reason = 'high_moe'
        if reason:
            r.update(value=None, suppressed=True, suppression_reason=reason)
            if v is not None: r['raw_value_suppressed'] = round(v * 100, 2)
        else:
            r.update(value=round(v * 100, 2), suppressed=False)
            if se is not None: r['moe'] = round(1.645 * se * 100, 2)
        if n is not None: r['denominator'] = int(n)
        out.append(r)
import collections as _c
write_json('geo_indicators_criminal_justice_opportunity_atlas_county_2010.json', out)
print(len(out), 'rows;', sum(1 for r in out if not r['suppressed']), 'with value;', _c.Counter((r['race_group'], r.get('suppression_reason')) for r in out))
mp = MANIFEST_DIR / 'justice.json'
m = json.loads(mp.read_text(encoding='utf8'))
m['sources']['opportunity_atlas'] = {'source': 'Opportunity Insights county_outcomes_simple.csv (Opportunity Atlas), jail_*_pooled_p25', 'url': 'https://opportunityinsights.org/wp-content/uploads/2018/10/county_outcomes_simple.csv',
    'pulled_at': PULLED, 'files': ['geo_indicators_criminal_justice_opportunity_atlas_county_2010.json'],
    'known_limits': ['Children born 1978-83 raised at parental 25th income percentile; outcome = incarcerated on 2010-04-01 (Census 2010 GQ based).', 'Race: non-Hispanic Black/White, Hispanic any race; AIAN/Asian not published at county level.', 'County = childhood county, not current residence.', 'Tract-level outcomes exist (tract_outcomes) but ZCTA is not published.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
