"""
Independent oracle for the Nebraska Equity Atlas disparity statistics (session stat-disparity).

Re-derives every formula from first principles with numpy/scipy/statsmodels (NOT by porting the TypeScript) and writes
__tests__/fixtures/disparity-oracle.json. The jest suite __tests__/disparity-oracle.test.ts asserts the TypeScript
equals this oracle to 1e-9.

Run:  py -3 -I scripts/audits/disparity-verify/oracle.py
No API keys, no network.
"""
import json, math, os, random
import numpy as np
from scipy.stats import norm
from statsmodels.stats.multitest import multipletests
from statsmodels.stats.proportion import proportion_confint
from statsmodels.stats.contingency_tables import Table2x2

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', '..', '__tests__', 'fixtures', 'disparity-oracle.json')
Z95 = float(norm.ppf(0.975))      # 1.959963984540054
ACS_MOE_Z = 1.645                 # Census: published MOE = 1.645 x SE (90 percent)
RATE_UNITS = {'percent_0_100', 'proportion', 'rate_per_100k', 'rate_per_1k', 'rate_per_10k', 'rate'}
COMPLEMENT_UNITS = {'percent_0_100', 'proportion'}

def enc(x):
    if x is None: return None
    if isinstance(x, float) and math.isinf(x): return 'Infinity' if x > 0 else '-Infinity'
    return x

def ratio(g, r, direction):
    """direction-aware rate ratio: > 1 always means the group is worse off. Negative inputs are not ratio-scale."""
    if g is None or r is None or g < 0 or r < 0: return None
    if r == 0: return None          # a zero reference is a data gap, no ratio in any direction
    if direction == 'higher_better':
        return float('inf') if g == 0 else r / g
    return g / r

def par_pct(g, r, share, direction, unit):
    """Levin PAR% of the group vs everyone else, from first principles:
    r_all = s*r_group + (1-s)*r_rest  ->  PAR = (r_all - r_rest) / r_all.
    higher_better percent/proportion: use the complement (the adverse outcome) so the quantity is a real risk."""
    if g is None or r is None or share is None or unit not in RATE_UNITS: return None
    if not (0 < share < 1): return None
    if direction == 'neutral': return None
    if direction == 'higher_better':
        if unit not in COMPLEMENT_UNITS: return None
        top = 100.0 if unit == 'percent_0_100' else 1.0
        g, r = top - g, top - r
    if g < 0 or r <= 0: return None
    rest = (r - share * g) / (1 - share)
    if rest < 0: return None
    par = (r - rest) / r * 100.0
    # cross-check against Levin's textbook form with RR = group / rest
    if rest > 0:
        rr = g / rest
        levin = share * (rr - 1) / (share * (rr - 1) + 1) * 100.0
        assert abs(levin - par) < 1e-9 * max(1.0, abs(par)), (levin, par)
    return par if par > 0 else None

def ln_rr_stats(g, r, direction, se_g=None, se_r=None, n_g=None, n_r=None):
    rr = ratio(g, r, direction)
    if rr is None or rr == float('inf') or rr <= 0: return None
    ln = math.log(rr)
    se = None
    if se_g is not None and se_r is not None and se_g > 0 and se_r > 0 and g > 0 and r > 0:
        se = math.sqrt((se_g / g) ** 2 + (se_r / r) ** 2)          # delta method: SE(ln rate) = SE(rate) / rate
    elif n_g is not None and n_r is not None and n_g > 0 and n_r > 0:
        se = math.sqrt(1.0 / n_g + 1.0 / n_r)                       # Poisson: n = event counts
    if se is None or not se > 0: return None
    z = ln / se
    return dict(se=se, lo=math.exp(ln - Z95 * se), hi=math.exp(ln + Z95 * se), z=z, p=float(2 * norm.sf(abs(z))))

def bh(ps, q):
    idx = [i for i, p in enumerate(ps) if p is not None]
    out = {'reject': [None] * len(ps), 'adj': [None] * len(ps)}
    if not idx: return out
    rej, adj, _, _ = multipletests([ps[i] for i in idx], alpha=q, method='fdr_bh')
    for k, i in enumerate(idx):
        out['reject'][i] = bool(rej[k]); out['adj'][i] = float(adj[k])
    return out

rng = random.Random(20261223)
cases = {}

# 1. directional ratio fixture matrix -------------------------------------------------------------
vals = [None, 0, 1e-9, 0.01, 0.5, 1, 2.5, 7.3, 24.1, 50, 99.99, 100, 1234.5, 38109, 1e6, -3]
cases['ratio'] = []
for d in ('higher_better', 'lower_better', 'neutral'):
    for g in vals:
        for r in vals:
            cases['ratio'].append(dict(g=g, r=r, dir=d, rr=enc(ratio(g, r, d)), rd=(None if g is None or r is None else g - r)))

# 2. normal two-sided p -----------------------------------------------------------------------
zs = [0, 1e-6, 0.25, 0.5, 1, 1.28, 1.645, 1.96, 2.326, 2.576, 3, 3.29, 4, 5, 6, 7.5, 10, 20, 37]
cases['pvalue'] = [dict(z=z, p=float(2 * norm.sf(z))) for z in zs]

