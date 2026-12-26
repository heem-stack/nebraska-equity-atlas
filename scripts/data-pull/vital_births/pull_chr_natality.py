"""County Health Rankings & Roadmaps: natality and infant/child outcome measures for Nebraska, every annual release.

Source: CHR&R national analytic CSV files (countyhealthrankings.org, 'Data & Documentation'), releases 2010-2025 plus the
Supplemental Data Release of 2026-03-25. Public download, no key. Citation: University of Wisconsin Population Health
Institute, County Health Rankings & Roadmaps.

Measures (CHR variable id): v037 low birth weight (% of live births under 2,500 g), v014 teen births (births per 1,000
females 15-19), v129 infant mortality (deaths per 1,000 live births). Child mortality (v128) belongs to topic-vital-deaths.
Every value is a POOLED multi-year estimate (data window listed in WINDOWS, taken from the publisher's analytic
documentation / data-source tables for each release). Windows of consecutive releases overlap by 5-6 years: do not treat
them as independent observations.

All-race rows carry numerator, denominator and the 95% interval. Race rows carry value and 95% interval only (the
file publishes no counts for them). A blank cell means CHR does not publish a value (small numbers); no row is created.
"""
import collections
import csv
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

D = 'https://www.countyhealthrankings.org/sites/default/files/'
M = D + 'media/document/'
FILES = {
    2010: D + 'analytic_data2010.csv', 2011: D + 'analytic_data2011.csv', 2012: D + 'analytic_data2012.csv',
    2013: D + 'analytic_data2013.csv', 2014: D + 'analytic_data2014.csv', 2015: D + 'analytic_data2015.csv',
    2016: D + 'analytic_data2016.csv', 2017: D + 'analytic_data2017.csv', 2018: D + 'analytic_data2018_0.csv',
    2019: M + 'analytic_data2019.csv', 2020: M + 'analytic_data2020_0.csv', 2021: M + 'analytic_data2021.csv',
    2022: M + 'analytic_data2022.csv', 2023: M + 'analytic_data2023_0.csv', 2024: M + 'analytic_data2024.csv',
    2025: M + 'analytic_data2025_v3.csv',
    'supp2026': M + 'analytic_supplement_20260325%5B1%5D.csv',
}
# data windows per release (start, end), from CHR analytic documentation / 'Sources & Years' sheets (see README)
LBW_TEEN = {2010: (2000, 2006), 2011: (2001, 2007), 2012: (2002, 2008), 2013: (2004, 2010), 2014: (2005, 2011), 2015: (2006, 2012),
            2016: (2007, 2013), 2017: (2008, 2014), 2018: (2010, 2016), 2019: (2011, 2017), 2020: (2012, 2018), 2021: (2013, 2019),
            2022: (2014, 2020), 2023: (2014, 2020), 2024: (2016, 2022), 2025: (2017, 2023), 'supp2026': (2018, 2024)}
# 2013 release omitted for infant mortality: its raw values (583-2,594) are not on a per-1,000-live-births scale and the
# unit cannot be verified from the publisher's documentation (recorded in the coverage ledger).
INFANT = {2014: (2002, 2008), 2015: (2004, 2010), 2016: (2006, 2012), 2017: (2007, 2013), 2018: (2010, 2016),
          2019: (2011, 2017), 2020: (2012, 2018), 2021: (2013, 2019), 2022: (2014, 2020), 2023: (2014, 2020), 2024: (2015, 2021),
          2025: (2016, 2022), 'supp2026': (2017, 2023)}
CHILD = {2013: (2006, 2010), 2014: (2007, 2010), 2015: (2009, 2012), 2016: (2010, 2013), 2017: (2012, 2015), 2018: (2013, 2016),
         2019: (2014, 2017), 2020: (2015, 2018), 2021: (2016, 2019), 2022: (2017, 2020), 2023: (2017, 2020), 2024: (2018, 2021),
         2025: (2019, 2022), 'supp2026': (2020, 2023)}

