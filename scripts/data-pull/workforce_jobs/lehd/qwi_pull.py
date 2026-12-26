"""Stage 1 (network): pull raw QWI responses into the key-free cache. Resumable (a cached call costs nothing); <= 2 requests/s.
Datasets: timeseries/qwi/rh (race x ethnicity) and timeseries/qwi/sa (sex x age group x education). Nebraska (state:31), state and every county,
industry 00 (all) unless the task is the sector back-fill, ownercode A05 (all private + government, QWI 'all ownership').
Usage: python qwi_pull.py [rh] [sa] [ind] [--years 2010-2025]"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

BASE = 'https://api.census.gov/data/timeseries/qwi'
RH_COMBOS = {'all': ('A0', 'A0'), 'white': ('A1', 'A1'), 'black': ('A2', 'A1'), 'aian': ('A3', 'A1'), 'asian': ('A4', 'A1'),
             'nhpi': ('A5', 'A1'), 'multiracial': ('A7', 'A1'), 'hispanic': ('A0', 'A2')}   # race alone x NON-Hispanic, except Hispanic = any race
RH_VARS = ['Emp', 'EmpS', 'EarnS', 'EarnHirNS', 'HirA', 'Sep', 'TurnOvrS', 'Payroll', 'FrmJbGn', 'FrmJbLs']
SA_VARS = ['Emp', 'EarnS', 'HirA', 'Sep', 'TurnOvrS']
SA_GROUPS = ([('sex', s, {'sex': s, 'agegrp': 'A00', 'education': 'E0'}) for s in ('0', '1', '2')] +
             [('age', a, {'sex': '0', 'agegrp': a, 'education': 'E0'}) for a in ['A00'] + [f'A0{i}' for i in range(1, 9)]] +
             [])
SE_GROUPS = [('edu', e, {'sex': '0', 'education': e}) for e in ('E0', 'E1', 'E2', 'E3', 'E4', 'E5')]   # education lives in the QWI 'se' dataset (sex x education), not 'sa'
SECTORS = ['11', '21', '22', '23', '31-33', '42', '44-45', '48-49', '51', '52', '53', '54', '55', '56', '61', '62', '71', '72', '81', '92']
GEOS = (('state', {'for': 'state:31'}), ('county', {'for': 'county:*', 'in': 'state:31'}))
# QWI sector codes in the API are 2-digit with ranges written as in the existing pulls ('31-33'); the API accepts them as such.


def get_param(vars_):
    return ','.join(vars_ + ['s' + v for v in vars_])


def call(ds, extra, vars_, y, q, geo):
    p = {'get': get_param(vars_), 'year': str(y), 'quarter': str(q), 'ownercode': 'A05', **geo, **extra}
    return C.census_json(f'{BASE}/{ds}', p, f'qwi{ds}')


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('tasks', nargs='*', default=['rh', 'sa', 'ind']); ap.add_argument('--years', default='2010-2025')
    ap.add_argument('--ind-years', default='2010-2014'); a = ap.parse_args()
    y0, _, y1 = a.years.partition('-'); years = list(range(int(y0), int(y1) + 1))
    i0, _, i1 = a.ind_years.partition('-'); iyears = list(range(int(i0), int(i1) + 1))
    n = 0
    def tick(tag):
        nonlocal n
        n += 1
        if n % 200 == 0:
            print(f'  {tag}: {n} calls done', file=sys.stderr, flush=True)
    if 'rh' in a.tasks:
        for y in years + [2026]:
            for q in ((1,) if y == 2026 else (1, 2, 3, 4)):
                for race, (rc, ec) in RH_COMBOS.items():
                    for gn, geo in GEOS:
                        call('rh', {'race': rc, 'ethnicity': ec, 'industry': '00'}, RH_VARS, y, q, geo); tick('rh')
        print('rh done', file=sys.stderr, flush=True)
    if 'sa' in a.tasks:
        for y in years + [2026]:
            for q in ((1,) if y == 2026 else (1, 2, 3, 4)):
                for dim, code, ex in SA_GROUPS:
                    for gn, geo in GEOS:
                        call('sa', {**ex, 'industry': '00'}, SA_VARS, y, q, geo); tick('sa')
        for y in years + [2026]:
            for q in ((1,) if y == 2026 else (1, 2, 3, 4)):
                for dim, code, ex in SE_GROUPS:
                    for gn, geo in GEOS:
                        call('se', {**ex, 'industry': '00'}, SA_VARS, y, q, geo); tick('se')
        print('sa done', file=sys.stderr, flush=True)
    if 'own' in a.tasks:   # all-ownership (A00, includes government) employment and earnings by race, state + county
        for y in years + [2026]:
            for q in ((1,) if y == 2026 else (1, 2, 3, 4)):
                for race, (rc, ec) in RH_COMBOS.items():
                    for gn, geo in GEOS:
                        call('rh', {'race': rc, 'ethnicity': ec, 'industry': '00', 'ownercode': 'A00'}, ['Emp', 'EarnS'], y, q, geo); tick('own')
        print('own done', file=sys.stderr, flush=True)
    if 'ind' in a.tasks:
        for y in iyears:
            for q in (1, 2, 3, 4):
                for sec in SECTORS:
                    for race, (rc, ec) in RH_COMBOS.items():
                        for gn, geo in GEOS:
                            call('rh', {'race': rc, 'ethnicity': ec, 'industry': sec}, ['Emp', 'EarnS'], y, q, geo); tick('ind')
        print('ind done', file=sys.stderr, flush=True)


if __name__ == '__main__':
    main()
