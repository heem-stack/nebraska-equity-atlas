"""County Health Rankings & Roadmaps mortality measures for Nebraska, EVERY release 2010-2025 plus the 2026-03-25 supplemental release: state + 93 counties, all races and race-specific.

Replaces the earlier 2025-only pull (pull_chr.py main file): each cell is keyed by its DATA WINDOW (row year = last year of the pooled window, `period` = 'YYYY-YYYY'), so one series per measure
runs from the oldest window each release publishes to 2023.  Windows come from the publisher's own per-release documentation (codebooks / 'Measures & Data Sources' tables:
scripts/data-pull/vital_deaths/chr_windows.json, extracted from chrdocs 2010-2024, the 2025 '... data sources and years' PDF and the supplemental codebook).
Consecutive windows overlap by 2-6 years: they are NOT independent observations. A window published by two releases (2022 and 2023 repeat the same windows) keeps the later release.
All-race rows carry the numerator (deaths); race rows carry value and 95% interval only (CHR publishes no counts for them). A blank cell is not published: no row is written (never 0).
CHR flags (premature death only): 1 = unreliable (kept, quality_flag unreliable), 2 = suppressed (null).  Scale guard: a release whose values fall outside the plausible range of the measure
(units changed between releases) is skipped and listed in the manifest.
Child mortality is deaths under age 18 through the 2024 release and under age 20 from the 2025 release (publisher change log): two separate ids, never mixed.
Premature death: all-race values come from the CHR trends file (pull_chr.py, every span since 1997); this pull adds only the race-specific rows to the same id.
Raw files: https://www.countyhealthrankings.org/sites/default/files/(media/document/)analytic_data<year>.csv (public download, no key).
Writes geo_indicators_health_vital_deaths_chr_history_county_2010_2025.json.
"""
import collections, csv, io, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

D = 'https://www.countyhealthrankings.org/sites/default/files/'
M = D + 'media/document/'
FILES = {2010: D + 'analytic_data2010.csv', 2011: D + 'analytic_data2011.csv', 2012: D + 'analytic_data2012.csv', 2013: D + 'analytic_data2013.csv', 2014: D + 'analytic_data2014.csv',
         2015: D + 'analytic_data2015.csv', 2016: D + 'analytic_data2016.csv', 2017: D + 'analytic_data2017.csv', 2018: D + 'analytic_data2018_0.csv', 2019: M + 'analytic_data2019.csv',
         2020: M + 'analytic_data2020_0.csv', 2021: M + 'analytic_data2021.csv', 2022: M + 'analytic_data2022.csv', 2023: M + 'analytic_data2023_0.csv', 2024: M + 'analytic_data2024.csv',
         2025: M + 'analytic_data2025_v3.csv', 'supp2026': M + 'analytic_supplement_20260325%5B1%5D.csv'}
