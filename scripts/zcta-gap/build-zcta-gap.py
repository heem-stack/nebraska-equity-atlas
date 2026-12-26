"""
build-zcta-gap.py -- generator for the two ZIP-code (ZCTA) files that replace public/data/equity_gap_by_zcta.json.

Why: equity_gap_by_zcta.json (commit 505a8ff) was a Black-population-concentration percentile shown as an "Equity Gap Score" /
"displacement risk". It had no generator and could not be reproduced. This script writes two honestly named files from the served
ZCTA shards (public/data/geo_shards/zcta/*.json, built from the ACS 5-year race-iteration tables) and never writes anything else:

  public/data/zcta_black_white_gap.json
      A real Black-vs-White gap per ZIP: direction-aware rate ratios (RR > 1 = Black residents worse off than White residents)
      over every indicator for which BOTH estimates are published AND reliable, plus a documented overall rule. A ZIP without
      enough reliable pairs is {"status": "not_enough_data", "reason": ...}: never 0, never a guess.
  public/data/zcta_black_population_concentration.json
      The old file's real meaning under its real name: the percentile of the ZIP's Black share of its total population among
      Nebraska ZIP codes (ACS 5-year B01001, latest year). A descriptive geography measure, NOT a disparity.

METHOD (black_white_gap)
  pair       one (indicator, measure) with a published (not suppressed), numeric value for BOTH race 'black' and race 'white' in the
             same year, in the same ZIP, each with a published 90% margin of error (MOE). The newest year with a reliable pair wins.
  eligible   registry says comparableAcrossRaces, direction is higher_better or lower_better (never neutral), unit is percent_0_100,
             proportion or usd, not superseded/hidden. Counts, ratios, indexes and z-scores are never compared.
  reliable   both values > 0 and coefficient of variation (MOE / 1.645) / value <= 0.40 for BOTH groups (docs/data-standard.md CV rule).
  one per concept   pairs with the same registry label and measure are one concept (v1/v2/1-year twins): the newest year is kept,
             ties by indicator id.
  RR         direction-aware: lower_better black/white, higher_better white/black (> 1 = Black worse off).
  test       ln(RR) with SE = sqrt((SE_b/b)^2 + (SE_w/w)^2), SE = MOE / 1.645 (delta method; Black and White are different people so
             independent); two-sided normal p; Benjamini-Hochberg q = 0.05 across the pairs of that ZIP.
  overall    a ZIP needs >= 3 eligible reliable pairs (MIN_PAIRS) or it is not_enough_data. Otherwise:
             median_rr (median of the pairs' RR), pairs_worse (RR > 1), sig_worse / sig_better (BH-significant, by direction),
             and the five largest RRs. Indicators are correlated (poverty, income, ...), so the median is a summary of the typical
             gap, never a count of independent findings.
  race basis ACS race-iteration tables (registry race_basis 'acs_iteration', which the generator REQUIRES): White = iteration H, White alone NOT
             Hispanic; Black = iteration B, Black or African American alone of any ethnicity (includes Black Hispanic residents). Stated in _meta.

Run:   py -3 -I scripts/zcta-gap/build-zcta-gap.py            (writes both files)
       py -3 -I scripts/zcta-gap/build-zcta-gap.py --check    (no write; exits 1 if the files on disk differ from a rebuild)
No API key and no network: the ACS values are read from the shards (verified against api.census.gov by the stat-census session).
"""
import glob, hashlib, json, math, os, statistics, sys, time
try:
    import orjson  # 3-5x faster JSON parsing of the 611 shards
    _loads = orjson.loads
except ImportError:  # pragma: no cover
    _loads = json.loads
try:
    import psutil
except ImportError:  # pragma: no cover
    psutil = None

# stdlib only (no scipy / statsmodels import: those cost tens of seconds on a loaded machine); the formulas are the exact ones the
# independent oracle (oracle.py, real-oracle.py) checks against scipy and statsmodels.
def two_sided_p(z): return math.erfc(abs(z) / math.sqrt(2.0))


