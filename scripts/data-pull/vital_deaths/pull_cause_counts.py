"""Death COUNTS for Nebraska from NCHS provisional/final files on data.cdc.gov: annual cause counts (state), COVID-19 deaths by race (state), county pooled COVID-19 and all-cause deaths.

1. State, annual deaths by cause, MMWR year, PLACE OF OCCURRENCE (3yf8-kanr weekly 2014-2019 + muzy-jte6 weekly 2020-2023): sum of weekly counts for the MMWR year, only for causes
   with NO suppressed week (all causes, malignant neoplasms, diseases of the heart, chronic lower respiratory diseases).  Diabetes, Alzheimer disease, cerebrovascular and COVID-19
   have weeks with 1-9 deaths suppressed by NCHS, so an annual sum would be a lower bound: NOT loaded (ledger: suppressed).  2023 is a partial year (to 2023-09-09) and is NOT loaded.
   MMWR years are not calendar years (the week containing Jan 1 may begin in December): labelled 'MMWR year'.  Deaths by place of occurrence, not residence; final for 2014-2021,
   provisional for later weeks (data_as_of recorded).
2. State, COVID-19 deaths by race and Hispanic origin (pj7m-y5uh): 'By Year' 2020-2022 (2023 is January-September, loaded as the pooled 2020-2023 period only), counts. The source publishes
   Asian and Pacific Islander as ONE group: not a canonical race group, so it is not loaded; NHOPI alone is not published. Counts of 1-9 are suppressed.
3. County pooled COVID-19 and all-cause deaths 2020-01-01 to 2023-06-24 (kn79-hsxy): counts; 1-9 suppressed.
Writes geo_indicators_health_vital_deaths_counts_state_county_2014_2023.json.
"""
import collections, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

FILE = 'geo_indicators_health_vital_deaths_counts_state_county_2014_2023.json'
SRC_W = 'CDC NCHS weekly counts of deaths by jurisdiction and select causes (NVSS) via data.cdc.gov'
SRC_C = 'CDC NCHS provisional COVID-19 death counts (NVSS) via data.cdc.gov'
CAUSES = [  # (id slug, label, col 2014-2019, col 2020-2023)
    ('all_causes', 'Deaths from all causes', 'allcause', 'all_cause'),
    ('cancer', 'Cancer deaths (malignant neoplasms)', 'malignant_neoplasms_c00_c97', 'malignant_neoplasms_c00_c97'),
    ('heart_disease', 'Heart disease deaths', 'diseases_of_heart_i00_i09', 'diseases_of_heart_i00_i09'),
    ('clrd', 'Chronic lower respiratory disease deaths', 'chronic_lower_respiratory', 'chronic_lower_respiratory'),
]
RACE = {'non_hispanic_white': 'white', 'non_hispanic_black_african_american': 'black', 'non_hispanic_american_indian_alaska_native': 'aian',
        'non_hispanic_more_than_one_race': 'multiracial', 'hispanic_latino_total': 'hispanic'}


