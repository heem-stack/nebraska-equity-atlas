"""
Independent re-implementation of the Racial Equity Index (REI-NE) used to VERIFY the Node generators. It shares no code with
scripts/data-quality/rei-method.mjs: the method is re-implemented here from the written specification (header of rei-method.mjs).

  python -I scripts/audits/rei-verify/verify_rei.py [--data public/data] [--sources]

Part A  rei_inputs.json -> scores: every rated/not-rated status, REI, domain parity, group parity, domain count, rank, tier, the
        seeded bootstrap range and county_equity_index.json are recomputed with numpy/pandas and compared with rei_scores.json.
Part B  (--sources) the cells in rei_inputs.json are re-extracted from the raw indicator files with a separate label mapper and
        compared value by value (value, denominator, suppression, year).
Exit code 1 and a list of differences when anything disagrees. No network access, no keys.
"""
import json, math, re, sys, argparse, collections
from pathlib import Path
import numpy as np
import pandas as pd

ap = argparse.ArgumentParser()
ap.add_argument('--data', default='public/data')
ap.add_argument('--sources', action='store_true')
ap.add_argument('--src', default='public/data', help='folder holding the raw indicator files and indicator_registry.json (for --sources)')
ap.add_argument('--scores', default=None, help='rei_scores.json to check (default: <data>/rei_scores.json)')
ap.add_argument('--inputs', default=None)
ap.add_argument('--trend', action='store_true', help='also recompute every year of rei_trend.json from the geography shards')
args = ap.parse_args()
D = Path(args.data)
SRC = Path(args.src)

def shard_rows(level, gid):
    """Rows of one geography = core file + every part the split manifests name (state: geo_shards/state-parts.json; county/place/zcta: geo_shards/<level>-parts.json).
    Written separately from the JS reader on purpose. Each file has its own ind/race tables, so rows are decoded per file before they are joined. Core first, then parts in manifest order."""
    root = SRC / 'geo_shards'
    files = [root / level / f'{gid}.json']
    man = root / f'{level}-parts.json'
    if man.exists():
        m = json.load(open(man, encoding='utf-8-sig'))
        for p in m.get('parts', []):
            if level != 'state' and p.get('ids') is not None and gid not in p['ids']: continue
            files.append(root / (p['file'] if level == 'state' else (p['file'].replace('{id}', gid) if p.get('file') else f"{level}/{gid}.{p['key']}.json")))
    out = []
    for f in files:
        sh = json.load(open(f, encoding='utf-8-sig'))
        idof = [x[0] for x in sh['ind']]; rcs = [x[0] for x in sh['race']]
        for r in sh['rows']:
            out.append((idof[r[0]], rcs[r[1]], r[2], r[3], r[4], r[6] if len(r) > 6 and isinstance(r[6], dict) else {}))
    return out
inputs = json.load(open(args.inputs or D / 'rei_inputs.json', encoding='utf8'))
scores = json.load(open(args.scores or D / 'rei_scores.json', encoding='utf8'))
cidx = json.load(open(D / 'county_equity_index.json', encoding='utf8')) if (D / 'county_equity_index.json').exists() else {}

# ---- specification constants, re-declared on purpose ----
MIN_N, MIN_GROUPS, MIN_IND, MIN_DOM = 100, 2, 2, 2
DRAWS, SEED, MIN_PEERS = 1000, 20261223, 5
COMP = ['black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']
MIN_END = 2018
th = inputs['definition']['thresholds']
assert (th['MIN_DENOMINATOR'], th['MIN_GROUPS'], th['MIN_INDICATORS'], th['MIN_DOMAINS'], th['MIN_VINTAGE_END']) == (MIN_N, MIN_GROUPS, MIN_IND, MIN_DOM, MIN_END), ('threshold drift', th)
meta = inputs['indicators']
ACS_IDS = {i for i in meta if i.startswith('acs')}  # ACS 5-year race series read from the geography shards (Part C); every other id comes from the legacy indicator files (Part B)
POLICY = inputs['definition'].get('denominatorPolicy', 'strict')
assert POLICY in ('strict', 'permissive')
def needs_n(gtype): return gtype != 'state' and POLICY == 'strict'
problems = []
for h in inputs.get('heldIndicators', {}):
    if h in meta: problems.append((h, 'held indicator is also scored'))
