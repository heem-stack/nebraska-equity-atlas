"""College Scorecard (api.data.gov/ed/collegescorecard/v1) - Nebraska institutions: 6-yr (150%) completion by race, cohort sizes, earnings, debt.

Race-specific fields exist ONLY for completion rate (+ cohort size) and enrollment composition.  Median earnings, median debt and
net price are published for all students only (no race cut) - they are emitted with race_group 'all'.
Race mapping (IPEDS categories, Hispanic separate): white/black/asian/aian/nhpi are NON-Hispanic single-race; hispanic = any race;
2ormore -> multiracial.  Nonresident alien and race-unknown are not emitted.
Aggregation: county/state completion = cohort-weighted mean of institution rates.  Cells with cohort < 30 are suppressed.
County of each institution comes from the Census geocoder (lat/lon, no key).
Output: public/data/geo_indicators_education_college_scorecard_2012_2023.json  (+ cache of raw responses)
"""
import sys, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

dk = key('DATA_GOV_API_KEY')
U = 'https://api.data.gov/ed/collegescorecard/v1/schools.json'
YEARS = list(range(2012, 2024))
RACES = {'white': 'white', 'black': 'black', 'hispanic': 'hispanic', 'asian': 'asian', 'aian': 'aian', 'nhpi': 'nhpi', '2ormore': 'multiracial'}
RLAB = {'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'),
        'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'all': ('00', 'All')}
SRC = 'US Dept of Education College Scorecard (api.data.gov/ed/collegescorecard/v1)'
PULLED = now_iso()

def fields(prefix):
    f = []
    for k in RACES:
        f += [f'{prefix}.completion.completion_rate_4yr_150_{k}', f'{prefix}.completion.completion_cohort_4yr_150_{k}',
              f'{prefix}.completion.completion_rate_less_than_4yr_150_{k}', f'{prefix}.completion.completion_cohort_less_than_4yr_150_{k}']
    f += [f'{prefix}.completion.completion_rate_4yr_150nt', f'{prefix}.completion.completion_cohort_4yr_150nt',
          f'{prefix}.earnings.10_yrs_after_entry.median', f'{prefix}.earnings.6_yrs_after_entry.median',
          f'{prefix}.aid.median_debt.completers.overall', f'{prefix}.cost.avg_net_price.overall', f'{prefix}.student.size']
    return f

base = ['id', 'school.name', 'school.city', 'school.zip', 'school.ownership', 'school.degrees_awarded.predominant', 'location.lat', 'location.lon']
schools = {}
raw = {}
for y in YEARS:
    d = get(U, params={'school.state': 'NE', 'per_page': 100, 'fields': ','.join(base + fields(str(y)))}, secret_param=('api_key', dk), timeout=120)
    raw[y] = d['results']
    for r in d['results']:
        schools[r['id']] = {'name': r['school.name'], 'city': r['school.city'], 'zip': r['school.zip'], 'ownership': r['school.ownership'],
                            'lat': r['location.lat'], 'lon': r['location.lon']}
    print(y, len(d['results']), 'total', d['metadata']['total'], flush=True)

# county via Census geocoder
for uid, s in schools.items():
    s['county'] = None
    if s['lat'] is None: continue
    try:
        g = get('https://geocoding.geo.census.gov/geocoder/geographies/coordinates',
                params={'x': s['lon'], 'y': s['lat'], 'benchmark': 'Public_AR_Current', 'vintage': 'Current_Current', 'layers': 'Counties', 'format': 'json'}, timeout=60)
        c = g['result']['geographies']['Counties'][0]
        s['county'] = c['STATE'] + c['COUNTY']; s['county_name'] = c['NAME']
    except Exception as e:
        print('geocode fail', uid, s['name'], str(e)[:80])
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')

rows = []
def mk(ind, lab, gt, gid, gname, race, y, val, unit, meas, num=None, den=None, sup=False, flag=None, extra=None, level=None):
    code, rl = RLAB[race]
    r = {'indicator_id': ind, 'indicator': lab, 'domain': 'education', 'geo_type': gt, 'geography_level': gt, 'geography_id': gid, 'geo_code_long': gid, 'geography_name': gname, 'GEO_NAME': gname,
         'race_group': race, 'raceth': code, 'raceth_label': rl,
         'race_definition': ('white_alone_not_hispanic' if race == 'white' else 'hispanic_any_race' if race == 'hispanic' else 'all_students' if race == 'all' else f'{race}_alone_not_hispanic' if race != 'multiracial' else 'two_or_more_races_not_hispanic'),
         'year': y, 'period': str(y), 'value': None if (sup or val is None) else val, 'unit': unit, 'measure': meas, 'numerator': num, 'denominator': den, 'moe': None,
         'suppressed': bool(sup or val is None), 'quality_flag': flag, 'source': SRC, 'vintage': str(y), 'pulled_at': PULLED, 'pulled_by': 'data-gap-justice'}
    if extra: r.update(extra)
    return r

