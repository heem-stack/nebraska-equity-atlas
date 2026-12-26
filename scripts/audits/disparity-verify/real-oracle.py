"""
Independent recomputation of the disparity statistics on REAL served cells (session stat-disparity, 2026-12-24).

Samples (group, 'all') or (black, white) pairs that both carry a published, non-suppressed value and a margin of error from the served shards
(state, a sample of counties and ZIPs), for registry indicators with a direction, and recomputes with numpy/scipy (NOT the TypeScript):
  RR (direction-aware), RD, SE(ln RR) = sqrt((moe_g/1.645/g)^2 + (moe_r/1.645/r)^2), 95% CI of RR, two-sided p, then BH-FDR over the sample.
Writes __tests__/fixtures/disparity-real-oracle.json; __tests__/disparity-real-oracle.test.ts asserts lib/disparity-stats equals it to 1e-9.
Use --prefix cancer.,nea_vital_ to restrict to new families after they are integrated into the shards (default: every directional id).
Run:  py -3 -I scripts/audits/disparity-verify/real-oracle.py [--prefix a,b] [--max 400]
"""
import glob, hashlib, json, math, os, random, sys, time
try:
    import orjson
    _loads = orjson.loads
except ImportError:  # pragma: no cover
    _loads = json.loads
try:
    import psutil
except ImportError:  # pragma: no cover
    psutil = None
T0 = time.time()
from scipy.stats import norm
from statsmodels.stats.multitest import multipletests

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
args = sys.argv[1:]
prefixes = [p for p in (args[args.index('--prefix') + 1].split(',') if '--prefix' in args else []) if p]
MAX = int(args[args.index('--max') + 1]) if '--max' in args else 400
Z95 = float(norm.ppf(0.975))
registry = json.load(open(os.path.join(DATA, 'indicator_registry.json'), encoding='utf-8'))['indicators']
rng = random.Random(20261224)

def shard_files():
    out = glob.glob(os.path.join(DATA, 'geo_shards', 'state', '*.json'))
    for lvl, n in (('county', 40), ('zcta', 40), ('place', 20)):
        fs = sorted(glob.glob(os.path.join(DATA, 'geo_shards', lvl, '*.json'))); rng.shuffle(fs); out += fs[:n]
    return out

pairs = []
for fp in shard_files():
    s = _loads(open(fp, 'rb').read())  # streamed shard by shard; only the reduced cells are kept
    cells = {}
    for r in s['rows']:
        i, ri, y, v, sup, mi = r[:6]
        ex = r[6] if len(r) > 6 and isinstance(r[6], dict) else {}
        moe = ex.get('moe')
        if sup > 0 or not isinstance(v, (int, float)) or not isinstance(moe, (int, float)) or not moe > 0: continue
        iid = s['ind'][i][0]
        m = registry.get(iid)
        if not m or m.get('direction') not in ('higher_better', 'lower_better') or not m.get('comparableAcrossRaces'): continue
        if prefixes and not any(iid.startswith(p) for p in prefixes): continue
        cells.setdefault((iid, mi, y), {})[s['race'][ri][0]] = (v, moe)
    for (iid, mi, y), d in cells.items():
        ref = 'all' if 'all' in d else ('white' if 'white' in d else None)
        if not ref: continue
        for race in d:
            if race == ref or race in ('people_of_color', 'unknown', 'ne_state_avg'): continue
            (g, mg), (r_, mr) = d[race], d[ref]
            if not (g > 0 and r_ > 0): continue
            pairs.append(dict(id=iid, level=s['level'], geo=s['id'], year=y, race=race, ref=ref, direction=registry[iid]['direction'], g=g, r=r_, mg=mg, mr=mr))
rng.shuffle(pairs)
pairs = pairs[:MAX]
for p in pairs:
    rr = p['g'] / p['r'] if p['direction'] == 'lower_better' else p['r'] / p['g']
    se = math.sqrt((p['mg'] / 1.645 / p['g']) ** 2 + (p['mr'] / 1.645 / p['r']) ** 2)
    ln = math.log(rr)
    p.update(rr=rr, rd=p['g'] - p['r'], se=se, lo=math.exp(ln - Z95 * se), hi=math.exp(ln + Z95 * se), z=ln / se, p_raw=float(2 * norm.sf(abs(ln / se))))
if pairs:
    rej, adj, _, _ = multipletests([p['p_raw'] for p in pairs], alpha=0.05, method='fdr_bh')
    for p, a, rj in zip(pairs, adj, rej): p['p_adj'] = float(a); p['sig'] = bool(rj)
out = os.path.join(ROOT, '__tests__', 'fixtures', 'disparity-real-oracle.json')
payload = json.dumps(dict(prefixes=prefixes, n=len(pairs), ids=len({p['id'] for p in pairs}), pairs=pairs), separators=(',', ':'))
# incremental: an unchanged fixture is not rewritten; otherwise write to a temp file and rename (protocol rules 4 and 5)
if not (os.path.exists(out) and open(out, encoding='utf-8').read() == payload):
    tmp = out + '.tmp'; open(tmp, 'w', encoding='utf-8').write(payload)
    for k in range(5):
        try: os.replace(tmp, out); break
        except OSError: time.sleep(2)
else:
    print('fixture unchanged')
print('pairs', len(pairs), 'indicators', len({p['id'] for p in pairs}), 'levels', sorted({p['level'] for p in pairs}))
rss = round(psutil.Process().memory_info().peak_wset / 1e6) if psutil and hasattr(psutil.Process().memory_info(), 'peak_wset') else None
print(f'time {time.time() - T0:.1f}s | peak RSS {rss} MB')