def end_year(y):
    m = re.match(r'^(\d{4})-(\d{2,4})$', str(y))
    if m:
        a = int(m.group(1)); b = m.group(2)
        return a // 100 * 100 + int(b) if len(b) == 2 else int(b)
    return int(str(y)[:4])
for gid, g in inputs['geos'].items():
    for ind, cell in g['cells'].items():
        if end_year(cell['year']) < MIN_END: problems.append((gid, ind, 'vintage older than the minimum', cell['year']))

def perf(v, ref, d):
    if v is None or ref is None or ref <= 0 or v < 0: return None
    if d == 'higher_better': return v / ref
    if d == 'lower_better': return math.inf if v == 0 else ref / v
    return None

def cell_parity(cell, d, need_n):
    ref = cell['ref']
    if ref.get('s') or ref.get('u') or ref['v'] is None or ref['v'] <= 0: return None
    if ref.get('n') is None and need_n: return None
    if ref.get('n') is not None and ref['n'] < MIN_N: return None
    out = {}
    for r in COMP:
        g = cell['groups'].get(r)
        if not g or g.get('s') or g.get('u') or g['v'] is None: continue
        n = g.get('n')
        if n is not None and n < MIN_N: continue
        if n is None and need_n: continue
        if n is None and g['v'] == 0: continue
        p = perf(g['v'], ref['v'], d)
        if p is None: continue
        out[r] = 100 * min(1.0, p)
    return out if len(out) >= MIN_GROUPS else None

def mulberry(seed):
    a = seed & 0xFFFFFFFF
    M = 0xFFFFFFFF
    def nxt():
        nonlocal a
        a = (a + 0x6d2b79f5) & M
        t = a
        t = ((t ^ (t >> 15)) * (t | 1)) & M
        t = (t ^ ((t + (((t ^ (t >> 7)) * (t | 61)) & M)) & M)) & M
        return ((t ^ (t >> 14)) & M) / 4294967296
    return nxt

def tier(rei, dom):
    s = round_half_up(rei)
    w = round_half_up(min(dom.values()))
    if s >= 91: return 'Mixed equity' if w < 67 else 'Strong equity'
    if s >= 67: return 'Moderate equity'
    if s >= 50: return 'Significant disparity'
    return 'Severe disparity'

def round_half_up(x): return math.floor(x + 0.5)
def r2(x): return round(x + 1e-12, 2)

exp = {}
for gid, g in inputs['geos'].items():
    need_n = needs_n(g['type'])
    rows = []
    for ind, cell in g['cells'].items():
        m = meta.get(ind)
        if not m: continue
        gp = cell_parity(cell, m['direction'], need_n)
        if gp is None: continue
        rows.append({'ind': ind, 'dom': m['domain'], 'par': float(np.mean(list(gp.values()))), 'gp': gp})
    df = pd.DataFrame(rows)
    if df.empty: exp[gid] = {'rated': False, 'n_domains': 0}; continue
    dcount = df.groupby('dom').size()
    keep = dcount[dcount >= MIN_IND].index
    dd = df[df.dom.isin(keep)]
    dom = dd.groupby('dom').par.mean()
    if len(dom) < MIN_DOM: exp[gid] = {'rated': False, 'n_domains': len(dom)}; continue
    race = collections.defaultdict(list)
    for _, r in dd.iterrows():
        for k, v in r.gp.items(): race[k].append(v)
    names = sorted(dom.index)
    # bootstrap exactly as specified (indicator order = sorted by indicator id within a domain? no: insertion order of cells)
    inds = {d: list(dd[dd.dom == d].par) for d in names}
    rnd = mulberry(SEED); sims = []
    for _ in range(DRAWS):
        tot = 0.0
        for d in names:
            arr = inds[d]; n = len(arr); s = 0.0
            for _k in range(n): s += arr[int(math.floor(rnd() * n))]
            tot += s / n
        sims.append(tot / len(names))
    sims.sort()
    exp[gid] = {'rated': True, 'rei': float(dom.mean()), 'dom': {d: float(dom[d]) for d in names}, 'n_domains': len(names),
                'gp': {k: float(np.mean(v)) for k, v in race.items()}, 'range': (sims[int(math.floor(.025 * DRAWS))], sims[int(math.floor(.975 * DRAWS))]),
                'peer': (g['type'], '+'.join(names)), 'n_ind': {d: len(inds[d]) for d in names}}

