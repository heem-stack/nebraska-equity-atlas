"""Package usda_lila_vintages: USDA ERS Food Access Research Atlas (FARA) 2010 / 2015 / 2019 vintages, LILA tracts (low income and low access at 1 mile urban / 10 miles rural, flag LILATracts_1And10),
population share living in LILA tracts, Nebraska state + 93 counties, by race group (2015, 2019; 2010 file carries total population only).
Usage: python -I lila_state_county.py <out_dir>. Inputs: lila_dl/ne_<year>_Food_Access_Research_Atlas.csv (extracted by lila_extract.py from the ERS downloads)."""
import csv, json, os, sys, collections
OUT = sys.argv[1]
D = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/lila_dl/'
ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
cw = {x['geography_id']: x['name'] for x in json.load(open(ROOT + '/public/data/geo_crosswalk.json', encoding='utf-8-sig')) if x['geography_type'] == 'county'}
LAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other'}
COLS = {'all': ('Pop2010', 'POP2010'), 'white': ('TractWhite',), 'black': ('TractBlack',), 'asian': ('TractAsian',), 'nhpi': ('TractNHOPI',), 'aian': ('TractAIAN',), 'multiracial': ('TractOMultir',), 'hispanic': ('TractHispanic',)}
URLS = {2010: 'https://www.ers.usda.gov/media/5624/2010-food-access-research-atlas-fara-data-and-documentation.zip', 2015: 'https://www.ers.usda.gov/media/5623/2015-food-access-research-atlas-fara-data-and-documentation.zip',
        2019: 'https://www.ers.usda.gov/media/5626/2019-large-retailer-access-map-lram-formerly-known-as-the-food-access-research-atlas-fara-data.xlsx'}
def f(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.0
out = []
for y in (2019, 2015, 2010):
    rows = list(csv.DictReader(open(D + f'ne_{y}_Food_Access_Research_Atlas.csv', encoding='utf-8')))
    assert len(rows) == 532
    for slug, cands in COLS.items():
        col = next((c for c in cands if c in rows[0]), None)
        if col is None: continue
        groups = {'31': rows}
        for r in rows: groups.setdefault(r['CensusTract'][:5], []).append(r)
        for gid, rs in sorted(groups.items()):
            den = sum(f(r[col]) for r in rs); num = sum(f(r[col]) for r in rs if r['LILATracts_1And10'] == '1')
            lvl = 'state' if gid == '31' else 'county'
            if lvl == 'county' and gid not in cw: continue
            sup = den <= 0
            flag = [f'fara_{y}_vintage', 'lila_1mi_urban_10mi_rural_LILATracts_1And10', 'tract_2010_census_boundaries_and_2010_census_population']
            if not sup and den < 100: flag.append('denominator_under_100_persons')
            out.append({'indicator_id': 'health.usda_lila_black_share', 'indicator': 'Share of Nebraska population living in Low-Income Low-Access food tracts', 'domain': 'health',
                        'geography_level': lvl, 'geography_id': gid, 'geography_name': 'Nebraska' if lvl == 'state' else cw[gid], 'race_group': slug, 'raceth_label': LAB[slug], 'year': y, 'period': str(y),
                        'value': None if sup else round(100 * num / den, 4), 'unit': 'percent_0_100', 'numerator': None if sup else int(num), 'denominator': int(den), 'moe': None,
                        'suppressed': sup, 'suppression_reason': 'no_population' if sup else None, 'quality_flag': ';'.join(flag),
                        'source': 'USDA ERS Food Access Research Atlas (FARA), tract file, ' + str(y) + ' vintage', 'vintage': f'FARA {y}; tracts and population per 2010 Census; race columns are Census 2010 race of tract population (Hispanic is an overlapping ethnicity group)' if y != 2010 else 'FARA 2010; total population only (no race columns in the 2010 file)',
                        'pulled_by': 'stat-apidata-fixdata', 'source_url': URLS[y], 'action': 'replace' if (y == 2019 and slug == 'white' and lvl == 'state') else 'add'})
keys = {(r['geography_level'], r['geography_id'], r['race_group'], r['year']) for r in out}; assert len(keys) == len(out)
out.sort(key=lambda r: (-r['year'], r['geography_level'] != 'state', r['geography_id'], r['race_group']))
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(OUT + '/rows.json', 'w'), indent=1)
st = collections.Counter((r['year'], r['geography_level']) for r in out)
stt = [r for r in out if r['geography_level'] == 'state']
res = {'rows': len(out), 'by_year_level': {f'{k[0]}|{k[1]}': v for k, v in st.items()}, 'suppressed': sum(1 for r in out if r['suppressed']), 'state_rows': [(r['year'], r['race_group'], r['value'], r['numerator'], r['denominator']) for r in stt]}
json.dump(res, open(OUT + '/_stats.json', 'w'), indent=1); print(json.dumps(res)[:1800])
