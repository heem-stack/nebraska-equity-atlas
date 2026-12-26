"""Live re-check of package vera_county_jail: re-download incarceration_trends_county.csv from GitHub (in memory), re-extract Nebraska rows and compare every package row
(value or raw value, numerator, denominator) plus the Black/White ratio rows; also reports the latest commit touching the file (GitHub API, no auth).
Usage: python -I vera_county_validate.py <package_dir>"""
import csv, io, json, sys, urllib.request
PK = sys.argv[1]; rows = json.load(open(PK + '/rows.json'))
H = {'User-Agent': 'stat-accuracy-audit/1.0'}
raw = urllib.request.urlopen(urllib.request.Request('https://raw.githubusercontent.com/vera-institute/incarceration-trends/main/incarceration_trends_county.csv', headers=H), timeout=300).read().decode('utf-8-sig')
try:
    c = json.load(urllib.request.urlopen(urllib.request.Request('https://api.github.com/repos/vera-institute/incarceration-trends/commits?path=incarceration_trends_county.csv&per_page=1', headers=H), timeout=60))[0]
    commit = (c['sha'][:10], c['commit']['committer']['date'])
except Exception as e: commit = str(e)[:80]
rd = csv.reader(io.StringIO(raw)); h = next(rd); ix = {k: i for i, k in enumerate(h)}
src = {}
for r in rd:
    if r[ix['state_abbr']] == 'NE' and 2010 <= int(r[0]) <= 2023: src[(r[ix['county_fips']].zfill(5), int(r[0]))] = r
K = {'all': 'total', 'black': 'black', 'white': 'white', 'hispanic': 'latinx', 'aian': 'native', 'asian': 'aapi'}
f = lambda r, c: float(r[ix[c]]) if r[ix[c]].strip() != '' else None
bad = 0; n = 0; ex = []
for p in rows:
    if p['indicator_id'] != 'criminal_justice.jail_rate_per100k_race': continue
    r = src[(p['geography_id'], p['year'])]; k = K[p['race_group']]
    rate = f(r, f'{k}_jail_pop_rate'); pop = f(r, f'{k}_pop_15to64'); jp = f(r, 'total_jail_pop' if k == 'total' else f'{k}_jail_pop')
    pv = p['raw_value_suppressed'] if p['suppressed'] else p['value']
    ok = rate is not None and abs(pv - rate) < 1e-9 and p['numerator'] == jp and p['denominator'] == pop and ((pop < 100) == p['suppressed']); n += 1
    if not ok: bad += 1; ex.append((p['geography_id'], p['year'], p['race_group'], pv, rate))
nb = 0
for p in rows:
    if p['indicator_id'] != 'criminal_justice.jail_disparity_ratio_black_white': continue
    r = src[(p['geography_id'], p['year'])]; b, w = f(r, 'black_jail_pop_rate'), f(r, 'white_jail_pop_rate'); n += 1
    if abs(round(b / w, 4) - p['value']) > 1e-9: bad += 1; ex.append(('ratio', p['geography_id'], p['year']))
# coverage: every published (county, year, group) rate in Vera appears in the package
pk = {(p['geography_id'], p['year'], p['race_group']) for p in rows if p['indicator_id'] == 'criminal_justice.jail_rate_per100k_race'}
miss = 0
for (fips, y), r in src.items():
    for g, k in K.items():
        if f(r, f'{k}_jail_pop_rate') is not None and (fips, y, g) not in pk: miss += 1
print(json.dumps({'vera_county_file_latest_commit': commit, 'ne_county_years_in_source': len(src), 'rows_checked': n, 'mismatches': bad, 'published_cells_missing_from_package': miss, 'examples_bad': ex[:5]}, indent=1))
json.dump({'vera_county_file_latest_commit': commit, 'rows_checked': n, 'mismatches': bad, 'published_cells_missing_from_package': miss}, open(PK + '/validation_live.json', 'w'), indent=1)