# Child mortality (v128) is intentionally NOT staged here: topic-vital-deaths owns it (agreed 2026-12-23, id nea_health_chr_child_mortality_rate).
# NB for that owner: under age 18 up to the 2024 release, under age 20 from the 2025 release (publisher's xlsx and change log).
# measure id -> (indicator id, label, unit, kind, scale, per, direction, windows, release filter)
MEASURES = [
    ('v037', 'nea_births_chr_lbw_pct', 'Low birth weight births (% of live births, CHR pooled estimate)', 'percent', 'share', 100.0,
     'percent of live births', 'lower_better', LBW_TEEN, None),
    ('v014', 'nea_births_chr_teen_birth_rate', 'Teen birth rate, births per 1,000 females aged 15-19 (CHR pooled estimate)', 'rate', 'rate', 1.0,
     'per 1,000 females aged 15-19', 'lower_better', LBW_TEEN, None),
    ('v129', 'nea_births_chr_infant_death_rate', 'Infant deaths per 1,000 live births (CHR pooled estimate)', 'rate', 'rate', 1.0,
     'per 1,000 live births', 'lower_better', INFANT, None),
]
RACES = {  # CHR suffix -> (site slug, label, definition)
    'black': ('black', 'Black', 'Black (non-Hispanic)'), 'white': ('white', 'White', 'White (non-Hispanic)'),
    'hispanic': ('hispanic', 'Latino', 'Hispanic (any race)'), 'aian': ('aian', 'Native American', 'American Indian & Alaska Native (non-Hispanic)'),
    'asian': ('asian', 'Asian American', 'Asian (non-Hispanic); Asian/Pacific Islander combined in the 2020-2024 releases'),
    'nhopi': ('nhpi', 'Pacific Islander', 'Native Hawaiian and Other Pacific Islander (non-Hispanic)'),
    'tom': ('multiracial', 'Mixed/other', 'Two or more races (non-Hispanic)'),
}


def num(v):
    v = (v or '').strip().replace(',', '')
    if v == '' or v.upper() in ('NA', 'N/A', '.'):
        return None
    try:
        return float(v)
    except ValueError:
        return None


def load(release):
    b = c.http_bytes(FILES[release])
    rd = csv.reader(io.StringIO(b.decode('utf-8-sig', 'replace')))
    hdr = next(rd)
    codes = next(rd)
    rows = [r for r in rd if len(r) > 3]
    return hdr, codes, rows


