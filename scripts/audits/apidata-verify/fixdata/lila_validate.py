"""Validate usda_lila_vintages with pandas (independent of the csv-module generator): 24 sampled rows recomputed; served-value reproduction."""
import json, random, sys, pandas as pd
OUT = sys.argv[1]; D = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/lila_dl/'
rows = json.load(open(OUT + '/rows.json'))
COL = {'all': ['Pop2010', 'POP2010'], 'white': ['TractWhite'], 'black': ['TractBlack'], 'asian': ['TractAsian'], 'nhpi': ['TractNHOPI'], 'aian': ['TractAIAN'], 'multiracial': ['TractOMultir'], 'hispanic': ['TractHispanic']}
dfs = {}
for y in (2010, 2015, 2019):
    d = pd.read_csv(D + f'ne_{y}_Food_Access_Research_Atlas.csv', dtype={'CensusTract': str}); dfs[y] = d
random.seed(7); samp = random.sample([r for r in rows if not r['suppressed']], 24); ok = 0; bad = []
for r in samp:
    d = dfs[r['year']]; col = next(c for c in COL[r['race_group']] if c in d.columns)
    sub = d if r['geography_level'] == 'state' else d[d['CensusTract'].str[:5] == r['geography_id']]
    den = sub[col].astype(float).sum(); num = sub.loc[sub['LILATracts_1And10'] == 1, col].astype(float).sum()
    v = round(100 * num / den, 4)
    if abs(v - r['value']) < 1e-9 and int(num) == r['numerator'] and int(den) == r['denominator']: ok += 1
    else: bad.append((r['year'], r['geography_id'], r['race_group'], r['value'], v))
served_black = 14.39705616215238; served_white_mislabeled = 10.960932268398947
b = dfs[2019]; sb = 100 * b.loc[b['LILATracts_1And10'] == 1, 'TractBlack'].sum() / b['TractBlack'].sum(); sa = 100 * b.loc[b['LILATracts_1And10'] == 1, 'Pop2010'].sum() / b['Pop2010'].sum()
res = {'sampled': len(samp), 'match': ok, 'bad': bad, 'served_black_2019_reproduced': bool(abs(sb - served_black) < 1e-9), 'served_white_2019_equals_TOTAL_pop_share': bool(abs(sa - served_white_mislabeled) < 1e-9), 'true_white_share_2019': round(100 * b.loc[b['LILATracts_1And10'] == 1, 'TractWhite'].sum() / b['TractWhite'].sum(), 4), 'lila_tracts_2019': int((b['LILATracts_1And10'] == 1).sum())}
json.dump(res, open(OUT + '/_validation.json', 'w'), indent=1); print(json.dumps(res))