# ranks: competition ranking inside peers of >= MIN_PEERS
peers = collections.defaultdict(list)
for gid, e in exp.items():
    if e['rated']: peers[e['peer']].append(gid)
exp_rank = {}
for k, ids in peers.items():
    if len(ids) < MIN_PEERS: continue
    vals = sorted(((exp[i]['rei'], i) for i in ids), key=lambda t: -t[0])
    for pos, (v, i) in enumerate(vals):
        exp_rank[i] = (1 + sum(1 for w, _ in vals if w > v), len(ids))

# ---- compare ----
S = {s['geo_id']: s for s in scores}
if set(S) != set(exp): problems.append(('geo set differs', sorted(set(S) ^ set(exp))[:10]))
tol = 0.0051
for gid, e in exp.items():
    s = S.get(gid)
    if not s: continue
    if (s['status'] == 'rated') != e['rated']: problems.append((gid, 'status', s['status'], e['rated'])); continue
    if not e['rated']:
        if s['rei'] is not None or s.get('rank') is not None or s.get('tier') is not None: problems.append((gid, 'unrated geo carries a score/rank/tier'))
        if not s.get('reason'): problems.append((gid, 'unrated geo has no reason'))
        continue
    if abs(s['rei'] - e['rei']) > tol: problems.append((gid, 'rei', s['rei'], e['rei']))
    if s['n_domains'] != e['n_domains']: problems.append((gid, 'n_domains', s['n_domains'], e['n_domains']))
    for d, v in e['dom'].items():
        if abs(s['domain_scores'].get(d, -1) - v) > tol: problems.append((gid, 'domain', d, s['domain_scores'].get(d), v))
        if s['domains'][d]['n_indicators'] != e['n_ind'][d]: problems.append((gid, 'n_ind', d))
        if abs(s['domains'][d]['iod'] - (100 - s['domains'][d]['parity'])) > 0.011: problems.append((gid, 'iod != 100-parity', d))
    for r, v in e['gp'].items():
        if abs(s['group_parity'].get(r, -1) - v) > tol: problems.append((gid, 'group', r, s['group_parity'].get(r), v))
    if s['group_parity'] != s['race_disparity']: problems.append((gid, 'race_disparity alias differs'))
    if abs(s['rei_range'][0] - e['range'][0]) > tol or abs(s['rei_range'][1] - e['range'][1]) > tol: problems.append((gid, 'range', s['rei_range'], e['range']))
    if s['tier'] != tier(s['rei'], s['domain_scores']): problems.append((gid, 'tier', s['tier'], tier(s['rei'], s['domain_scores'])))
    want = exp_rank.get(gid)
    if (s.get('rank'), s.get('rank_of')) != ((want or (None, None))): problems.append((gid, 'rank', (s.get('rank'), s.get('rank_of')), want))
    if not (0 <= s['rei'] <= 100): problems.append((gid, 'rei outside 0-100'))
