"""Per-series coverage table for topic-vital-deaths: first year, last year, years present, interior missing years and the reason, plus the row / size cost per file.
Usage: python -I scripts/data-pull/vital_deaths/build_series_years.py <fix-reports dir>
"""
import collections, csv, glob, gzip, json, os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
OUT = sys.argv[1]
REASON = {
    'nea_vital_cdi': 'CDC CDI publishes Nebraska mortality only for 2019-2022 (single years); earlier years do not exist in the source',
    'nea_vital_miov': 'MIOV begins in 2019 (source); trailing-twelve-month window not loaded; counties/tracts below the source threshold are modeled or suppressed',
    'nea_vital_vsrr': 'VSRR provisional drug counts begin 2015 (source); state drug cells with <10 deaths or low data quality are suppressed; 2026 is a partial year (not loaded)',
    'nea_vital_nchs_drug_poisoning': 'NCHS state drug poisoning tables end 2016; county model-based rates 2003-2021; no race detail for Nebraska',
    'nea_vital_usaleep': 'USALEEP is one pooled estimate for 2010-2015; NCHS has published nothing newer',
    'nea_vital_nchs_life': 'NCHS state life tables on data.cdc.gov exist for 2018-2021 only (sex detail, no race)',
    'nea_vital_chr': 'CHR publishes overlapping pooled windows by release (row year = last year of the window); life expectancy begins with the 2019 release, suicide with 2020, firearm 2017, overdose 2014',
    'nea_vital_pep': 'PEP: July-June estimate years; 2010 and 2020 cover April-June only (not loaded); Census API serves vintage 2019 only',
    'nea_vital_fars': 'NHTSA FARS annual files; 2024 is the newest published; race of deceased only from 2022 and mostly Unknown',
    'nea_vital_atlas': 'CDC Atlas smoothed county rates end 2019 (source); 2000-2009 not loaded (before 2010)',
    'nea_vital_nchs_weekly': 'NCHS weekly counts start 2014 (3yf8-kanr); 2023 is a partial year (to 2023-09-09) and 2024+ has no open weekly file',
    'nea_vital_covid': 'COVID-19 deaths: 2020 to 2023-09-23 final release (no later data)',
    'nea_vital_all_deaths': 'pooled 2020 to 2023-06-24',
}
def why(iid):
    for k, v in sorted(REASON.items(), key=lambda kv: -len(kv[0])):
        if iid.startswith(k): return v
    return ''
ser = collections.defaultdict(lambda: {'years': set(), 'n': 0, 'sup': 0, 'races': set(), 'file': ''})
cost = []
for fn in sorted(glob.glob(os.path.join(DATA, 'geo_indicators_health_vital_deaths_*.json'))):
    raw = open(fn, 'rb').read(); rows = json.loads(raw.decode('utf-8'))
    lv = collections.Counter(r['geography_level'] for r in rows)
    cost.append([os.path.basename(fn).replace('geo_indicators_health_vital_deaths_', ''), len(rows), dict(lv), round(len(raw) / 1e6, 2), round(len(gzip.compress(raw, 6)) / 1024)])
    for r in rows:
        s = ser[(r['indicator_id'], r['geography_level'])]
        y = r['year']; s['years'].add(str(y)); s['n'] += 1; s['sup'] += bool(r['suppressed']); s['races'].add(r['race_group']); s['file'] = os.path.basename(fn)
with open(os.path.join(OUT, 'coverage-ledger-vital-deaths-series-years.csv'), 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f); w.writerow(['indicator_id', 'level', 'first_year', 'last_year', 'n_years', 'missing_interior_years', 'rows', 'suppressed_rows', 'race_groups', 'reason_or_limit'])
    for (iid, lvl), s in sorted(ser.items()):
        ys = sorted(s['years'], key=lambda t: (len(t), t))
        ints = sorted(int(y) for y in ys if y.isdigit())
        miss = [str(y) for y in range(ints[0], ints[-1] + 1) if y not in ints] if ints and len(ints) == len(ys) else []
        w.writerow([iid, lvl, ys[0], ys[-1], len(ys), ' '.join(miss) if miss else ('windows/pooled: not annual' if len(ints) != len(ys) else ''), s['n'], s['sup'], ' '.join(sorted(s['races'])), why(iid)])
json.dump(cost, open(os.path.join(OUT, 'topic-vital-deaths-file-cost.json'), 'w'), indent=1)
for c in cost: print(c)
print('series', len(ser))
