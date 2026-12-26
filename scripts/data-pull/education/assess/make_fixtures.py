"""Builds __tests__/fixtures/education-assess-pooling.json: raw school rows (n, low, high) for a handful of units plus the staged output cell, so the jest test can re-derive each staged cell
with a TypeScript reference implementation. Run: python -I make_fixtures.py"""
import importlib.util, json, os, random
HERE = os.path.dirname(os.path.abspath(__file__))
def _imp(n, f):
    s = importlib.util.spec_from_file_location(n, os.path.join(HERE, f)); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
E = _imp('edcommon', 'edcommon.py')
Y = 2017
raw = E.urban_json(f'schools/edfacts/assessments/{Y}/grade-99/race/')
dirs = {r['ncessch']: r for r in E.ccd_directory(Y)}
staged = {}
for f in os.listdir(E.DATA):
    if f.startswith('geo_indicators_education_assess_edfacts_assessments_county_') or f.startswith('geo_indicators_education_assess_edfacts_assessments_state_'):
        for r in json.load(open(os.path.join(E.DATA, f), encoding='utf-8')):
            if r['year'] == Y and r['indicator_id'] in ('nea_edu_edfacts_math_prof_pct', 'nea_edu_edfacts_math_tested_count'): staged[(r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'])] = r
random.seed(20261224)
cells = [k for k in staged if k[0] == 'nea_edu_edfacts_math_prof_pct' and k[1] == 'county']
pick = random.sample(cells, 14) + [k for k in cells if staged[k].get('suppression_reason') == 'range_wider_than_20_points'][:3] + [k for k in cells if staged[k].get('suppression_reason') == 'low_n'][:3] + [('nea_edu_edfacts_math_prof_pct', 'state', '31', 'all'), ('nea_edu_edfacts_math_prof_pct', 'state', '31', 'black')]
cases = []
for (iid, lvl, gid, race) in dict.fromkeys(pick):
    items = []
    for x in raw:
        rc = E.RACE.get(x['race'])
        if rc != race or x['race'] == 99 and race != 'all': continue
        rec = dirs.get(x['ncessch'])
        if not rec: continue
        if lvl == 'county' and str(rec.get('county_code')) != gid: continue
        items.append([x['math_test_num_valid'], x['math_test_pct_prof_low'], x['math_test_pct_prof_high']])
    r = staged[(iid, lvl, gid, race)]
    cases.append({'level': lvl, 'geography_id': gid, 'race': race, 'items': items, 'expected': {k: r.get(k) for k in ('value', 'range_low', 'range_high', 'denominator', 'suppressed', 'suppression_reason', 'value_is_midpoint')}})
json.dump({'year': Y, 'subject': 'math', 'cases': cases}, open(os.path.join(E.ROOT, '__tests__', 'fixtures', 'education-assess-pooling.json'), 'w'), indent=0)
print(len(cases), 'cases')