# not-rated places: the Black-vs-White gaps listed are exactly the reliable ones, worst first
def bw_gap(cell, d, need_n):
    ref, g = cell['ref'], cell['groups'].get('black')
    if ref.get('s') or ref.get('u') or ref['v'] is None or ref['v'] <= 0 or not g or g['v'] is None or g.get('s') or g.get('u'): return None
    if (ref.get('n') is not None and ref['n'] < MIN_N) or (g.get('n') is not None and g['n'] < MIN_N): return None
    if need_n and (ref.get('n') is None or g.get('n') is None): return None
    if g.get('n') is None and g['v'] == 0: return None
    p = perf(g['v'], ref['v'], d)
    if p is None: return None
    rr = math.inf if p == 0 else 1 / p
    return rr if math.isfinite(rr) else None
for gid, s_ in S.items():
    if s_['status'] == 'rated':
        if s_.get('gaps'): problems.append((gid, 'rated row carries gaps'))
        continue
    g = inputs['geos'].get(gid)
    want = []
    for ind, cell in (g['cells'].items() if g else []):
        rr = bw_gap(cell, meta[ind]['direction'], needs_n(g['type']))
        if rr is not None: want.append((round(rr + 1e-12, 2), ind))
    want = sorted(want, key=lambda t: (-t[0], t[1]))[:12]
    got = [(x['rr'], x['indicator_id']) for x in s_.get('gaps', [])]
    if want != got: problems.append((gid, 'gaps', got[:3], want[:3]))
    if s_.get('cause') not in ('no_denominator', 'small_or_suppressed', 'few_groups'): problems.append((gid, 'unrated row has no cause'))
    if s_.get('denominator_policy') != POLICY: problems.append((gid, 'policy not recorded'))
# county index
for fips, c in cidx.items():
    s = S.get(fips)
    if not s: problems.append((fips, 'county index without score row')); continue
    if s['status'] != 'rated':
        if c['score'] is not None or c['median_rr'] is not None: problems.append((fips, 'county index shows a score for an unrated county'))
    else:
        want = max(1, min(100, round_half_up(100 - s['rei'])))
        if c['score'] != want: problems.append((fips, 'county index score', c['score'], want))
# ties: equal unrated scores must share a rank
byv = collections.defaultdict(set)
for gid, e in exp.items():
    if e['rated'] and gid in exp_rank: byv[(e['peer'], e['rei'])].add(exp_rank[gid][0])
for k, v in byv.items():
    if len(v) > 1: problems.append((k, 'tie broken'))

# ---- Part B: inputs vs raw sources ----
def race_of(label):
    s = str(label or '').strip().lower()
    if not s: return None
    if re.search(r'^(total|all|all races|all students)\b|state average|^nebraska\b|total / all', s): return 'all'
    if re.search(r'people.of.color|minority', s): return 'poc'
    if re.search(r'^other\b|^other/|unknown|unreported', s): return 'other'
    if re.search(r'asian (and|or|/) ?(pacific|p\.?i)|asian/p\.?i|asian or pacific|asian \+ nhpi', s): return 'asian_pi'
    if re.search(r'pacific|nhpi|hawaiian', s): return 'nhpi'
    for key, pat in [('white', 'white'), ('black', 'black|african'), ('hispanic', 'hispanic|latino|latina'), ('asian', 'asian'),
                     ('aian', 'aian|american indian|alaska|native american|^indigenous'), ('multiracial', 'multi|mixed|two or more|more than one')]:
        if re.search(pat, s): return key
    return None

