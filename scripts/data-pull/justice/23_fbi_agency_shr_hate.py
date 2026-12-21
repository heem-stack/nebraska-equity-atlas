"""FBI CDE per-agency Supplementary Homicide (SHR) and hate-crime reports for every county-mapped Nebraska agency, two 5-year windows -> cache fbi_agency_shr_hate.json.
Keyless route https://cde.ucr.cjis.gov/LATEST/{shr|hate-crime}/agency/{ORI}?type=totals&from=MM-YYYY&to=MM-YYYY .  NIBRS victim/offender per agency returns null for Nebraska (not pulled)."""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8')); meta = fa['agencies']; W = fa['windows']
oris = sorted(o for o, m in meta.items() if m.get('fips'))
jobs = [(k, o, w) for k in ('shr', 'hate-crime') for o in oris for w in W]
print(len(jobs), 'calls', flush=True)
res = {}; errs = []
def one(j):
    k, ori, w = j; f, t = W[w]
    try:
        d = get(f'https://cde.ucr.cjis.gov/LATEST/{k}/agency/{ori}', params={'type': 'totals', 'from': f, 'to': t}, timeout=90, retries=4, min_gap=0.4)
        if k == 'shr': out = {'victim_race': d['victim']['race'], 'victim_ethnicity': d['victim']['ethnicity'], 'offender_race': d['offender']['race'], 'offender_ethnicity': d['offender']['ethnicity']}
        else: out = {'offender_race': d['bias_section']['offender_race'], 'offender_ethnicity': d['bias_section']['offender_ethnicity'], 'bias': d['incident_section']['bias']}
        return j, out, None
    except Exception as e: return j, None, str(e)[:100]
n = 0
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    for j, out, e in ex.map(one, jobs):
        n += 1
        if e: errs.append((j, e))
        else: res.setdefault(j[1], {}).setdefault(j[2], {})[j[0]] = out
        if n % 200 == 0: print(n, 'errs', len(errs), flush=True)
(CACHE / 'fbi_agency_shr_hate.json').write_text(json.dumps({'pulled_at': now_iso(), 'data': res, 'errors': errs}), encoding='utf8')
print('done', n, 'errors', len(errs), errs[:3])
