"""Package 3: Vera Incarceration Trends v3.1 (March/April 2026 release) state file -> Nebraska jail rates by race.
Source file is byte-identical (git blob ed751b81a485) to github.com/vera-institute/incarceration-trends main (commit a8ea661256, 2026-04-09).
Usage: python -I vera_jail.py <out_dir>"""
import csv, json, os, sys
OUT = sys.argv[1]
SRC = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/vera_dl/incarceration_trends_state.csv'
ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
rd = list(csv.reader(open(SRC, encoding='utf-8-sig'))); h = rd[0]; ix = {c: i for i, c in enumerate(h)}
ne = {int(r[0]): r for r in rd[1:] if r[2] == 'NE'}
def g(y, c):
    s = ne[y][ix[c]].strip(); return float(s) if s != '' else None
SRCS = 'Vera Institute of Justice, Incarceration Trends v3.1 (incarceration_trends_state.csv, March 2026 release; repo commit a8ea661256 of 2026-04-09)'
VINT = 'Vera Incarceration Trends v3.1 (03-2026); jail population by race: BJS COJ/ASJ/MCI plus Vera state/local sources; rates per 100,000 residents aged 15-64 of the same race (SEER bridged-race/origin populations, forward-filled after 2023)'
def row(iid, label, race, rl, y, val, unit, num=None, den=None, geo_name='Nebraska'):
    return {'indicator_id': iid, 'indicator': label, 'domain': 'criminal_justice', 'geography_level': 'state', 'geography_id': '31', 'geography_name': geo_name, 'race_group': race, 'raceth_label': rl,
            'year': y, 'period': str(y), 'value': val, 'unit': unit, 'numerator': num, 'denominator': den, 'moe': None, 'suppressed': val is None,
            'suppression_reason': None if val is not None else 'not_published_by_vera', 'quality_flag': None, 'source': SRCS, 'vintage': VINT, 'pulled_by': 'stat-apidata-fixdata'}
G = {'black': ('black', 'Black', 'Black'), 'white': ('white', 'White', 'White'), 'latinx': ('hispanic', 'Latino (Vera "Latinx")', 'Latinx'), 'native': ('aian', 'Native American (Vera "Native")', 'Native'),
     'aapi': ('asian', 'Asian American / Pacific Islander (Vera "AAPI")', 'AAPI')}
main, extra, ratio, vera23, mp = [], [], [], [], []
served = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '_served_jail_snapshot.json'))) if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), '_served_jail_snapshot.json')) else {}
for y in range(2010, 2024):
    for k, (slug, rl, vl) in G.items():
        rate, jp, pp = g(y, f'{k}_jail_pop_rate'), g(y, f'{k}_jail_pop'), g(y, f'{k}_pop_15to64')
        if rate is None: continue
        # integrity: published rate == jail_pop / pop_15to64 * 1e5
        assert abs(jp / pp * 1e5 - rate) < 0.011, (y, k, rate, jp / pp * 1e5)
        r = row('criminal_justice.jail_rate_per100k_race', 'Jail incarceration rate', slug, rl, y, rate, 'rate_per_100k', jp, pp)
        (main if k in ('black', 'white') else extra).append(r)
    b, w = g(y, 'black_jail_pop_rate'), g(y, 'white_jail_pop_rate')
    ratio.append(row('criminal_justice.jail_disparity_ratio_black_white', 'Black-to-White jail incarceration rate ratio', 'black', 'Black', y, round(b / w, 4), 'ratio', b, w))
for k in ('black', 'white'):
    slug, rl, vl = G[k]
    vera23.append(row('jail_rate_vera', 'Jail incarceration rate (Vera)', slug, rl, 2023, g(2023, f'{k}_jail_pop_rate'), 'rate_per_100k', g(2023, f'{k}_jail_pop'), g(2023, f'{k}_pop_15to64')))
rows = main + ratio + vera23
os.makedirs(OUT, exist_ok=True)
json.dump(rows, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
json.dump(extra, open(os.path.join(OUT, 'rows_optional_additional_groups.json'), 'w'), indent=1)
print(len(main), len(ratio), len(vera23), len(extra))