HERE = os.path.dirname(os.path.abspath(__file__))
WIN = json.load(open(os.path.join(HERE, 'chr_windows.json'), encoding='utf-8'))
FILE = 'geo_indicators_health_vital_deaths_chr_history_county_2010_2025.json'
SRC = 'County Health Rankings & Roadmaps (University of Wisconsin Population Health Institute)'
# measure id -> (indicator id, label, unit, kind, decimals, direction, per, plausible range of an all-race county/state value, definition)
MEAS = {
    'v001': ('nea_vital_chr_premature_death_trend', None, 'rate_per_100k', 'rate', 0, 'lower_better', None, (500, 40000), None),
    'v147': ('nea_vital_chr_life_expectancy', 'Life expectancy at birth, county (CHR pooled estimate)', 'years', 'mean', 1, 'higher_better', None, (60, 100), 'Average number of years a newborn is expected to live if current age-specific death rates persist'),
    'v127': ('nea_vital_chr_premature_age_adjusted_mortality', 'Premature age-adjusted mortality, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 0, 'lower_better', None, (50, 3000), 'Deaths among residents under age 75 per 100,000, age-adjusted'),
    'v128': (None, None, 'rate_per_100k', 'rate', 0, 'lower_better', None, (0, 4000), 'Deaths among children per 100,000 children (crude)'),
    'v135': ('nea_vital_chr_injury_deaths_rate', 'Injury death rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 0, 'lower_better', None, (5, 600), 'Deaths due to injury per 100,000 residents, age-adjusted'),
    'v138': ('nea_vital_chr_drug_overdose_death_rate', 'Drug overdose death rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 1, 'lower_better', None, (0, 150), 'Drug poisoning deaths per 100,000 residents, age-adjusted'),
    'v148': ('nea_vital_chr_firearm_fatality_rate', 'Firearm fatality rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 1, 'lower_better', None, (0, 150), 'Deaths due to firearms per 100,000 residents, age-adjusted'),
    'v015': ('nea_vital_chr_homicide_rate_pooled', 'Homicide rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 1, 'lower_better', None, (0, 100), 'Deaths due to homicide per 100,000 residents, age-adjusted'),
    'v161': ('nea_vital_chr_suicide_rate_pooled', 'Suicide rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 1, 'lower_better', None, (0, 150), 'Deaths due to suicide per 100,000 residents, age-adjusted'),
    'v039': ('nea_vital_chr_motor_vehicle_crash_death_rate', 'Motor vehicle crash death rate, county (CHR pooled estimate)', 'rate_per_100k', 'rate', 1, 'lower_better', None, (0, 150), 'Motor vehicle crash deaths per 100,000 residents, age-adjusted'),
}
RACES = {'black': ('black', 'Black (non-Hispanic)'), 'white': ('white', 'White (non-Hispanic)'), 'hispanic': ('hispanic', 'Hispanic (any race)'), 'aian': ('aian', 'American Indian and Alaska Native (non-Hispanic)'),
         'asian': ('asian', 'Asian (non-Hispanic); combined with Pacific Islander in 2020-2024 releases'), 'nhopi': ('nhpi', 'Native Hawaiian and Other Pacific Islander (non-Hispanic)'), 'tom': ('multiracial', 'Two or more races (non-Hispanic)')}


def child_id(rel):
    return ('nea_vital_chr_child_mortality_under20_rate', 'Child mortality rate, deaths under age 20 (CHR pooled estimate)') if rel in (2025, 'supp2026') else \
           ('nea_vital_chr_child_mortality_under18_rate', 'Child mortality rate, deaths under age 18 (CHR pooled estimate)')


def fnum(s):
    return v.num((s or '').replace(',', '') if isinstance(s, str) else s)


def main():
    cn = v.counties()
    rows, skipped, kept = [], collections.Counter(), {}
    ledger = []
    meta = {}
    for rel, url in FILES.items():
        text = v.http_bytes(url).decode('utf-8-sig', errors='replace')
        rd = csv.reader(io.StringIO(text)); hdr = next(rd); second = next(rd)
        data = [r for r in rd if len(r) > 3]
        codes_row = second if any(x.startswith('v0') or x.startswith('v1') for x in second) else None
        idx = {}
        for i, h in enumerate(hdr): idx.setdefault(h.strip(), i)
        if codes_row:
            for i, h in enumerate(codes_row):
                if h.strip(): idx[h.strip()] = i
        sc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('state fips code', 'statecode'))
        cc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('county fips code', 'countycode'))
        ne = [r for r in data if r[sc].strip().lstrip('0') == '31']
        for mid, (iid, label, unit, kind, dec, direction, _, rng, deff) in MEAS.items():
            win = WIN.get(str(rel), {}).get(mid)
            if not win:
                skipped[f'{rel}:{mid}:no_window_documented_or_measure_not_in_release'] += 1; continue
            if f'{mid}_rawvalue' not in idx:
                skipped[f'{rel}:{mid}:column_missing'] += 1; continue
            w0, w1 = [int(x) for x in win.split('-')]
            if w1 < 2010:
                skipped[f'{rel}:{mid}:window_ends_before_2010'] += 1; continue
            if mid == 'v128': iid, label = child_id(rel)
            allv = [fnum(r[idx[f'{mid}_rawvalue']]) for r in ne if r[cc].strip().zfill(3) != '000' and idx[f'{mid}_rawvalue'] < len(r)]
            allv = [x for x in allv if x is not None]
            if allv and not (rng[0] <= sorted(allv)[len(allv) // 2] <= rng[1]):
                skipped[f'{rel}:{mid}:scale_guard_median_{sorted(allv)[len(allv)//2]}'] += 1; continue
            n_all = n_race = 0
            for r in ne:
                ccode = r[cc].strip().zfill(3)
                level, gid = ('state', '31') if ccode == '000' else ('county', '31' + ccode)
                if level == 'county' and gid not in cn: continue
                gname = 'Nebraska' if level == 'state' else cn[gid]
                def emit(rg, val, lo, hi, numer, flag, race_basis):
                    nonlocal n_all, n_race
                    if val is None and flag != '2': return
                    if mid == 'v001' and rg == 'all': return  # all-race premature death comes from the trends file
                    key = (iid, gid, w1, rg)
                    row = v.make_row(iid, label or MEAS['v001'][0], gid, level, gname, rg, w1, None if flag == '2' else val, unit, f'CHR-{rel}', ci_low=lo, ci_high=hi,
                                     numerator=int(numer) if numer is not None else None, reason='suppressed_by_source', period=f'{w0}-{w1}', vintage=f'{w0}-{w1}',
                                     quality_flag='unreliable' if flag == '1' else None, extra={'release': str(rel), 'race_basis_row': race_basis})
                    if key in kept:  # the same window published by two releases: keep the later release
                        rows.remove(kept[key])
                    kept[key] = row; rows.append(row)
                    if rg == 'all': n_all += 1
                    else: n_race += 1
                flagc = f'{mid}_flag'
                flag = r[idx[flagc]].strip() if flagc in idx and idx[flagc] < len(r) else ''
                emit('all', fnum(r[idx[f'{mid}_rawvalue']]), fnum(r[idx[f'{mid}_cilow']]) if f'{mid}_cilow' in idx else None, fnum(r[idx[f'{mid}_cihigh']]) if f'{mid}_cihigh' in idx else None,
                     fnum(r[idx[f'{mid}_numerator']]) if f'{mid}_numerator' in idx and idx[f'{mid}_numerator'] < len(r) and mid != 'v147' else None, flag, 'all residents')
                for suf, (rg, basis) in RACES.items():
                    k = f'{mid}_race_{suf}'
                    if k in idx and idx[k] < len(r):
                        rflag = r[idx[k + '_flag']].strip() if k + '_flag' in idx and idx[k + '_flag'] < len(r) else ''
                        emit(rg, fnum(r[idx[k]]), fnum(r[idx[k + '_cilow']]) if k + '_cilow' in idx else None, fnum(r[idx[k + '_cihigh']]) if k + '_cihigh' in idx else None, None, rflag, basis)
            ledger.append({'release': str(rel), 'measure': mid, 'window': f'{w0}-{w1}', 'all_race_cells': n_all, 'race_cells': n_race})
            if iid not in meta and mid != 'v001':
                age_note = (' Deaths under age 20 (the publisher widened the age range from under 18 in the 2025 release).' if iid.endswith('under20_rate') else ' Deaths under age 18.') if mid == 'v128' else ''
                meta[iid] = {'label': label, 'domain': 'health', 'unit': unit, 'kind': kind, 'decimals': dec, 'direction': direction, 'comparableAcrossRaces': True,
                             'definition': f'{deff}, by county and state, from the pooled multi-year window shown (the row year is the last year of the window; consecutive windows overlap and are not independent). '
                                           f'County Health Rankings & Roadmaps, from NCHS mortality files and Census population estimates. Race rows are non-Hispanic race groups plus Hispanic (any race); cells with too few deaths are not published.{age_note}',
                             'source': SRC, 'vintage': '2010-2023', 'subtopic': 'premature_death' if mid in ('v001', 'v127') else 'life_expectancy' if mid == 'v147' else 'cause_of_death',
                             'race_basis': 'nonhispanic_all', 'race_basis_note': 'CHR race rows: single race non-Hispanic (AIAN, Asian, Black, NHOPI, White, two or more) and Hispanic any race.'}
            print(rel, mid, f'{w0}-{w1}', n_all, n_race, flush=True)
    rows = [r for r in rows]
    n = v.write_rows(FILE, rows)
    v.merge_metadata('health_vital_deaths_chr_history', meta)
    v.write_manifest('health_vital_deaths_chr_history', {FILE: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': 'chr_analytic', 'id': str(k), 'period': 'release'} for k in FILES], {'windows': 'chr_windows.json', 'skipped': dict(skipped), 'cells': ledger})
    json.dump(ledger, open(os.path.join(v.CACHE, 'chr_history_ledger.json'), 'w'))
    print(FILE, n, dict(skipped))


if __name__ == '__main__':
    main()
