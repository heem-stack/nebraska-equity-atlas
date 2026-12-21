"""ZCTA x race x indicator coverage matrix for the justice/civic ZCTA files -> manifests/justice_zcta_coverage.csv + .md.
Cell = status of each of the 587 Nebraska ZCTAs for (indicator, race, year): value | suppressed(reason) | MISSING (should be 0: grid is complete)."""
import sys, glob, os, collections, csv
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
Z = {r['geography_id'] for r in xw if r['geography_type'] == 'zcta'}
agg = collections.defaultdict(collections.Counter); seen = collections.defaultdict(set)
for p in sorted(glob.glob(str(OUT / 'geo_indicators_*zcta*.json'))):
    if not os.path.basename(p).startswith(('geo_indicators_civic_acs5_zcta', 'geo_indicators_criminal_justice_census_gq_zcta')): continue
    for r in json.loads(Path(p).read_text(encoding='utf8')):
        k = (r['indicator_id'], r['race_group'], r['year'])
        agg[k]['value' if not r['suppressed'] else 'suppressed:' + r.get('suppression_reason', '?')] += 1; seen[k].add(r['geography_id'])
rows = []
for k, c in sorted(agg.items()):
    missing = len(Z - seen[k]); extra = len(seen[k] - Z)
    rows.append({'indicator_id': k[0], 'race_group': k[1], 'year': k[2], 'zctas_expected': len(Z), 'with_value': c.get('value', 0),
                 **{r_: c.get('suppressed:' + r_, 0) for r_ in ('low_n', 'zero_population', 'api_no_estimate', 'high_moe')}, 'missing_cells': missing, 'orphans': extra})
with open(MANIFEST_DIR / 'justice_zcta_coverage.csv', 'w', newline='', encoding='utf8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
tot = sum(r['zctas_expected'] for r in rows); wv = sum(r['with_value'] for r in rows)
# summary by indicator x race (all years)
s = collections.defaultdict(lambda: [0, 0])
for r in rows: s[(r['indicator_id'], r['race_group'])][0] += r['with_value']; s[(r['indicator_id'], r['race_group'])][1] += r['zctas_expected']
md = [f'# Justice/civic ZCTA coverage (587 NE ZCTAs; complete grid)\n', f'cells {tot}, with a displayable value {wv} ({wv / tot:.1%}), missing cells {sum(r["missing_cells"] for r in rows)}, orphan ids {sum(r["orphans"] for r in rows)}\n',
      '| indicator | ' + ' | '.join(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all']) + ' |', '|---|' + '---|' * 9]
for iid in sorted({k[0] for k in s}):
    md.append(f'| {iid} | ' + ' | '.join((f'{s[(iid, rc)][0] / s[(iid, rc)][1]:.0%}' if s.get((iid, rc)) and s[(iid, rc)][1] else '-') for rc in ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all']) + ' |')
(MANIFEST_DIR / 'justice_zcta_coverage.md').write_text('\n'.join(md), encoding='utf8')
print('\n'.join(md)); print('missing', sum(r['missing_cells'] for r in rows))