src_stats = None
if args.sources:
    reg = json.load(open(SRC / 'indicator_registry.json', encoding='utf8'))['indicators']
    files = ['geo_indicators_county_allrace', 'geo_indicators_economics_r1_allrace', 'geo_indicators_education_r1_allrace', 'geo_indicators_education_allrace_v2',
             'geo_indicators_fold_education', 'geo_indicators_fold_health', 'geo_indicators_fold_housing', 'geo_indicators_fold_criminal_justice',
             'geo_indicators_health_chronic_allrace', 'geo_indicators_health_r1_allrace', 'geo_indicators_social_justice_r1_allrace', 'geo_indicators_city', 'geo_city_data']
    recs = []
    for f in files:
        j = json.load(open(SRC / (f + '.json'), encoding='utf-8-sig'))
        rows = j if isinstance(j, list) else j.get('rows', [])
        for r in rows:
            ind = r.get('indicator_id')
            if ind not in meta: continue
            gid = None
            for k in ('geography_id', 'geo_id', 'geo_code_long'):
                v = r.get(k)
                if v in (None, ''): continue
                v = str(v).strip()
                if v == '31' or re.fullmatch(r'31\d{3}', v): gid = v; break
                if re.match(r'(?i)city:', v): gid = re.sub(r'(?i)^city:', '', v).strip(); break
            if gid is None: continue
            lab = next((r[k] for k in ('race_group', 'race_name', 'race_label', 'raceth_label') if r.get(k) not in (None, '')), None)
            race = race_of(lab)
            if race not in ['white'] + COMP: continue
            files_order = [x.replace('.json', '') for x in reg[ind].get('files', [])]
            prio = files_order.index(f) if f in files_order else 99
            recs.append((gid, ind, str(r['year']), race, None if r.get('value') is None else float(r['value']), r.get('denominator'), bool(r.get('suppressed')) or r.get('value') is None, prio))
    df = pd.DataFrame(recs, columns=['gid', 'ind', 'year', 'race', 'v', 'n', 'supp', 'prio'])
    # per (gid, ind, year, race): primary copy = lowest prio with a value; suppression = any copy suppressed; n = primary n, else n of an agreeing copy
    out = {}
    for (gid, ind, year, race), grp in df.groupby(['gid', 'ind', 'year', 'race']):
        usable = grp[grp.v.notna()].sort_values('prio', kind='stable')
        if usable.empty: out[(gid, ind, year, race)] = (None, None, True); continue
        p = usable.iloc[0]; n = None if pd.isna(p.n) else float(p.n); supp = bool(p.supp)
        for _, c in grp.iterrows():
            if c is p or (c.prio == p.prio and c.v == p.v and c.supp == p.supp and c.n is p.n and c.name == p.name): continue
            if c.name == p.name: continue
            if c.supp: supp = True; continue
            if pd.notna(c.v) and abs(c.v - p.v) <= 0.01 * max(abs(c.v), abs(p.v), 1e-9) and n is None and pd.notna(c.n): n = float(c.n)
        out[(gid, ind, year, race)] = (float(p.v), n, supp)
    cmp_n = bad = 0
    for gid, g in inputs['geos'].items():
        for ind, cell in g['cells'].items():
            if ind in ACS_IDS: continue
            for race, e in [('white', cell['ref'])] + list(cell['groups'].items()):
                key = (gid, ind, cell['year'], race)
                cmp_n += 1
                got = out.get(key)
                if got is None: bad += 1; problems.append((gid, ind, race, 'source cell missing', cell['year'])); continue
                v, n, supp = got
                if e['v'] is None and v is None: continue
                if (e['v'] is None) != (v is None) or abs(e['v'] - v) > 1e-9 or bool(e.get('s')) != supp or (e.get('n') != n and not (e.get('n') is None and n is None)):
                    bad += 1; problems.append((gid, ind, race, 'cell differs', e, (v, n, supp)))
    # latest-passing-vintage rule: no later admissible vintage may score when an earlier one was chosen
    sel_bad = 0
    byc = collections.defaultdict(dict)
    for (gid, ind, year, race), val in out.items(): byc[(gid, ind)].setdefault(year, {})[race] = val
    for gid, g in inputs['geos'].items():
        need_n = needs_n(g['type'])
        for ind, cell in g['cells'].items():
            if ind in ACS_IDS: continue
            m = meta[ind]
            def mk(yr):
                d = byc[(gid, ind)][yr]
                if 'white' not in d: return None
                f = lambda t: {'v': t[0], **({'n': t[1]} if t[1] is not None else {}), **({'s': 1} if t[2] else {})}
                return {'ref': f(d['white']), 'groups': {r: f(d[r]) for r in COMP if r in d}}
            ys = sorted([y for y in byc[(gid, ind)] if end_year(y) >= MIN_END], key=lambda y: (end_year(y), -1 if '-' not in y else int(y.split('-')[1][-2:]) ), reverse=True)
            first_ok = next((y for y in ys if mk(y) and cell_parity(mk(y), m['direction'], need_n) is not None), None)
            if first_ok is not None and first_ok != cell['year']: sel_bad += 1; problems.append((gid, ind, 'a later vintage scores', first_ok, cell['year']))
    src_stats = {'cellsCompared': cmp_n, 'mismatches': bad, 'vintageSelectionMismatches': sel_bad}

    # ---- Part C: ACS 5-year race series, re-read from the geography shards with separate code ----
    def shard_series(level, gid):
        f = SRC / 'geo_shards' / level / f'{gid}.json'
        if not f.exists(): return None
        want = {i for i in ACS_IDS} | {'acs5_b01001_population'}
        ser = {}
        for i, rc, yr, val, sup, meta in shard_rows(level, gid):
            if i not in want: continue
            if rc not in ['white'] + COMP: continue
            y = int(yr)
            if y < 2010 or sup or val is None: continue
            mo = meta.get('moe')
            ser.setdefault(i, {}).setdefault(y, {}).setdefault(rc, (val, mo))   # first source copy wins (core first, then parts)
        return ser
    def cv_flag(v, moe):  # the standard's coefficient-of-variation rule for ACS margins of error (90 percent, z = 1.645): derived is false above CV 0.30
        if moe is None or v is None or v == 0: return None
        return (moe / 1.645) / abs(v) > 0.30
    c_cells = c_bad = c_sel = c_u_mis = c_u_zero = 0
    for gid, g in inputs['geos'].items():
        ser = shard_series(g['type'], gid)
        if ser is None: problems.append((gid, 'shard missing for an input geography')); continue
        pop = ser.get('acs5_b01001_population', {})
        need_n = needs_n(g['type'])
        for ind in [i for i in g['cells'] if i in ACS_IDS]:
            cell = g['cells'][ind]
            y = int(cell['year'].split('-')[-1])
            if cell['year'] != f'{y - 4}-{y}': problems.append((gid, ind, 'ACS vintage label', cell['year']))
            byrace = ser.get(ind, {}).get(y, {})
            for race, e in [('white', cell['ref'])] + list(cell['groups'].items()):
                c_cells += 1
                if race not in byrace: c_bad += 1; problems.append((gid, ind, race, 'ACS shard value missing', y)); continue
                v, mo = byrace[race]; pn = pop.get(y, {}).get(race, (None, None))[0]
                if e['v'] != v or e.get('m') != mo or e.get('n') != pn or e.get('s'): c_bad += 1; problems.append((gid, ind, race, 'ACS cell differs', e, (v, mo, pn)))
                fl = cv_flag(v, mo)
                # necessary condition only: a value with CV above 0.30 MUST carry the standard's `u` flag. The standard (lib/reliability.ts) also flags other cases (relative CI width, proportions near 0 or 100, zero values),
                # so a `u` flag on a lower-CV value is expected and only counted.
                if fl is True and not e.get('u'): c_u_mis += 1; problems.append((gid, ind, race, 'CV above 0.30 but not flagged u', round((mo / 1.645) / abs(v), 3)))
                if e.get('u') and not fl: c_u_zero += 1
    src_stats['acsShardCellsCompared'] = c_cells; src_stats['acsShardMismatches'] = c_bad; src_stats['acsCvAbove030NotFlagged'] = c_u_mis; src_stats['acsFlaggedByStandardBeyondCv'] = c_u_zero

