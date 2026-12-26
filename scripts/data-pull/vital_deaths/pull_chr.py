"""County Health Rankings & Roadmaps (CHR) mortality measures for Nebraska: state + 93 counties, all races and race-specific, release 2025, plus the premature-death trend.

Sources (countyhealthrankings.org, University of Wisconsin Population Health Institute; public data files, CC-BY style attribution; no login, no scraping of forbidden pages):
  analytic_data2025_v3.csv  national analytic file, release 2025 (the v2 and v3 files differ only in Alaska, South Dakota and Virginia climate rows; every Nebraska mortality value is identical).
  chr_trends_csv_2025.csv   CHR trends file (premature death by county for every published span since 1997-1999; alcohol-impaired driving deaths by year).
Data years of each measure in the 2025 release (CHR '2025 Select and additional measures, data sources and years'): premature death 2020-2022; life expectancy 2020-2022;
premature age-adjusted mortality 2020-2022; child mortality 2019-2022; injury deaths 2018-2022; drug overdose 2020-2022; firearm fatalities 2018-2022; homicides 2016-2022;
suicides 2018-2022; motor vehicle crash deaths 2016-2022. Infant mortality, low birth weight and teen births belong to topic-vital-births.
Race basis: CHR race rows are non-Hispanic race groups (AIAN, Asian, Black, NHOPI, White) plus Hispanic (any race).  The 'all' row is the all-race county value.
This file ADDS the cells the site does not serve yet (it extends the existing nea_health_chr_* ids in geo_indicators_fold_health.json; cells already served are not repeated).
Cells CHR does not publish (blank) are not written (never a 0).  CHR flags (Premature Death only): 1 = unreliable (kept, quality_flag 'unreliable'), 2 = suppressed (null).
Writes ONLY geo_indicators_health_vital_deaths_chr_trend_county_1997_2022.json now (the 2025-only county file was replaced by pull_chr_history.py).
"""
import collections, csv, io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

BASE = 'https://www.countyhealthrankings.org/sites/default/files/media/document/'
SRC = 'County Health Rankings & Roadmaps (University of Wisconsin Population Health Institute)'
F_MAIN = 'geo_indicators_health_vital_deaths_chr_county_2025.json'
F_TREND = 'geo_indicators_health_vital_deaths_chr_trend_county_1997_2022.json'

# CHR column base name -> (existing registry id, existing 'measure' string, unit, data years, crude?)
MEASURES = {
    'Premature Death': ('nea_health_chr_ypll_rate', 'CHR 2025: Years of Potential Life Lost Rate', 'rate_per_100k', '2020-2022'),
    'Premature Age-Adjusted Mortality': ('nea_health_chr_age_adjusted_mortality', 'CHR 2025: Age-Adjusted Mortality', 'rate_per_100k', '2020-2022'),
    'Life Expectancy': ('nea_health_chr_life_expectancy', 'CHR 2025: Life Expectancy', 'years', '2020-2022'),
    'Child Mortality': ('nea_health_chr_child_mortality_rate', 'CHR 2025: Child Mortality Rate', 'rate_per_100k', '2019-2022'),
    'Injury Deaths': ('nea_health_chr_injury_death_rate', 'CHR 2025: Injury Death Rate', 'rate_per_100k', '2018-2022'),
    'Drug Overdose Deaths': ('nea_health_chr_drug_overdose_mortality_rate', 'CHR 2025: Drug Overdose Mortality Rate', 'rate_per_100k', '2020-2022'),
    'Firearm Fatalities': ('nea_health_chr_firearm_fatalities_rate', 'CHR 2025: Firearm Fatalities Rate', 'rate_per_100k', '2018-2022'),
    'Homicides': ('nea_health_chr_homicide_rate', 'CHR 2025: Homicide Rate', 'rate_per_100k', '2016-2022'),
    'Suicides': ('nea_health_chr_suicide_rate', 'CHR 2025: Suicide Rate', 'rate_per_100k', '2018-2022'),
    'Motor Vehicle Crash Deaths': ('nea_health_chr_mv_mortality_rate', 'CHR 2025: Motor Vehicle Mortality Rate', 'rate_per_100k', '2016-2022'),
}
RACE_COL = {'AIAN': 'aian', 'Asian': 'asian', 'Black': 'black', 'Hispanic': 'hispanic', 'White': 'white', 'NHOPI': 'nhpi', 'Two or more races': 'multiracial'}


