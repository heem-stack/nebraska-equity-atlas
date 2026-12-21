"""Classify data-integrity's open place/tract cells for acs5_b08201_one_person_no_vehicle_pct (B08201: their universe B08201_001E = all households >= 100;
ours = one-person households B08201_002E). Cache-only (engine output goes to proof/, never out/ -> assemble.py cannot ingest it); writes nothing to public/data.
Optional --emit: write the explicit suppressed rows into .cache/health_social_infra/staged_b08201/ (to be copied into public/data only when wiring clears it)."""
import collections, json, os, sys
os.environ['KEEP_SUPP'] = '1'
sys.path.insert(0, os.path.dirname(__file__))
import _common as c, acs_engine as eng, specs, assemble as A
PROOF = os.path.join(c.CACHE, 'proof'); os.makedirs(PROOF, exist_ok=True); eng.OUT_CACHE = PROOF
IID = 'acs5_b08201_one_person_no_vehicle_pct'; YEARS = list(range(2015, 2025)); GEOS = ['place', 'tract']
sp = dict(specs.SPECS['b08201']); sp['indicators'] = [i for i in sp['indicators'] if i['id'] == IID]; sp['name'] = 'b08201_one_person_only'
out = eng.run(sp, YEARS, GEOS)
own = {(r['geography_level'], r['year'], r['geography_id']): r for r in out['rows']}
tot = {}
for lvl in GEOS:
    for yr in YEARS:
        d = c.acs(yr, ['B08201_001E'], lvl)
        tot[(lvl, yr)] = {g: c.num(v.get('B08201_001E')) for g, v in d.items()}
cls = collections.defaultdict(collections.Counter); emit = []; bridge = A.place_bridge()
for (lvl, yr), m in tot.items():
    for g, u in m.items():
        if u is None or u < 100: continue
        r = own.get((lvl, yr, g))
        st = 'no_row_from_engine' if r is None else ('served_value' if not r['suppressed'] else r['suppression_reason'])
        cls[lvl][st] += 1
        if r is not None and r['suppressed']:
            row = A.shape(r, lvl, bridge)
            if row: emit.append(row)
for lvl, cn in cls.items(): print(lvl, sum(cn.values()), dict(cn))
print('rows to emit', len(emit))
if '--emit' in sys.argv:
    d = os.path.join(c.CACHE, 'staged_b08201'); os.makedirs(d, exist_ok=True)
    for lvl in GEOS:
        rows = sorted([x for x in emit if x['geography_level'] == lvl], key=lambda r: (r['year'], r['geography_id']))
        p = os.path.join(d, f'geo_indicators_infrastructure_acs5_{lvl}_suppressed_2015_2024.json'); c.atomic_write_text(p, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
        print(p, len(rows), os.path.getsize(p))