# 3. BH-FDR ---------------------------------------------------------------------------------------
cases['bh'] = []
fixed = [
    [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216],
    [0.01, 0.01, 0.01, 0.04, 0.5],            # ties
    [0.2, 0.3, 0.9],                          # nothing
    [0.0001],                                 # single
    [0.049, 0.051],                           # q boundary
    [None, 0.001, None, 0.03, 0.04],          # nulls must not inflate m
    [None, None],
    [1.0, 1.0, 1.0],
    [0.0, 0.0, 0.5],
]
rand = [[None if rng.random() < 0.15 else round(rng.random() ** rng.choice([1, 2, 4]), 6) for _ in range(rng.randint(2, 12))] for _ in range(60)]
for ps in fixed + rand:
    for q in (0.05, 0.10):
        o = bh(ps, q)
        cases['bh'].append(dict(p=ps, q=q, reject=o['reject'], adj=o['adj']))

# 4. full per-group table: computeGroupDisparities ---------------------------------------------------
RACES = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']
cases['table'] = []
def make_table(direction, unit, ref, rates, shares, moes, ns):
    gv = {'all': ref}
    for k, v in zip(RACES, rates): gv[k] = v
    se = {} if moes is None else {k: (None if m is None else m / ACS_MOE_Z) for k, m in zip(['all'] + RACES, moes)}
    se = {k: v for k, v in se.items() if v is not None}
    nb = {} if ns is None else {k: n for k, n in zip(['all'] + RACES, ns) if n is not None}
    sh = {k: s for k, s in zip(RACES, shares)} if shares is not None else None
    rows, ps = [], []
    for race in RACES:
        g = gv.get(race)
        r = ref
        if g is None or r is None:
            rows.append(dict(race=race, rr=None, rd=None, par=None, ci=None, p=None, se=None)); ps.append(None); continue
        rr = ratio(g, r, direction)
        # ratio scale: percent/rate/usd all fine; PAR only on rate units
        par = par_pct(g, r, None if sh is None else sh.get(race), direction, unit)
        st = ln_rr_stats(g, r, direction, se.get(race), se.get('all'), nb.get(race), nb.get('all'))
        rows.append(dict(race=race, rr=enc(rr), rd=g - r, par=par, ci=None if st is None else [st['lo'], st['hi']], p=None if st is None else st['p'], se=None if st is None else st['se']))
        ps.append(None if st is None else st['p'])
    sig = bh(ps, 0.05)['reject']
    for row, s in zip(rows, sig): row['sig'] = s
    return dict(direction=direction, unit=unit, groupValues=gv, shares=sh, se=se, n=nb, rows=rows)

for direction in ('lower_better', 'higher_better', 'neutral'):
    for unit in ('percent_0_100', 'rate_per_100k', 'usd', 'proportion'):
        for _ in range(7):
            if unit == 'usd': ref = rng.uniform(30000, 90000); rates = [ref * rng.uniform(0.4, 1.8) for _ in RACES]
            elif unit == 'percent_0_100': ref = rng.uniform(2, 60); rates = [min(99.5, ref * rng.uniform(0.2, 3)) for _ in RACES]
            elif unit == 'proportion': ref = rng.uniform(0.02, 0.6); rates = [min(0.995, ref * rng.uniform(0.2, 3)) for _ in RACES]
            else: ref = rng.uniform(50, 900); rates = [ref * rng.uniform(0.2, 4) for _ in RACES]
            rates = [None if rng.random() < 0.12 else v for v in rates]
            sh = [rng.uniform(0.003, 0.25) for _ in RACES]
            mode = rng.choice(['moe', 'n', 'none'])
            moes = [abs(ref) * rng.uniform(0.01, 0.15)] + [None if v is None else abs(v) * rng.uniform(0.02, 0.5) for v in rates] if mode == 'moe' else None
            ns = [rng.randint(80, 90000)] + [rng.randint(5, 4000) for _ in RACES] if mode == 'n' else None
            cases['table'].append(make_table(direction, unit, ref, rates, sh, moes, ns))
# edge tables
cases['table'] += [
    make_table('higher_better', 'percent_0_100', 80.0, [0.0, 80, 40, None, 100.0, 10, 79.9], [0.05] * 7, None, None),  # zero rate on a good outcome
    make_table('lower_better', 'percent_0_100', 0.0, [3, 0, 1, None, 2, 0, 5], [0.05] * 7, None, None),               # zero reference
    make_table('lower_better', 'percent_0_100', 12.0, [12, 12, 12, 12, 12, 12, 12], [0.1] * 7, [1] * 8, None),         # exact parity
    make_table('lower_better', 'rate_per_100k', 300.0, [900, 300.001, 250, 100, 1e5, 0.0001, 300], None, None, [1000, 12, 40000, 33, 5, 9, 1, 2]),
    make_table('lower_better', 'percent_0_100', 10.0, [30, 25, 20, 15, 12, 11, 10.5], [0.9, 0.5, 0.4, 0.2, 0.1, 0.05, 0.01], None, None),
]

