"""Builds __tests__/fixtures/workforce-jobs-lehd-known-cells.json: ~70 state-level cells whose staged value was RE-DERIVED from the public LEHD files by the
independent harness (QWI: CSV release files; LODES: raw LODES8 block files via csv; J2J: j2j_ne_all.csv.gz). Seeded; only state files (< 3 MB)."""
import glob, json, os, random, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import verify_qwi as VQ
import verify_lodes as VL

rnd = random.Random(20261224)
out = []
qrows = []
for f in sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_qwi_*_state_*.json'))):
    rows = [r for r in json.load(open(f, encoding='utf-8')) if r['value'] is not None]
    for r in rnd.sample(rows, min(len(rows), 4)):
        qrows.append((os.path.basename(f), r))
got = VQ.scan(None, VQ.need_for([r for _, r in qrows]))
for fn, r in qrows:
    v, st = VQ.expected(r, got)
    if v is not None and abs(v - r['value']) <= 0.011:
        out.append({'file': fn, 'indicator_id': r['indicator_id'], 'geography_id': r['geography_id'], 'race_group': r['race_group'], 'year': r['year'], 'measure': r.get('measure'), 'value': r['value'], 'source': 'LEHD QWI CSV R2026Q4'})
lrows = []
for f in sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_lodes_*_state_*.json'))):
    rows = [r for r in json.load(open(f, encoding='utf-8')) if r['value'] is not None]
    for r in rnd.sample(rows, min(len(rows), 3)):
        lrows.append((os.path.basename(f), r))
xw = VL.load_xwalk()
rec = VL.recompute([(r, VL.spec(r)) for _, r in lrows], xw)
for fn, r in lrows:
    if abs(rec[id(r)] - r['value']) <= 0.5:
        out.append({'file': fn, 'indicator_id': r['indicator_id'], 'geography_id': r['geography_id'], 'race_group': r['race_group'], 'year': r['year'], 'measure': r.get('measure'), 'value': r['value'], 'source': 'LODES8 raw block files'})
j = [r for r in json.load(open(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_j2j_state_2010_2025.json'), encoding='utf-8')) if r['value'] is not None]
for r in rnd.sample(j, 8):
    out.append({'file': 'geo_indicators_workforce_lehd_j2j_state_2010_2025.json', 'indicator_id': r['indicator_id'], 'geography_id': r['geography_id'], 'race_group': r['race_group'], 'year': r['year'], 'measure': r.get('measure'), 'value': r['value'], 'source': 'LEHD j2j_ne_all.csv.gz'})
for o in out:
    if o['measure'] is None: o.pop('measure')
dest = os.path.join(C.ROOT, '__tests__', 'fixtures', 'workforce-jobs-lehd-known-cells.json')
C.write_json(dest, out)
print(len(out), 'cells ->', dest)