def main():
    rows, meta, notes = [], {}, {}
    weeks = collections.defaultdict(lambda: collections.defaultdict(list))  # slug -> year -> [values]
    asof = {}
    for ds, ycol, pick in (('3yf8-kanr', 'mmwryear', 2), ('muzy-jte6', 'mmwryear', 3)):
        for x in v.socrata(ds, where="jurisdiction_of_occurrence='Nebraska'"):
            y = int(x[ycol])
            for slug, lab, c1, c2 in CAUSES:
                col = c1 if pick == 2 else c2
                weeks[slug][y].append(v.num(x.get(col)))
            asof[y] = x.get('data_as_of') or 'final (2014-2019 file)'
    # complete years only: 52 or 53 weeks; 2023 partial
    for slug, lab, _, _ in CAUSES:
        iid = f'nea_vital_nchs_weekly_deaths_{slug}_state'
        for y, vals in sorted(weeks[slug].items()):
            if y >= 2023 or len(vals) < 52:
                continue
            tot = None if any(a is None for a in vals) else int(sum(vals))
            rows.append(v.make_row(iid, lab + ' (MMWR year, place of occurrence)', '31', 'state', 'Nebraska', 'all', y, tot, 'count', 'CDC-NCHS-weekly-deaths',
                                   reason='weeks_suppressed', period=f'MMWR year {y}', quality_flag='provisional' if y >= 2022 else 'final', extra={'weeks': len(vals)}))
        meta[iid] = {'label': lab + ' (MMWR year, place of occurrence)', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                     'definition': f'Number of deaths occurring in Nebraska in the MMWR (epidemiological) year, {lab[:1].lower() + lab[1:]}: the sum of the weekly counts published by NCHS. MMWR years do not align exactly with calendar years; counts are by place of occurrence (not residence) from NCHS weekly provisional data (the latest year, 2022, may still change), so totals can differ slightly from residence-based final counts. All races combined.',
                     'source': SRC_W, 'vintage': '2014-2022', 'subtopic': 'cause_of_death', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}
    notes['weekly_not_loaded_due_to_suppressed_weeks'] = ['diabetes_mellitus', 'alzheimer_disease', 'cerebrovascular_diseases', 'covid_19', 'influenza_and_pneumonia', 'nephritis']
    notes['weekly_year_2023'] = 'partial (to 2023-09-09): not loaded'

    # ---- COVID by race (state)
    cov = [x for x in v.socrata('pj7m-y5uh', where="state='Nebraska' AND indicator='Count of COVID-19 deaths'")]
    for x in cov:
        grp, yr = x['group'], x['year']
        if grp == 'By Year' and yr != '2023':
            iid, year, per = 'nea_vital_covid19_deaths_race_state', int(yr), None
        elif grp == 'By Total':
            iid, year, per = 'nea_vital_covid19_deaths_race_state_pooled', '2020-2023', '2020-01-01 to 2023-09-23'
        else:
            continue
        for col, rg in RACE.items():
            val = v.num(x.get(col))
            rows.append(v.make_row(iid, 'COVID-19 deaths by race and ethnicity' + (' (2020-2023 total)' if per else ''), '31', 'state', 'Nebraska', rg, year, int(val) if val is not None else None, 'count',
                                   'CDC-NCHS-COVID-provisional', reason='low_n', footnote=x.get('footnote'), period=per, quality_flag='final_2023_09_27'))
        if 'non_hispanic_asian_pacific_islander' in x:
            notes['covid_asian_pacific_islander_combined_not_loaded'] = 'source publishes Asian and Pacific Islander as one group; not a canonical race group'
    for iid, lab, pooled in (('nea_vital_covid19_deaths_race_state', 'COVID-19 deaths by race and ethnicity', False), ('nea_vital_covid19_deaths_race_state_pooled', 'COVID-19 deaths by race and ethnicity (2020-2023 total)', True)):
        meta[iid] = {'label': lab, 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                     'definition': 'Number of deaths involving COVID-19 (any mention on the death certificate: U07.1) among Nebraska residents by race and Hispanic origin, ' + ('January 1, 2020 to September 23, 2023' if pooled else 'calendar year 2020, 2021 or 2022') +
                                   '. Counts of 1-9 are suppressed. Race single non-Hispanic plus Hispanic (any race); Asian and Pacific Islander are published combined and are not shown. Counts are not rates: groups differ greatly in population size and age.',
                     'source': SRC_C, 'vintage': '2020-2023', 'subtopic': 'covid19', 'race_basis': 'nonhispanic_all', 'race_basis_note': 'NCHS death certificates: single race non-Hispanic, Hispanic any race.'}

    # ---- county pooled COVID and all-cause
    cn = v.counties()
    for x in v.socrata('kn79-hsxy', where="state_name='NE'"):
        gid = x['county_fips_code'].zfill(5)
        if gid not in cn:
            continue
        for iid, col, lab in (('nea_vital_covid19_deaths_county_pooled', 'covid_death', 'COVID-19 deaths (2020 to mid-2023 total)'), ('nea_vital_all_deaths_county_pooled_2020_2023', 'total_death', 'Deaths from all causes (2020 to mid-2023 total)')):
            val = v.num(x.get(col))
            rows.append(v.make_row(iid, lab, gid, 'county', cn[gid], 'all', '2020-2023', int(val) if val is not None else None, 'count', 'CDC-NCHS-COVID-provisional', reason='low_n',
                                   footnote=x.get('footnote'), period='2020-01-01 to 2023-06-24'))
    for iid, lab, what in (('nea_vital_covid19_deaths_county_pooled', 'COVID-19 deaths (2020 to mid-2023 total)', 'deaths involving COVID-19'), ('nea_vital_all_deaths_county_pooled_2020_2023', 'Deaths from all causes (2020 to mid-2023 total)', 'deaths from all causes')):
        meta[iid] = {'label': lab, 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                     'definition': f'Number of {what} by county of residence from January 1, 2020 to June 24, 2023 (one pooled period). Counts of 1-9 are suppressed. All races combined.',
                     'source': SRC_C, 'vintage': '2020-2023', 'subtopic': 'covid19' if 'covid' in iid else 'deaths_total', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}
    n = v.write_rows(FILE, rows)
    v.merge_metadata('health_vital_deaths_counts', meta)
    v.write_manifest('health_vital_deaths_counts', {FILE: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': k, 'id': i, 'period': p} for k, i, p in (('weekly', '3yf8-kanr', '2014-2019'), ('weekly', 'muzy-jte6', '2020-2023'), ('covid_race', 'pj7m-y5uh', '2020-2023'), ('covid_county', 'kn79-hsxy', '2020-2023'))], notes)
    print(FILE, n, 'suppressed', sum(1 for r in rows if r['suppressed']), notes)


if __name__ == '__main__':
    main()
