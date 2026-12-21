"""Coverage matrix for every justice/civic/education/government id this pipeline owns: geography level x race x year, with the DENOMINATOR = the grid the source publishes.
Writes manifests/justice_coverage_matrix.csv / .md (label: argv[1], default 'now'). Also reports rows where race_group is 'other' with label Unknown."""
import sys, glob, os, re, csv, collections
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
tag = sys.argv[1] if len(sys.argv) > 1 else 'now'
xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
NG = {'state': 1, 'county': 93, 'place': len({r['geography_id'] for r in xw if r['geography_type'] == 'place'}), 'zcta': 587, 'tract': len({r['geography_id'] for r in xw if r['geography_type'] == 'tract'})}
NG['place'] = 593     # geo_place_bridge.json
RACES9 = {'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all'}
# what each source PUBLISHES: (levels, years, races)  -- per family regex on indicator_id
PUB = [
 (r'^nea_civ_limited_english', ['state', 'county', 'place', 'zcta', 'tract'], 'ACS5', {'all'}),
 (r'^nea_civ_(noncitizen|foreign_born|citizen_voting|veteran|lep)', ['state', 'county', 'place', 'zcta', 'tract'], 'ACS5', RACES9),
 (r'^nea_cj_gq_', ['state', 'county', 'place', 'zcta', 'tract'], 'DEC', RACES9),
 (r'^nea_civ_cps', ['state'], 'CPS', RACES9),
 (r'^nea_civ_eac', ['state', 'county'], 'EAC', {'all'}),
 (r'^nea_cj_fbi', ['state', 'county'], 'FBI', {'all', 'white', 'black', 'aian', 'asian', 'nhpi', 'other'}),
 (r'^nea_cj_bjs', ['state'], 'BJS', {'all', 'white', 'black', 'hispanic', 'aian', 'asian', 'nhpi', 'multiracial', 'other'}),
 (r'^nea_cj_oa', ['county'], 'OA', {'all', 'white', 'black', 'hispanic'}),
 (r'^nea_edu_scorecard', ['state', 'county'], 'SC', {'all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'}),
]
YEARS = {'ACS5': set(range(2015, 2025)), 'DEC': {2010, 2020}, 'CPS': set(range(2008, 2025, 2)), 'EAC': {2016, 2018, 2020, 2022, 2024}}
FILES = sorted(set(open(CACHE / 'my_files.txt').read().split()) | {os.path.basename(p) for p in glob.glob(str(OUT / 'geo_indicators_*.json')) if re.search(r'civic_(acs5|cps|eac)|criminal_justice_(fbi|census_gq|opportunity|bjs)|education_college_scorecard_20', os.path.basename(p))})
FILES = [f for f in FILES if 'institutions' not in f and (OUT / f).exists()]
cells = collections.defaultdict(lambda: {'rows': 0, 'value': 0, 'sup': collections.Counter(), 'years': set(), 'races': set(), 'geos': set(), 'files': set()})
unk = collections.Counter()
for f in FILES:
    for r in json.loads((OUT / f).read_text(encoding='utf8')):
        lv = r.get('geography_level') or r.get('geo_type'); k = (r['indicator_id'], lv)
        c = cells[k]; c['rows'] += 1; c['years'].add(int(str(r['year'])[:4])); c['races'].add(r.get('race_group', '?')); c['geos'].add(r['geography_id']); c['files'].add(f)
        if r.get('suppressed'): c['sup'][r.get('suppression_reason', '?')] += 1
        else: c['value'] += 1
        if r.get('race_group') == 'other' and r.get('raceth_label') == 'Unknown': unk[f] += 1
rows = []
for (iid, lv), c in sorted(cells.items()):
    pub = next((p for p in PUB if re.match(p[0], iid)), None)
    exp_years = YEARS.get(pub[2]) if pub else None
    nyears = len(c['years']); ex = None
    if pub:
        yrs = exp_years or c['years']
        if pub[2] == 'ACS5' and lv == 'place': yrs = c['years'] | set() and (YEARS['ACS5'])
        ex = NG.get(lv, len(c['geos'])) * len(yrs) * len(pub[3]) if lv in pub[1] else 0
    rows.append({'indicator_id': iid, 'level': lv, 'files': len(c['files']), 'years': f"{min(c['years'])}-{max(c['years'])} ({nyears})", 'races': ','.join(sorted(c['races'])), 'geos': len(c['geos']), 'rows': c['rows'], 'with_value': c['value'],
                 **{k: c['sup'].get(k, 0) for k in ('low_n', 'zero_population', 'api_no_estimate', 'high_moe', 'agency_not_reporting', 'low_coverage')}, 'source_grid_expected_cells': ex})
# missing LEVELS (source publishes them, we have none)
lev_have = collections.defaultdict(set)
for (iid, lv) in cells: lev_have[iid].add(lv)
missing_levels = []
for iid, have in sorted(lev_have.items()):
    pub = next((p for p in PUB if re.match(p[0], iid)), None)
    if pub: missing_levels += [(iid, lv) for lv in pub[1] if lv not in have]
with open(MANIFEST_DIR / f'justice_coverage_matrix_{tag}.csv', 'w', newline='', encoding='utf8') as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
ml = collections.defaultdict(list)
for iid, lv in missing_levels: ml[re.sub(r'_(count|per100k|pct|rate_per100k).*$', '', iid)].append(lv)
tot_rows = sum(r['rows'] for r in rows); tot_val = sum(r['with_value'] for r in rows)
md = [f'# Justice/civic coverage matrix ({tag})', f'files {len(FILES)}; indicator x level groups {len(rows)}; rows {tot_rows}; displayable values {tot_val}', '',
      '## Source-published levels with NO rows (missing levels)', *[f'- {k}: {sorted(set(v))}' for k, v in sorted(ml.items())], '',
      "## Rows with race_group 'other' + label 'Unknown'", *[f'- {f}: {n}' for f, n in sorted(unk.items())]]
(MANIFEST_DIR / f'justice_coverage_matrix_{tag}.md').write_text('\n'.join(md), encoding='utf8')
print('\n'.join(md)); print(len(rows), 'groups; csv written')