# ---- Part D: REI by year (rei_trend.json), recomputed from the shards ----
def cv_flag(v, moe):  # ACS margin of error is 90 percent (z = 1.645); a value with CV above 0.30 must never be used
    if moe is None or v is None or v == 0: return None
    return (moe / 1.645) / abs(v) > 0.30
trend_stats = None
if args.trend:
    tr = json.load(open(args.data_trend if hasattr(args, 'data_trend') else D / 'rei_trend.json', encoding='utf8'))
    def shard_ser(level, gid):
        ser = {}
        for i, rc, yr, val, sup, meta in shard_rows(level, gid):
            if i not in ACS_IDS and i != 'acs5_b01001_population': continue
            if rc not in ['white'] + COMP: continue
            y = int(yr)
            if y < 2010 or sup or val is None: continue
            mo = meta.get('moe')
            ser.setdefault(i, {}).setdefault(y, {}).setdefault(rc, (val, mo))
        return ser
    t_pts = t_bad = 0
    th = tr['definition']['rule']
    if (th['MIN_DENOMINATOR'], th['MIN_GROUPS'], th['MIN_INDICATORS'], th['MIN_DOMAINS']) != (MIN_N, MIN_GROUPS, MIN_IND, MIN_DOM): problems.append(('trend rule drift', th))
    for gid, g in tr['geos'].items():
        ser = shard_ser(g['type'], gid); pop = ser.get('acs5_b01001_population', {}); need = needs_n(g['type'])
        latest_set = sorted(g['series'][-1]['domains'])
        for pt in g['series']:
            t_pts += 1; y = pt['year']
            doms = collections.defaultdict(list)
            ok = True
            for ind, races in pt['used'].items():
                br = ser.get(ind, {}).get(y, {})
                if 'white' not in br: ok = False; problems.append((gid, y, ind, 'trend: no White value in the shard')); break
                w, wm = br['white']
                wn = pop.get(y, {}).get('white', (None, None))[0]
                if w <= 0 or (need and (wn is None or wn < MIN_N)) or (cv_flag(w, wm) is True): ok = False; problems.append((gid, y, ind, 'trend: unusable White reference')); break
                par = []
                for r in races:
                    if r not in br: ok = False; problems.append((gid, y, ind, r, 'trend: group value missing')); break
                    v, mo = br[r]; n = pop.get(y, {}).get(r, (None, None))[0]
                    if (need and (n is None or n < MIN_N)) or (n is not None and n < MIN_N) or cv_flag(v, mo) is True: ok = False; problems.append((gid, y, ind, r, 'trend: group not reliable/large enough')); break
                    p_ = perf(v, w, meta[ind]['direction'])
                    if p_ is None: ok = False; break
                    par.append(100 * min(1.0, p_))
                if not ok: break
                if len(par) < MIN_GROUPS: ok = False; problems.append((gid, y, ind, 'trend: fewer than 2 groups')); break
                doms[meta[ind]['domain']].append(float(np.mean(par)))
            if not ok: t_bad += 1; continue
            dm = {d: float(np.mean(v)) for d, v in doms.items()}
            if any(len(v) < MIN_IND for v in doms.values()) or len(dm) < MIN_DOM: t_bad += 1; problems.append((gid, y, 'trend: below the domain/indicator minimums')); continue
            rei = float(np.mean(list(dm.values())))
            if abs(rei - pt['rei']) > 0.0051 or sorted(dm) != sorted(pt['domains']) or any(abs(dm[d] - pt['domains'][d]) > 0.0051 for d in dm) or pt['n_domains'] != len(dm):
                t_bad += 1; problems.append((gid, y, 'trend: REI differs', pt['rei'], round(rei, 2)))
            if pt['comparable'] != (sorted(dm) == latest_set): t_bad += 1; problems.append((gid, y, 'trend: comparable flag differs'))
    trend_stats = {'geographiesWithATrend': len(tr['geos']), 'pointsRecomputed': t_pts, 'differences': t_bad}

rated = [g for g, e in exp.items() if e['rated']]
print(json.dumps({'geographies': len(exp), 'rated': len(rated), 'notRated': len(exp) - len(rated), 'ranked': len(exp_rank), 'peerGroups': {f'{k[0]}:{k[1]}': len(v) for k, v in peers.items()}, 'sourceCheck': src_stats, 'trendCheck': trend_stats, 'problems': len(problems)}, indent=1))
for p in problems[:40]: print('DIFF', p)
sys.exit(1 if problems else 0)