def existing_keys():
    d = json.load(open(os.path.join(v.OUT, 'geo_indicators_fold_health.json'), encoding='utf-8'))
    return {(r['indicator_id'], str(r.get('geography_id')), r.get('race_group'), str(r.get('year'))) for r in d if str(r.get('indicator_id', '')).startswith('nea_health_chr_') and r.get('geography_level') in ('county', 'state')}


def fnum(s):
    return v.num((s or '').replace(',', ''))


def main():
    body = v.http_bytes(BASE + 'analytic_data2025_v3.csv')
    text = body.decode('utf-8-sig', errors='replace')
    rdr = csv.reader(io.StringIO(text))
    hdr = next(rdr); next(rdr)  # second row = internal variable codes
    col = {h: i for i, h in enumerate(hdr)}
    cn = v.counties()
    have = existing_keys()
    rows, stats = [], collections.Counter()
    for rec in rdr:
        if rec[col['State FIPS Code']] != '31':
            continue
        cc = rec[col['County FIPS Code']]
        if cc == '000':
            level, gid, gname = 'state', '31', 'Nebraska'
        else:
            gid = rec[col['5-digit FIPS Code']]
            if gid not in cn:
                continue
            level, gname = 'county', cn[gid]
        for base, (iid, meas, unit, dy) in MEASURES.items():
            series = [('all', f'{base} raw value', f'{base} numerator', f'{base} CI low', f'{base} CI high', f'{base} flag (0 = No Flag/1=Unreliable/2=Suppressed)')]
            for rn, rg in RACE_COL.items():
                if f'{base} ({rn})' in col:
                    series.append((rg, f'{base} ({rn})', None, f'{base} CI low ({rn})', f'{base} CI high ({rn})', f'{base} flag ({rn}) (. = No Flag/1=Unreliable/2=Suppressed)'))
                elif f'{base} flag ({rn}) (. = No Flag/1=Unreliable/2=Suppressed)' in col and rn == 'Two or more races':
                    pass
            for rg, cv, cnum, ccl, cch, cfl in series:
                if cv not in col:
                    continue
                val = fnum(rec[col[cv]])
                flag = rec[col[cfl]].strip() if cfl in col else ''
                if val is None and flag not in ('2',):
                    stats[('not_published', base, rg)] += 1
                    continue
                key = (iid, gid, rg, '2025')
                if key in have:
                    stats[('already_served', base, rg)] += 1
                    continue
                numer = fnum(rec[col[cnum]]) if cnum and cnum in col else None
                kw = dict(ci_low=fnum(rec[col[ccl]]) if ccl in col else None, ci_high=fnum(rec[col[cch]]) if cch in col else None)
                qf = 'unreliable' if flag == '1' else None
                if flag == '2':
                    val = None
                row = v.make_row(iid, meas, gid, level, gname, rg, 2025, val, unit, 'CHR-2025', numerator=int(numer) if numer is not None else None,
                                 reason='suppressed_by_source', quality_flag=qf, measure=meas, period=None,
                                 extra={'data_years': dy, 'vintage': '2025'}, **kw)
                row['raceth'] = rg
                rows.append(row)
                stats[('written', base, rg)] += 1
    n = 0  # the 2025-only county file is superseded by pull_chr_history.py (every release 2010-2025, keyed by data window)
    rows = []

    # ---- trend: premature death (all races) by county for each 3-year span; alcohol-impaired driving deaths by year
    body = v.http_bytes(BASE + 'chr_trends_csv_2025.csv')
    trows = []
    for x in csv.DictReader(io.StringIO(body.decode('utf-8-sig', errors='replace'))):
        if x['statecode'] != '31' or x['measurename'] not in ('Premature death', 'Alcohol-impaired driving deaths'):
            continue
        gid = '31' if x['countycode'] == '000' else '31' + x['countycode']
        level = 'state' if gid == '31' else 'county'
        if level == 'county' and gid not in cn:
            continue
        gname = 'Nebraska' if level == 'state' else cn[gid]
        span = x['yearspan']
        if x['measurename'] == 'Premature death':
            val = fnum(x['rawvalue']); numer = fnum(x['numerator'])
            yr = int(span.split('-')[-1])
            trows.append(v.make_row('nea_vital_chr_premature_death_trend', 'Premature death: years of potential life lost per 100,000 before age 75, age-adjusted (3-year span)', gid, level, gname, 'all', yr, val, 'rate_per_100k',
                                    'CHR-trends', numerator=int(numer) if numer is not None else None, ci_low=fnum(x['cilow']), ci_high=fnum(x['cihigh']), period=span, vintage=span, reason='not_published',
                                    quality_flag='trend_break' if (x.get('trendbreak') or '').strip() else None))
        else:
            num_, den_ = fnum(x['numerator']), fnum(x['denominator'])
            val = round(num_ / den_ * 100, 6) if (num_ is not None and den_) else (fnum(x['rawvalue']) * 100 if fnum(x['rawvalue']) is not None else None)
            trows.append(v.make_row('nea_vital_chr_alcohol_impaired_driving_deaths_pct', 'Driving deaths with alcohol involvement (% of driving deaths)', gid, level, gname, 'all', int(span), val, 'percent_0_100',
                                    'CHR-trends', numerator=int(num_) if num_ is not None else None, denominator=int(den_) if den_ is not None else None, reason='not_published',
                                    extra={'source_raw_value': fnum(x['rawvalue'])}))
    nt = v.write_rows(F_TREND, trows)

    meta = {}
    for base, (iid, meas, unit, dy) in MEASURES.items():
        pass  # ids already registered (nea_health_chr_*): registry metadata is not changed by this pull
    meta['nea_vital_chr_premature_death_trend'] = {
        'label': 'Premature death: years of potential life lost per 100,000 before age 75, age-adjusted (3-year span)', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 0,
        'direction': 'lower_better', 'comparableAcrossRaces': True,
        'definition': 'Years of potential life lost before age 75 per 100,000 residents, age-adjusted, for each overlapping 3-year span (the row year is the last year of the span), county and state, all races (County Health Rankings trends file, NCHS mortality and Census population estimates). 95% interval published.',
        'source': SRC, 'vintage': '1997-2022', 'subtopic': 'premature_death', 'race_basis': 'nonhispanic_all', 'race_basis_note': 'All-race rows come from the trends file; race rows (Black, White, Hispanic, AIAN, Asian, NHOPI where published, 2017-2023 windows) come from the CHR release files: single race non-Hispanic, Hispanic any race.'}
    meta['nea_vital_chr_alcohol_impaired_driving_deaths_pct'] = {
        'label': 'Driving deaths with alcohol involvement (% of driving deaths)', 'domain': 'health', 'unit': 'percent_0_100', 'kind': 'share', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': False,
        'definition': 'Percent of motor vehicle driving deaths in the county (single year) that involved alcohol (blood alcohol 0.08 or higher), from the National Highway Traffic Safety Administration Fatality Analysis Reporting System via County Health Rankings. Small counties have few deaths: read with the numerator and denominator.',
        'source': SRC + '; NHTSA Fatality Analysis Reporting System', 'vintage': '2008-2022', 'subtopic': 'motor_vehicle_deaths', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; FARS carries no race.'}
    v.merge_metadata('health_vital_deaths_chr', meta)
    st = collections.Counter()
    for (kind, base, rg), c in stats.items():
        st[kind] += c
    detail = collections.defaultdict(dict)
    for (kind, base, rg), c in stats.items():
        detail[base].setdefault(rg, {})[kind] = c
    v.write_manifest('health_vital_deaths_chr', {
        F_TREND: {'rows': nt, 'suppressed_rows': sum(1 for r in trows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in trows})}},
        [{'kind': 'chr_analytic', 'id': 'analytic_data2025_v3.csv', 'period': '2025 release'}, {'kind': 'chr_trends', 'id': 'chr_trends_csv_2025.csv', 'period': '1997-2022'}],
        {'cells_by_measure_race': {b: d for b, d in detail.items()}, 'totals': dict(st)})
    print(F_MAIN, n, F_TREND, nt, dict(st))


if __name__ == '__main__':
    main()