def bh_adjust(ps, q):
    """Benjamini-Hochberg: (reject flags, monotone adjusted p-values), exactly statsmodels fdr_bh."""
    m = len(ps)
    order = sorted(range(m), key=lambda i: ps[i])
    adj = [0.0] * m
    running = 1.0
    for rank in range(m, 0, -1):
        i = order[rank - 1]
        running = min(running, ps[i] * m / rank)
        adj[i] = min(1.0, running)
    last = -1
    for rank in range(1, m + 1):
        if ps[order[rank - 1]] <= rank / m * q: last = rank
    cut = ps[order[last - 1]] if last > 0 else -1.0
    return [p <= cut and last > 0 for p in ps], adj

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
MIN_PAIRS = 3
CV_MAX = 0.40
MOE_Z = 1.645
Q = 0.05
UNITS = {'percent_0_100', 'proportion', 'usd'}

_reg_bytes = open(os.path.join(DATA, 'indicator_registry.json'), 'rb').read()
registry = json.loads(_reg_bytes)['indicators']
# Incremental (machine-efficiency protocol rule 4): the per-shard reduction is cached outside the repo, keyed by the shard's size and mtime,
# the registry content hash and the generator version; only changed shards are re-read. `--no-cache` forces a full read.
GEN_VERSION = 'v3'
REG_HASH = hashlib.sha256(_reg_bytes).hexdigest()[:16]
CACHE_DIR = os.environ.get('ZCTA_GAP_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/stat-disparity/zcta-cache')
USE_CACHE = '--no-cache' not in sys.argv
STATS = dict(read=0, cached=0)


def eligible(iid):
    m = registry.get(iid)
    if not m or m.get('supersededBy') or m.get('hidden'): return None
    if not m.get('comparableAcrossRaces') or m.get('direction') not in ('higher_better', 'lower_better'): return None
    if m.get('unit') not in UNITS: return None
    if m.get('race_basis') != 'acs_iteration': return None   # the White reference must be the non-Hispanic iteration (H); other bases are not mixed in
    return m


def rr_of(b, w, direction):
    return b / w if direction == 'lower_better' else w / b


def scan_shard(f):
    """The expensive part for ONE shard: parse it and reduce it to (zcta, population cells, reliable pairs). Cached per shard."""
    st = os.stat(f)
    key = f'{GEN_VERSION}|{REG_HASH}|{st.st_size}|{st.st_mtime_ns}'
    cp = os.path.join(CACHE_DIR, os.path.basename(f))
    if USE_CACHE and os.path.exists(cp):
        try:
            c = json.loads(open(cp, 'rb').read())
            if c.get('key') == key:
                STATS['cached'] += 1
                return c['zcta'], {int(y): d for y, d in c['pop'].items()}, c['pairs']
        except (ValueError, OSError):
            pass
    s = _loads(open(f, 'rb').read())
    STATS['read'] += 1
    zcta = str(s['id'])
    cells, popcells = {}, {}
    for r in s['rows']:
        i, ri, y, v, sup, mi = r[:6]
        ex = r[6] if len(r) > 6 and isinstance(r[6], dict) else {}
        if sup > 0 or not isinstance(v, (int, float)): continue
        race = s['race'][ri][0]; iid = s['ind'][i][0]
        if iid == 'acs5_b01001_population':
            popcells.setdefault(y, {})[race] = v
        if race not in ('black', 'white') or eligible(iid) is None: continue
        moe = ex.get('moe')
        if not isinstance(moe, (int, float)) or not moe > 0: continue
        meas = s['meas'][mi] if mi > 0 else ''
        cells.setdefault((iid, meas, y), {})[race] = (v, moe)
    # reliable pairs, newest year per (indicator, measure), then one per concept
    best = {}
    for (iid, meas, y), d in cells.items():
        if 'black' not in d or 'white' not in d: continue
        (b, mb), (w, mw) = d['black'], d['white']
        if not (b > 0 and w > 0): continue
        if (mb / MOE_Z) / b > CV_MAX or (mw / MOE_Z) / w > CV_MAX: continue
        m = registry[iid]
        concept = (m['label'].strip().lower(), meas)
        cur = best.get(concept)
        if cur is None or (y, [-ord(c) for c in iid]) > (cur['year'], [-ord(c) for c in cur['id']]):
            best[concept] = dict(id=iid, label=m['label'], measure=meas, year=y, black=b, white=w, mb=mb, mw=mw, direction=m['direction'], unit=m['unit'])
    pairs = list(best.values())
    if USE_CACHE:
        os.makedirs(CACHE_DIR, exist_ok=True)
        tmp = cp + '.tmp'
        open(tmp, 'w').write(json.dumps(dict(key=key, zcta=zcta, pop={str(y): d for y, d in popcells.items()}, pairs=pairs)))
        for k in range(5):  # atomic replace, retry on a Windows file lock (protocol rule 5)
            try: os.replace(tmp, cp); break
            except OSError: time.sleep(2)
    return zcta, popcells, pairs


