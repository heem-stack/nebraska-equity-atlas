"""Rural/local gap list (Rule 8d): for anchor ids and each non-metro county (omb2023 != metro in geo_rural_classification.json), which race groups have no row, a suppressed (low_n) row or a usable row.
Writes fix-reports/coverage-gaps-education-crdc-rural.csv.  Also summarises place and ZIP coverage."""
import sys, os, json, csv, collections, glob
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / 'public' / 'data'
F = Path('C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports')
rc = json.loads((DATA / 'geo_rural_classification.json').read_text(encoding='utf-8-sig'))
cty = {k: v for k, v in rc['counties'].items()}
ANCHORS = [('nea_edu_crdc_chronic_absent_pct', 2018), ('nea_edu_crdc_ap_any_pct', 2024), ('nea_edu_crdc_idea_enrolled_pct', 2024), ('nea_edu_crdc_satact_tested_pct', 2024), ('nea_edu_crdc_restraint_physical_pct', 2024)]
RACES = ['black', 'hispanic', 'aian', 'asian', 'nhpi', 'multiracial', 'white']
idx = {}
for f in glob.glob(str(DATA / 'geo_indicators_education_crdc_ext_t1_statecounty_*.json')):
    for r in json.loads(Path(f).read_text(encoding='utf8')):
        if r['geography_level'] == 'county' and r['indicator_id'].endswith('_pct'):
            idx[(r['indicator_id'], r['year'], r['geography_id'], r['race_group'])] = r
rows = []; summ = collections.Counter()
for iid, y in ANCHORS:
    for gid, c in sorted(cty.items()):
        if c.get('omb2023') == 'metro':
            continue
        for race in RACES:
            r = idx.get((iid, y, gid, race))
            if r is None:
                st, why = 'no_row', 'no school in the county reports a valid value for this race (no enrolled students of the race, or a CRDC reserve code)'
            elif r.get('suppressed'):
                st, why = 'low_n_suppressed', f"denominator {r.get('denominator')} < 100 enrolled students of the race in the county's schools"
            else:
                st, why = 'usable', ''
            summ[(iid, race, st)] += 1
            if st != 'usable':
                rows.append([iid, y, 'county', gid, c['name'], c.get('rucc2023'), c.get('omb2023'), race, st, why])
with open(F / 'coverage-gaps-education-crdc-rural.csv', 'w', newline='', encoding='utf8') as f:
    w = csv.writer(f); w.writerow(['indicator_id', 'year', 'geography_level', 'geography_id', 'name', 'rucc2023', 'omb2023', 'race_group', 'status', 'reason']); w.writerows(rows)
print(len(rows), 'gap rows; counties nonmetro', sum(1 for c in cty.values() if c.get('omb2023') != 'metro'))
for k, v in sorted(summ.items()): print(k, v)
