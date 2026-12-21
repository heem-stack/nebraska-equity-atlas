"""CPS Voting & Registration Supplement (Nov), Nebraska, by race - Census API microdata (/data/{yr}/cps/voting/nov).

Universe = U.S. citizens 18+ (PRCITSHP 1-4, PRTAGE>=18).  Following Census's own published tables, non-responses
(-1/-2/-3/-9 on PES1/PES2) stay in the denominator and count as 'did not vote' / 'not registered'.
  turnout      = sum(w | PES1==1)  / sum(w)      registered = sum(w | PES1==1 or PES2==1) / sum(w)   [PES2 (registered?) is asked only of non-voters; voters are registered by definition]      weight = PWSSWGT
Race (mutually exclusive, canonical): hispanic = PEHSPNON 1 (any race); white = White-only & non-Hispanic; black / aian / asian /
nhpi = single-race-only (any ethnicity, as in ACS race-alone tables); multiracial = PTDTRACE >= 6.   'all' = everyone in universe.
Precision: replicate weights are NOT available through the API, so moe_95_approx uses an SRS formula inflated by an assumed design
effect (2.0); treat it as indicative.  Cells with n < 30 respondents are suppressed.
Output (cache): scripts/data-pull/.cache/justice/cps_voting.json
Run: python 06_census_cps_voting.py
"""
import sys, math
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

ck = key('CENSUS_API_KEY')
YEARS = [2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024]
DEFF = 2.0
SLUG = {'1': 'white_alone', '2': 'black', '3': 'aian', '4': 'asian', '5': 'nhpi'}

def race_slug(ptd, hisp):
    if hisp == '1': return 'hispanic'
    ptd = str(int(ptd))
    if ptd == '1': return 'white'
    if ptd in SLUG: return SLUG[ptd]
    if int(ptd) >= 6: return 'multiracial'
    return None

recs = {}        # year -> list of (slug, w, voted, reg)
res = {}
for y in YEARS:
    try:
        rows = get(f'https://api.census.gov/data/{y}/cps/voting/nov',
                   params={'get': ('STATE' if y >= 2024 else 'GESTFIPS') + ',PWSSWGT,PTDTRACE,PEHSPNON,PRCITSHP,PRTAGE,PES1,PES2'},
                   secret_param=('key', ck), timeout=180)
    except Exception as e:
        print(y, 'ERR', str(e)[:150]); res[str(y)] = {'error': str(e)[:150]}; continue
    h = rows[0]; si = 0
    ix = {c: h.index(c) for c in ['PWSSWGT', 'PTDTRACE', 'PEHSPNON', 'PRCITSHP', 'PRTAGE', 'PES1', 'PES2']}
    recs[y] = []
    for r in rows[1:]:
        if r[si] not in ('31', '31.0'): continue
        try:
            age = int(r[ix['PRTAGE']]); cit = int(r[ix['PRCITSHP']]); w = float(r[ix['PWSSWGT']])
        except ValueError:
            continue
        if age < 18 or cit not in (1, 2, 3, 4) or w <= 0: continue
        recs[y].append((race_slug(r[ix['PTDTRACE']], r[ix['PEHSPNON']]), w, 1 if r[ix['PES1']] == '1' else 0, 1 if (r[ix['PES1']] == '1' or r[ix['PES2']] == '1') else 0))   # registered = voted OR registered-nonvoter (PES2 is asked only of non-voters)

def summarize(records):
    acc = {}
    for slug, w, v, g in records:
        for k in ('all', slug):
            if k is None: continue
            a = acc.setdefault(k, {'n': 0, 'w': 0.0, 'wv': 0.0, 'wr': 0.0, 'w2': 0.0})
            a['n'] += 1; a['w'] += w; a['wv'] += w * v; a['wr'] += w * g; a['w2'] += w * w
    out = {}
    for k, a in acc.items():
        neff = a['w'] ** 2 / a['w2']; pv = a['wv'] / a['w']; pr = a['wr'] / a['w']
        z = lambda p: round(1.96 * math.sqrt(DEFF * p * (1 - p) / neff) * 100, 2)
        out[k] = {'n': a['n'], 'n_eff': round(neff, 1), 'turnout_pct': round(pv * 100, 2), 'turnout_moe95_approx': z(pv),
                  'registered_pct': round(pr * 100, 2), 'registered_moe95_approx': z(pr)}
    return out

for y, rr in recs.items():
    res[str(y)] = summarize(rr)
    print(y, len(rr), {k: (v['n'], v['turnout_pct']) for k, v in res[str(y)].items()}, flush=True)

# pooled cycles: every election gets equal total weight (weights normalised to sum 1 within year) so large-sample years do not dominate
def pooled(years):
    pr = []
    for y in years:
        if y not in recs: continue
        tot = sum(w for _, w, _, _ in recs[y])
        pr += [(s, w / tot * 1000.0, v, g) for s, w, v, g in recs[y]]
    return summarize(pr)
POOL = {'presidential_2008_2024': [2008, 2012, 2016, 2020, 2024], 'midterm_2010_2022': [2010, 2014, 2018, 2022]}
pooled_out = {k: pooled(v) for k, v in POOL.items()}
for k, v in pooled_out.items(): print(k, {r: (x['n'], x['turnout_pct']) for r, x in v.items()})
(CACHE / 'cps_voting.json').write_text(json.dumps({'pulled_at': now_iso(), 'deff_assumed': DEFF, 'years': res, 'pooled': pooled_out, 'pool_defs': POOL}), encoding='utf8')