def build():
    gap, pops = {}, {}
    for f in sorted(glob.glob(os.path.join(DATA, 'geo_shards', 'zcta', '*.json'))):
        zcta, popcells, pairs = scan_shard(f)
        pops[zcta] = popcells
        for p in pairs:
            p['rr'] = rr_of(p['black'], p['white'], p['direction'])
            se = math.sqrt((p['mb'] / MOE_Z / p['black']) ** 2 + (p['mw'] / MOE_Z / p['white']) ** 2)
            p['p'] = two_sided_p(math.log(p['rr']) / se)
        pairs.sort(key=lambda p: (-p['rr'], p['id']))
        n = len(pairs)
        if n < MIN_PAIRS:
            reason = ('no indicator has reliable published estimates for both Black and White residents' if n == 0
                      else f'only {n} indicator{"s" if n != 1 else ""} with reliable published Black and White estimates (minimum {MIN_PAIRS})')
            gap[zcta] = dict(status='not_enough_data', pairs=n, reason=reason)
            continue
        rej, adj = bh_adjust([p['p'] for p in pairs], Q)
        for p, r_, a_ in zip(pairs, rej, adj): p['sig'] = bool(r_); p['p_adj'] = float(a_)
        gap[zcta] = dict(
            status='ok', pairs=n, median_rr=round(statistics.median(p['rr'] for p in pairs), 4),
            pairs_worse=sum(p['rr'] > 1 for p in pairs),
            sig_worse=sum(p['sig'] and p['rr'] > 1 for p in pairs), sig_better=sum(p['sig'] and p['rr'] < 1 for p in pairs),
            top=[dict(id=p['id'], label=p['label'], measure=p['measure'], year=p['year'], black=p['black'], white=p['white'],
                      rr=round(p['rr'], 4), p_adj=round(p['p_adj'], 6), significant=p['sig']) for p in pairs[:5]],
        )
    # concentration percentile
    year = max((y for z in pops.values() for y in z), default=None)
    shares = {}
    for z, by in pops.items():
        for y in sorted(by, reverse=True):
            d = by[y]
            if y == year and d.get('all', 0) > 0 and 'black' in d: shares[z] = (d['black'] / d['all'], d['black'], d['all']); break
    vals = sorted(v[0] for v in shares.values())
    conc = {}
    for z in sorted(pops):
        if z not in shares:
            conc[z] = dict(percentile=None, reason=f'no ACS {year} total population / Black population estimate for this ZIP')
            continue
        sh, b, t = shares[z]
        lt = sum(v < sh for v in vals)
        conc[z] = dict(percentile=round(100.0 * lt / len(vals), 3), black_share=round(sh, 6), black_population=int(b), total_population=int(t))
    meta_gap = dict(
        name='Black vs White gap by ZIP code (ZCTA)', generator='scripts/zcta-gap/build-zcta-gap.py',
        source='ACS 5-year race-iteration tables as served in public/data/geo_shards/zcta (published values and 90% margins of error)',
        race_basis='Black or African American alone (any ethnicity) vs White alone, not Hispanic (ACS race-iteration tables B and H; registry race_basis acs_iteration)',
        rr_meaning='direction-aware rate ratio: above 1 = Black residents worse off than White residents; below 1 = better off',
        rules=dict(min_pairs=MIN_PAIRS, max_cv=CV_MAX, moe_z=MOE_Z, fdr_q=Q, units=sorted(UNITS)),
        overall='median_rr over the ZIP\'s eligible reliable pairs; not_enough_data when fewer than min_pairs (never 0)',
        zctas=len(gap), ok=sum(v['status'] == 'ok' for v in gap.values()))
    meta_conc = dict(
        name='Black population concentration by ZIP code (ZCTA)', generator='scripts/zcta-gap/build-zcta-gap.py',
        source=f'ACS {year} 5-year B01001 (acs5_b01001_population) as served in public/data/geo_shards/zcta',
        meaning='percentile (0-100: the share of Nebraska ZIP codes with an estimate whose Black share is strictly smaller; 0 = no Black residents estimated, null = no estimate at all) of the ZIP\'s Black share of its total population. Descriptive geography only: NOT a measure of disparity, need or displacement risk.',
        year=year, zctas=len(conc), with_estimate=len(shares))
    return (dict(_meta=meta_gap, zctas=dict(sorted(gap.items()))), dict(_meta=meta_conc, zctas=dict(sorted(conc.items()))))