agg_county = collections.defaultdict(lambda: [0.0, 0])   # (ind, level, gid, race, y) -> [sum rate*cohort, sum cohort]
for y, res in raw.items():
    for r in res:
        uid = str(r['id']); s = schools[r['id']]; p = str(y)
        ex = {'county_fips': s['county'], 'institution_ownership': s['ownership'], 'city': s['city'], 'zip': s['zip']}
        for lvl, lt in [('4yr', ''), ('less_than_4yr', 'less_than_')]:
            for k, slug in list(RACES.items()) + [('nt', 'all')]:
                if k == 'nt' and lvl != '4yr': continue
                rate = r.get(f'{p}.completion.completion_rate_{lt}4yr_150_{k}' if lvl == '4yr' and k != 'nt' else
                             (f'{p}.completion.completion_rate_4yr_150nt' if k == 'nt' else f'{p}.completion.completion_rate_less_than_4yr_150_{k}'))
                coh = r.get(f'{p}.completion.completion_cohort_{lt}4yr_150_{k}' if lvl == '4yr' and k != 'nt' else
                            (f'{p}.completion.completion_cohort_4yr_150nt' if k == 'nt' else f'{p}.completion.completion_cohort_less_than_4yr_150_{k}'))
                if rate is None or coh is None: continue
                ind = f'nea_edu_scorecard_completion_rate_{lvl}_pct'
                sup = coh < 30
                rows.append(mk(ind, f'{"Four-year" if lvl == "4yr" else "Less-than-four-year"} institutions: 150%-time completion rate', 'institution', uid, s['name'], slug, y, round(rate * 100, 1),
                               'percent', f'completion_rate_{lvl}_150', num=round(rate * coh), den=coh, sup=sup, flag='cohort_lt30_suppressed' if sup else None, extra=ex))
                if not sup and s['county']:
                    for lv, gid in (('county', s['county']), ('state', '31')):
                        a = agg_county[(ind, lv, gid, slug, y)]; a[0] += rate * coh; a[1] += coh
        # overall (all-student) earnings / debt / net price: institution level, race 'all'
        for fld, ind, lab, meas in [('earnings.10_yrs_after_entry.median', 'nea_edu_scorecard_median_earnings_10yr_usd', 'Median earnings 10 years after entry (USD)', 'median_earnings_10yr_usd'),
                                    ('earnings.6_yrs_after_entry.median', 'nea_edu_scorecard_median_earnings_6yr_usd', 'Median earnings 6 years after entry (USD)', 'median_earnings_6yr_usd'),
                                    ('aid.median_debt.completers.overall', 'nea_edu_scorecard_median_debt_completers_usd', 'Median debt of completers (USD)', 'median_debt_completers_usd'),
                                    ('cost.avg_net_price.overall', 'nea_edu_scorecard_avg_net_price_usd', 'Average net price (USD)', 'avg_net_price_usd')]:
            v = r.get(f'{p}.{fld}')
            if v is not None:
                rows.append(mk(ind, lab, 'institution', uid, s['name'], 'all', y, v, 'usd', meas, flag='all_students_only_no_race_breakdown_published', extra=ex))
for (ind, lv, gid, slug, y), (sw, sc) in agg_county.items():
    if not sc: continue
    nm = 'Nebraska' if lv == 'state' else county_names.get(gid, gid)
    sup = sc < 30
    rows.append(mk(ind + '_cohort_weighted', 'Completion rate (cohort-weighted across institutions located in the geography)', lv, gid, nm, slug, y, round(sw / sc * 100, 1), 'percent',
                   'completion_rate_150_cohort_weighted', num=round(sw), den=sc, sup=sup, flag=('cohort_lt30_suppressed' if sup else 'institutions_located_in_geography_not_residents')))
# de-dup rule + plausibility gates
c = collections.Counter((r['indicator_id'], r['geo_type'], r['geography_id'], r['race_group'], r['year']) for r in rows)
dups = [k for k, v in c.items() if v > 1]; assert not dups, dups[:5]
bad = [r for r in rows if r['unit'] == 'percent' and r['value'] is not None and not 0 <= r['value'] <= 100]; assert not bad, bad[:2]
inst = [r for r in rows if r['geo_type'] == 'institution']
roll = [r for r in rows if r['geo_type'] != 'institution']
# registered file = state + county rollups of completion by race; institution-level rows go to a separate, UNREGISTERED reference file
write_json('geo_indicators_education_college_scorecard_2012_2023.json', roll)
write_json('geo_indicators_education_college_scorecard_institutions_2012_2023.json', inst)
print('rollup rows', len(roll), 'institution rows', len(inst))
print('institutions', len(schools), 'with county', sum(1 for s in schools.values() if s['county']))
print(collections.Counter((r['indicator_id'], r['geo_type']) for r in rows))
update_manifest('college_scorecard', {'source': SRC, 'years': [YEARS[0], YEARS[-1]], 'pulled_at': PULLED,
                                      'note': 'completion & cohort by race (IPEDS categories); earnings/debt/net price all-students only; institutions in NE only (current operating list)'})
