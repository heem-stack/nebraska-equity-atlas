"""Ingest a CSV that a person exported by hand from State Cancer Profiles (statecancerprofiles.cancer.gov) -> staged county rows.

WHY MANUAL: statecancerprofiles.cancer.gov/robots.txt disallows /incidencerates/ and /deathrates/ for automated clients, so the site is NOT
fetched by any script here. A person opens the table (Nebraska, 'By County'), picks cancer site / race / sex / age and clicks 'Download data (CSV)'.
This script only reads the file they saved. Nothing in this repository downloads from State Cancer Profiles.

USAGE
  python -I scripts/data-pull/cancer/ingest_scp_export.py FILE.csv --kind incidence|mortality|latestage|screening --site lung_bronchus \
      --race all --sex both --years 2018-2022 [--out geo_indicators_cancer_scp_<name>.json]

EXPECTED LAYOUT (documented SCP export; the parser is header-driven, not column-position driven, and has only been tested on a synthetic file in this
layout because no real export was available to this session): a few description lines, then a header row whose first cells are 'County' and 'FIPS',
then one row per county ('Nebraska' state row and U.S. row may be present), then footnote lines. Rate columns are recognised by header text:
  'Age-Adjusted ... Rate' (or 'Percent' / 'Rate' for latestage/screening), 'Lower 95% Confidence Interval', 'Upper 95% Confidence Interval',
  'Average Annual Count', 'Recent Trend', 'Recent 5-Year Trend ... in ... Rates'.
Values '*', '**', '~', 'x', 'n/a', '' are source suppression -> value null + reason (never 0). Footnote markers such as '(8)' after a number are stripped.
Output ids: cancer.scp_<kind>.<site>[_<race>][_male|_female] ; source 'State Cancer Profiles (manual export)'; domain health; level county (+ state row if present).
"""
import argparse, csv, io, json, os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
SUPP = {'', '*', '**', '~', 'x', 'n/a', 'na', '-', '--', '***'}
KIND = {'incidence': ('rate_per_100k', 'Incidence rate (age-adjusted, State Cancer Profiles)'), 'mortality': ('rate_per_100k', 'Death rate (age-adjusted, State Cancer Profiles)'),
        'latestage': ('percent', 'Late-stage share of diagnoses (State Cancer Profiles)'), 'screening': ('percent', 'Screening prevalence (State Cancer Profiles)')}
RACE = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'aian': 'Native American', 'asian': 'Asian American', 'nhpi': 'Pacific Islander'}


def num(s):
    s = (s or '').strip().replace(',', '')
    if s.lower() in SUPP:
        return None
    m = re.match(r'^-?\d+(\.\d+)?', s)
    return float(m.group(0)) if m else None


def parse(text, kind, site, race, sex, years, ne_names=None):
    rows = list(csv.reader(io.StringIO(text)))
    hi = next((i for i, r in enumerate(rows) if len(r) > 2 and r[0].strip().lower() == 'county' and r[1].strip().lower() == 'fips'), None)
    if hi is None:
        raise SystemExit('no header row with County, FIPS found: is this a State Cancer Profiles county export?')
    head = [h.strip().lower() for h in rows[hi]]

    def col(*keys, notkeys=()):
        for i, h in enumerate(head):
            if all(k in h for k in keys) and not any(n in h for n in notkeys):
                return i
        return None
    c_val = col('age-adjusted', 'rate', notkeys=('lower', 'upper', 'trend')) if kind in ('incidence', 'mortality') else col('percent', notkeys=('lower', 'upper', 'trend'))
    if c_val is None:
        c_val = col('rate', notkeys=('lower', 'upper', 'trend')) or col('percent', notkeys=('lower', 'upper', 'trend'))
    c_lo, c_hi = col('lower', '95%', notkeys=('trend',)), col('upper', '95%', notkeys=('trend',))
    c_cnt = col('average annual count')
    c_trend = col('recent trend', notkeys=('5-year',))
    if c_val is None:
        raise SystemExit('could not find the rate/percent column in the header: ' + str(rows[hi]))
    unit, base = KIND[kind]
    iid = f'cancer.scp_{kind}.{site}' + ('' if race == 'all' else '_' + race) + {'both': '', 'male': '_male', 'female': '_female'}[sex]
    out = []
    for r in rows[hi + 1:]:
        if not r or not r[0].strip():
            break
        fips = re.sub(r'\D', '', r[1] if len(r) > 1 else '')
        if len(fips) != 5 or not fips.startswith('31'):
            continue
        v = num(r[c_val]) if c_val < len(r) else None
        row = {'indicator_id': iid, 'indicator': f'{site.replace("_", " ").capitalize()} {base}', 'domain': 'health', 'geography_id': fips, 'geography_level': 'county',
               'geography_name': r[0].strip(), 'race_group': race, 'raceth_label': RACE[race], 'sex': sex, 'measure': unit, 'unit': unit, 'year': years,
               'source': 'State Cancer Profiles (manual export)'}
        if v is None:
            row.update({'value': None, 'suppressed': True, 'suppression_reason': 'low_n'})
        else:
            row.update({'value': v, 'suppressed': False})
            if c_lo is not None and c_hi is not None and num(r[c_lo]) is not None and num(r[c_hi]) is not None:
                row.update({'ci_low': num(r[c_lo]), 'ci_high': num(r[c_hi]), 'moe_level': 0.95})
            if c_cnt is not None and num(r[c_cnt]) is not None:
                row['avg_annual_count'] = num(r[c_cnt])
            if c_trend is not None and r[c_trend].strip():
                row['recent_trend'] = r[c_trend].strip().lower()
        out.append(row)
    if not out:
        raise SystemExit('no Nebraska county rows (FIPS 31xxx) found')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file'); ap.add_argument('--kind', required=True, choices=sorted(KIND)); ap.add_argument('--site', required=True)
    ap.add_argument('--race', default='all', choices=sorted(RACE)); ap.add_argument('--sex', default='both', choices=['both', 'male', 'female'])
    ap.add_argument('--years', required=True); ap.add_argument('--out')
    a = ap.parse_args()
    rows = parse(open(a.file, encoding='utf-8-sig').read(), a.kind, a.site, a.race, a.sex, a.years)
    fn = a.out or f'geo_indicators_cancer_scp_{a.kind}_{a.site}_{a.race}_{a.sex}.json'
    with open(os.path.join(OUT, fn), 'w', encoding='utf-8') as f:
        f.write(json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    print(fn, len(rows), 'rows;', sum(r['suppressed'] for r in rows), 'suppressed')


if __name__ == '__main__':
    main()