def dump(o): return json.dumps(o, indent=1, ensure_ascii=False, sort_keys=False) + '\n'


def write_atomic(path, text):
    tmp = path + '.tmp'
    open(tmp, 'w', encoding='utf-8', newline='\n').write(text)
    for k in range(5):  # Windows EBUSY/EPERM: retry with back-off instead of an in-place write (protocol rule 5)
        try: os.replace(tmp, path); return
        except OSError: time.sleep(2)
    raise OSError('could not replace ' + path)


if __name__ == '__main__':
    t0 = time.time()
    g, c = build()
    # the tiny id list that lib/valid-zctas.ts reads (ZIPs that have a shard)
    ids = json.dumps(sorted(g['zctas'])) + '\n'
    out = {os.path.join(DATA, 'zcta_black_white_gap.json'): dump(g), os.path.join(DATA, 'zcta_black_population_concentration.json'): dump(c),
           os.path.join(DATA, 'zcta_ids.json'): ids}
    code = 0
    if '--check' in sys.argv:
        bad = [p for p, t in out.items() if not os.path.exists(p) or open(p, encoding='utf-8', newline='').read().replace('\r\n', '\n') != t]
        print('out of date:' if bad else 'up to date', *map(os.path.basename, bad)); code = 1 if bad else 0
    else:
        for p, t in out.items():
            # unchanged content is not rewritten (no needless file churn on the shared tree)
            if os.path.exists(p) and open(p, encoding='utf-8', newline='').read().replace('\r\n', '\n') == t:
                print('unchanged', os.path.relpath(p, ROOT)); continue
            write_atomic(p, t); print('wrote', os.path.relpath(p, ROOT), len(t), 'bytes')
        print(json.dumps(dict(gap=g['_meta']['ok'], of=g['_meta']['zctas'], conc=c['_meta']['with_estimate'])))
    rss = round(psutil.Process().memory_info().peak_wset / 1e6) if psutil and hasattr(psutil.Process().memory_info(), 'peak_wset') else None
    print(f"time {time.time() - t0:.1f}s | shards read {STATS['read']}, from cache {STATS['cached']} | peak RSS {rss} MB")
    sys.exit(code)