def main():
    stage = collections.defaultdict(list)
    ledger = []
    seen = {}
    diff23 = {}
    for rel in FILES:
        hdr, codes, rows = load(rel)
        use_codes = any(x.startswith('v037') for x in codes)
        idx = {}
        for i, h in enumerate(hdr):
            code = codes[i].strip() if use_codes and i < len(codes) else None
            if code:
                idx[code] = i
        # older files: codes may sit in the header itself
        for i, h in enumerate(hdr):
            idx.setdefault(h.strip(), i)
        if 'statecode' in idx:
            sc, cc = idx['statecode'], idx['countycode']
        else:
            sc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('state fips code', 'statecode'))
            cc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('county fips code', 'countycode'))
        ne = [r for r in rows if r[sc].strip().lstrip('0') == '31']
        for mid, ind, label, unit, kind, scale, per, direction, windows, filt in MEASURES:
            if rel not in windows or (filt and not filt(rel)):
                continue
            if f'{mid}_rawvalue' not in idx:
                ledger.append({'release': rel, 'indicator': ind, 'status': 'column not in file', 'n': 0})
                continue
            w0, w1 = windows[rel]
            n_all = n_race = 0
            for r in ne:
                fips = r[sc].strip().zfill(2) + r[cc].strip().zfill(3)
                level = 'state' if r[cc].strip().zfill(3) == '000' else 'county'
                gid = '31' if level == 'state' else fips
                name = c.county_name(gid)
                def add(race_slug, race_label, basis, v, lo, hi, nn, dd, flag):
                    nonlocal n_all, n_race
                    if v is None:
                        return
                    key = (ind, gid, w1, race_slug)
                    row = {
                        'indicator_id': ind, 'indicator': label, 'domain': 'health', 'geography_id': gid, 'geography_level': level,
                        'geography_name': name, 'race_group': race_slug, 'raceth_label': race_label,
                        'value': round(v * scale, 4), 'unit': unit, 'year': w1, 'data_window': f'{w0}-{w1}', 'moe': None,
                        'ci_low': None if lo is None else round(lo * scale, 4), 'ci_high': None if hi is None else round(hi * scale, 4),
                        'numerator': None if nn is None else int(round(nn)), 'denominator': None if dd is None else int(round(dd)),
                        'suppressed': False, 'source': f'CHR&R {rel if rel != "supp2026" else "supplemental release 2026-03-25"}',
                        'release': str(rel), 'race_basis': basis,
                    }
                    if flag:
                        row['source_flag'] = flag
                    if row['ci_low'] is not None and row['ci_high'] is not None:
                        row['moe'] = round((row['ci_high'] - row['ci_low']) / 2, 4)  # half-width of the published 95% CI
                        row['moe_level'] = 0.95
                    if key in seen:
                        prev = seen[key]
                        diff23[(ind, gid, w1, race_slug)] = (prev['release'], prev['value'], row['release'], row['value'])
                        # same window published in two releases: keep the later release, record the difference
                        stage[prev['_file']] = [x for x in stage[prev['_file']] if x is not prev]
                    row['_file'] = 'chr_natality'
                    seen[key] = row
                    stage['chr_natality'].append(row)
                    if race_slug == 'all':
                        n_all += 1
                    else:
                        n_race += 1
                v = num(r[idx[f'{mid}_rawvalue']])
                fl = idx.get(f'{mid}_flag')
                fv = r[fl].strip() if fl is not None and fl < len(r) else ''
                add('all', 'All', 'All births / residents', v, num(r[idx[f'{mid}_cilow']]) if f'{mid}_cilow' in idx else None,
                    num(r[idx[f'{mid}_cihigh']]) if f'{mid}_cihigh' in idx else None,
                    num(r[idx[f'{mid}_numerator']]) if f'{mid}_numerator' in idx else None,
                    num(r[idx[f'{mid}_denominator']]) if f'{mid}_denominator' in idx else None,
                    {'1': 'unreliable (CHR flag)', '2': 'suppressed (CHR flag)'}.get(fv, fv or None))
                for suf, (slug, lab, basis) in RACES.items():
                    k = f'{mid}_race_{suf}'
                    if k in idx and idx[k] < len(r):
                        add(slug, lab, basis, num(r[idx[k]]), num(r[idx[k + '_cilow']]) if k + '_cilow' in idx else None,
                            num(r[idx[k + '_cihigh']]) if k + '_cihigh' in idx else None, None, None, None)
            ledger.append({'release': rel, 'indicator': ind, 'window': f'{w0}-{w1}', 'cells_all_race': n_all, 'cells_race_specific': n_race})
            print(rel, ind, f'{w0}-{w1}', n_all, n_race, flush=True)
    rows = [x for x in stage['chr_natality']]
    for x in rows:
        x.pop('_file', None)
    # one output file per decade-ish block would be tiny; a single county file is fine (a few thousand rows)
    out = os.path.join(c.OUT, 'geo_indicators_vital_births_chr_county_2010_2025.json')
    c.atomic_write_text(out, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'chr_summary.json'), {'pulled_at': c.pulled_at(), 'rows': len(rows), 'ledger': ledger,
                'same_window_overlaps': [{'key': list(k), 'prev': list(v)} for k, v in list(diff23.items())[:2000]]})
    print('wrote', out, len(rows))


if __name__ == '__main__':
    main()
