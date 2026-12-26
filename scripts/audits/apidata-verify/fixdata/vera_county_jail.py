"""stat-apidata-fixdata (justice): Vera Incarceration Trends v3.1 COUNTY file -> Nebraska county jail incarceration rates by race, 2010-2023.
Extends the state ids criminal_justice.jail_rate_per100k_race / criminal_justice.jail_disparity_ratio_black_white (package vera_jail_current) to the county level,
the other geography level Vera publishes. Source: incarceration_trends_county.csv (github.com/vera-institute/incarceration-trends, main; v3.1 March 2026).
Rate = Vera's published {race}_jail_pop_rate (per 100,000 residents aged 15-64 of the same race); asserted equal to jail_pop / pop_15to64 * 1e5 (0.011).
Suppression (reliability standard): group population aged 15-64 under 100 -> suppressed (low_n), raw value kept; jail population under 10 -> flag small_count_lt10_unstable.
Blank Vera cells are not emitted (Vera publishes nothing to report). Usage: python -I vera_county_jail.py <out_dir>"""
import csv, json, os, sys
OUT = sys.argv[1]
SRC = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/vera_dl/incarceration_trends_county.csv'
rd = csv.reader(open(SRC, encoding='utf-8-sig')); h = next(rd); ix = {c: i for i, c in enumerate(h)}
SRCS = 'Vera Institute of Justice, Incarceration Trends v3.1 (incarceration_trends_county.csv, March 2026 release)'
VINT = 'Vera Incarceration Trends v3.1 (03-2026); jail population by race: BJS COJ/ASJ/MCI plus Vera county collections; rate per 100,000 residents aged 15-64 of the same race (SEER bridged-race/origin populations, forward-filled after 2023)'
G = {'total': ('all', 'All', 'All'), 'black': ('black', 'Black', 'Black'), 'white': ('white', 'White', 'White'), 'latinx': ('hispanic', 'Hispanic/Latino', 'Latinx'), 'native': ('aian', 'American Indian/Alaska Native', 'Native'), 'aapi': ('asian', 'Asian American / Pacific Islander (Vera AAPI)', 'AAPI')}
CODE = {'all': '00', 'white': '01', 'black': '02', 'hispanic': '03', 'asian': '04', 'aian': '05'}
def f(row, c):
    s = row[ix[c]].strip(); return float(s) if s != '' else None
rows = []; ratio = []; names = {}
for r in rd:
    if r[ix['state_abbr']] != 'NE': continue
    y = int(r[0])
    if y < 2010 or y > 2023: continue
    fips = r[ix['county_fips']].zfill(5); cn = r[ix['county_name']]; names[fips] = cn
    rates = {}
    for k, (slug, rl, vl) in G.items():
        rate = f(r, f'{k}_jail_pop_rate'); pop = f(r, f'{k}_pop_15to64'); jp = f(r, 'total_jail_pop' if k == 'total' else f'{k}_jail_pop')
        if rate is None: continue
        assert pop and jp is not None and abs(jp / pop * 1e5 - rate) < 0.011, (fips, y, k, rate, jp, pop)
        low = pop < 100; flags = []
        if low: flags.append('group_population_15to64_under_100_suppressed')
        if jp < 10 and not low: flags.append('small_count_lt10_unstable')
        rates[k] = (rate, low)
        d = {'indicator_id': 'criminal_justice.jail_rate_per100k_race', 'indicator': 'Jail incarceration rate', 'domain': 'criminal_justice', 'geo_type': 'county', 'geography_level': 'county', 'geography_id': fips, 'geo_code_long': fips, 'geography_name': cn,
             'race_group': slug, 'raceth': CODE[slug], 'raceth_label': rl, 'year': y, 'period': str(y), 'value': None if low else rate, 'unit': 'per_100k', 'numerator': jp, 'denominator': pop, 'suppressed': low,
             'source': SRCS, 'vintage': VINT, 'pulled_by': 'stat-apidata-fixdata'}
        if low: d['suppression_reason'] = 'low_n'; d['raw_value_suppressed'] = rate
        if flags: d['quality_flag'] = '; '.join(flags)
        rows.append(d)
    if 'black' in rates and 'white' in rates and rates['white'][0] > 0 and not rates['black'][1] and not rates['white'][1]:
        b, w = rates['black'][0], rates['white'][0]
        ratio.append({'indicator_id': 'criminal_justice.jail_disparity_ratio_black_white', 'indicator': 'Black-to-White jail incarceration rate ratio', 'domain': 'criminal_justice', 'geo_type': 'county', 'geography_level': 'county', 'geography_id': fips, 'geo_code_long': fips, 'geography_name': cn,
                      'race_group': 'black', 'raceth': '02', 'raceth_label': 'Black', 'year': y, 'period': str(y), 'value': round(b / w, 4), 'unit': 'ratio', 'numerator': b, 'denominator': w, 'suppressed': False, 'source': SRCS, 'vintage': VINT, 'pulled_by': 'stat-apidata-fixdata'})
out = rows + ratio
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'rows.json'), 'w'), separators=(',', ':'))
import collections
print(len(rows), len(ratio), len(out), 'rows', len(json.dumps(out, separators=(',', ':'))) // 1024, 'KB')
print(collections.Counter((r['race_group'], r['suppressed']) for r in rows))
print(len(names), 'counties;', min(r['year'] for r in rows), max(r['year'] for r in rows))
