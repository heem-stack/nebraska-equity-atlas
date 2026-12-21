"""FBI Crime Data Explorer (api.usa.gov/crime/fbi/cde, api.data.gov key) - Nebraska STATE level, 1991-2025.

Per year it pulls (all raw responses cached, key never stored):
  /arrest/state/NE/all?type=totals   -> 'Arrestee Race' counts (all offenses), sex, offense breakdown
  /arrest/state/NE/all?type=counts   -> monthly 'Percent of Population Coverage' (reporting-agency coverage)
  /hate-crime/state/NE               -> incident_section.bias (anti-<group> incidents), bias_section.offense_type
Output (cache): scripts/data-pull/.cache/justice/fbi_state.json
Run:  python 02_fbi_cde_state.py [first_year] [last_year]
"""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

dk = key('DATA_GOV_API_KEY')
B = 'https://api.usa.gov/crime/fbi/cde'
Y0 = int(sys.argv[1]) if len(sys.argv) > 1 else 1991
Y1 = int(sys.argv[2]) if len(sys.argv) > 2 else 2025
OUTP = CACHE / 'fbi_state.json'

def call(path, q):
    return get(B + path, params=q, secret_param=('API_KEY', dk), timeout=90, retries=5, min_gap=0.2)

def one_year(y):
    rng = {'from': f'01-{y}', 'to': f'12-{y}'}
    res = {'year': y}
    try:
        t = call('/arrest/state/NE/all', {**rng, 'type': 'totals'})
        res['race'] = t.get('Arrestee Race'); res['sex'] = t.get('Arrestee Sex'); res['offense_category'] = t.get('Offense Category')
    except Exception as e: res['race_err'] = str(e)[:200]
    try:
        c = call('/arrest/state/NE/all', {**rng, 'type': 'counts'})
        cov = (c.get('tooltips') or {}).get('Percent of Population Coverage', {}).get('Nebraska') or {}
        v = [x for x in cov.values() if x is not None]
        res['coverage_pct_mean'] = round(sum(v) / len(v), 2) if v else None
        res['coverage_months'] = len(v)
        pop = (c.get('populations') or {}).get('population', {}).get('Nebraska') or {}
        res['fbi_population'] = next(iter(pop.values()), None) if pop else None
        act = (c.get('actuals') or {}).get('Nebraska Arrests') or {}
        res['arrests_total_monthly_sum'] = sum(x for x in act.values() if x is not None) if act else None
    except Exception as e: res['cov_err'] = str(e)[:200]
    try:
        h = call('/hate-crime/state/NE', rng)
        res['hate_bias'] = (h.get('incident_section') or {}).get('bias')
        res['hate_offense'] = (h.get('bias_section') or {}).get('offense_type')
    except Exception as e: res['hate_err'] = str(e)[:200]
    return res

if __name__ == '__main__':
    years = list(range(Y0, Y1 + 1))
    out = {}
    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        for r in ex.map(one_year, years):
            out[str(r['year'])] = r
            print(r['year'], 'race' in r, 'cov', r.get('coverage_pct_mean'), 'hate' , r.get('hate_bias') is not None,
                  [k for k in r if k.endswith('_err')], flush=True)
    OUTP.write_text(json.dumps({'pulled_at': now_iso(), 'source': 'FBI CDE api.usa.gov/crime/fbi/cde', 'years': out}), encoding='utf8')
    print('saved', OUTP.name)
