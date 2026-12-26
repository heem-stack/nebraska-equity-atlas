"""Priority tiers with row counts per id (state, county, place, zcta, district, school) from the build ledger cells; estimated gz KB per shard = rows x ~8 bytes."""
import sys, os, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as CAT
TMP = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/stage')
cells = json.loads((TMP / 'ledger_cells.json').read_text(encoding='utf8'))
tier = {}
for s in CAT.SPECS:
    for k in (['cnt'] if s['has_cnt'] else []) + (['pct'] if s['has_pct'] else []):
        tier[CAT.iid_of(s, k)] = (s['tier'], s['mid'])
per = collections.defaultdict(lambda: collections.Counter())
for iid, lv, race, y, n, ns in cells:
    per[iid][lv] += n; per[iid]['n_' + lv + '_races'] += 0
out = {1: [], 2: [], 3: []}
for iid, (t, mid) in sorted(tier.items(), key=lambda kv: (kv[1][0], kv[0])):
    c = per[iid]; out[t].append({'id': iid, 'state': c['state'], 'county': c['county'], 'place': c['place'], 'zcta': c['zcta'], 'district': c['district'], 'school': c['school']})
summ = {}
for t, lst in out.items():
    tot = collections.Counter()
    for r in lst:
        for k in ('state', 'county', 'place', 'zcta', 'district', 'school'):
            tot[k] += r[k]
    summ[t] = {'ids': len(lst), **tot, 'gz_kb_per_state_shard': round(tot['state'] * 8 / 1024, 1), 'gz_kb_per_county_shard_avg': round(tot['county'] / 93 * 8 / 1024, 2),
               'gz_kb_per_place_shard_avg': round(tot['place'] / 272 * 8 / 1024, 2) if tot['place'] else 0, 'gz_kb_per_zcta_shard_avg': round(tot['zcta'] / 329 * 8 / 1024, 2) if tot['zcta'] else 0}
(TMP / 'tiers.json').write_text(json.dumps({'summary': summ, 'ids': out}, indent=1), encoding='utf8')
print(json.dumps(summ, indent=1))