# 5. Wilson, risk-ratio 2x2, IoD, worst group ---------------------------------------------------------
cases['wilson'] = []
for p, n in [(0, 10), (1, 10), (0.5, 10), (0.05, 400), (0.95, 400), (0.2, 1), (0.333, 37), (0.0001, 1e6), (0.5, 100000)]:
    lo, hi = proportion_confint(round(p * n) if False else p * n, n, alpha=0.05, method='wilson')
    cases['wilson'].append(dict(p=p, n=n, lo=float(lo), hi=float(hi)))
cases['rrci'] = []
for a, b, c, d in [(30, 970, 10, 990), (5, 95, 5, 95), (200, 800, 100, 900), (1, 99, 1, 99), (45, 255, 220, 4480), (0, 10, 5, 5)]:
    if min(a, b, c, d) <= 0:
        cases['rrci'].append(dict(a=a, b=b, c=c, d=d, lo=None, hi=None)); continue
    t = Table2x2(np.array([[a, b], [c, d]], dtype=float))
    lo, hi = t.riskratio_confint(alpha=0.05)
    cases['rrci'].append(dict(a=a, b=b, c=c, d=d, rr=float(t.riskratio), lo=float(lo), hi=float(hi)))

cases['iod'] = []
for _ in range(40):
    ref = rng.uniform(1, 100)
    gv = {k: (None if rng.random() < 0.2 else ref * rng.uniform(0.2, 3)) for k in RACES}
    comps = [v for v in gv.values() if v is not None]
    iod = None if not comps else float(np.mean([abs(v - ref) / ref for v in comps]) * 100)
    cases['iod'].append(dict(ref=ref, gv=gv, iod=iod))

cases['worst'] = []
for direction in ('lower_better', 'higher_better'):
    for _ in range(40):
        ref = rng.uniform(1, 100)
        gv = {'ref': ref}
        for k in RACES: gv[k] = None if rng.random() < 0.2 else (0 if rng.random() < 0.05 else ref * rng.uniform(0.2, 3))
        best = None
        for k in RACES:
            v = gv[k]
            if v is None: continue
            rr = ratio(v, ref, direction)
            if rr is None: continue
            if best is None or rr > best[1]: best = (k, rr)
        cases['worst'].append(dict(dir=direction, gv=gv, group=None if best is None else best[0], rr=None if best is None else enc(best[1])))

# 6. composite equity gap score (black vs white pair) -------------------------------------------------
def score_pair(bv, wv, direction, unit, hp_target=None, hp_dir=None):
    """Atlas composite: 50% log disadvantage ratio, 30% Cohen's h effect size (proportions only), 20% HP2030 miss.
    Only DISADVANTAGE scores: a group that is better off scores 0 on the ratio and effect-size components."""
    comps = []
    rr = ratio(bv, wv, direction) if direction != 'neutral' else None
    if direction != 'neutral' and rr is not None and math.isfinite(rr):
        # rr == 0 (Black has none of a bad outcome) is the most favourable case and scores 0; an infinite ratio is "cannot compute"
        comps.append((0.0 if rr <= 0 else max(0.0, math.log(rr)) / math.log(10) * 100.0, 0.5))
    if unit in COMPLEMENT_UNITS and direction != 'neutral':
        top = 100.0 if unit == 'percent_0_100' else 1.0
        pb, pw = min(1, max(0, bv / top)), min(1, max(0, wv / top))
        h = 2 * (math.asin(math.sqrt(pb)) - math.asin(math.sqrt(pw)))
        hd = h if direction == 'lower_better' else -h   # positive = Black worse off
        comps.append((min(100.0, max(0.0, hd) / 2.0 * 100.0), 0.3))
    if hp_target is not None:
        meets = (bv <= hp_target) if hp_dir == 'decrease' else (bv >= hp_target)
        comps.append((0.0 if meets else 100.0, 0.2))
    if not comps: return None
    tw = sum(w for _, w in comps)
    return min(100.0, max(0.0, sum(s * w for s, w in comps) / tw))
cases['score'] = []
for direction in ('lower_better', 'higher_better'):
    for unit in ('percent_0_100', 'usd'):
        for _ in range(12):
            wv = rng.uniform(5, 80) if unit == 'percent_0_100' else rng.uniform(20000, 90000)
            bv = wv * rng.uniform(0.3, 2.2)
            if unit == 'percent_0_100': bv = min(99, bv)
            hp = (None, None) if rng.random() < 0.5 else (wv * rng.uniform(0.5, 1.2), rng.choice(['decrease', 'increase']))
            cases['score'].append(dict(b=bv, w=wv, dir=direction, unit=unit, hp=hp[0], hpdir=hp[1], score=score_pair(bv, wv, direction, unit, *hp)))

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w') as f:
    json.dump(dict(z95=Z95, acsMoeZ=ACS_MOE_Z, cases=cases), f, separators=(',', ':'))
print('wrote', os.path.normpath(OUT), {k: len(v) for k, v in cases.items()})
