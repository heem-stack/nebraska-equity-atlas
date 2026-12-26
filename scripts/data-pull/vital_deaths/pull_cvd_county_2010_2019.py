"""CDC Interactive Atlas of Heart Disease and Stroke: county death rates 2010-2019 by age group (35-64, 65+) and race/ethnicity, annual, Nebraska.

Sources: data.cdc.gov 7b9s-s8ck (heart disease and stroke: all heart disease, all stroke, cardiovascular disease, coronary heart disease, heart failure) and uc9k-vc2j (hypertension-related
cardiovascular disease), NVSS deaths, 2000-2019.  Rates are age-standardized, SPATIOTEMPORALLY SMOOTHED model-based estimates per 100,000 with 95% intervals (county rates borrow strength
from neighbouring counties and years): quality_flag 'modeled_smoothed'.  Only 2010-2019 is loaded (2000-2009 is listed in the ledger as available, not loaded).
Strata loaded: both sexes ('Overall'), the two age groups the source publishes (35-64, 65+), Overall + White, Black, Hispanic, American Indian/Alaska Native.  'Asian/Pacific Islander' is one combined
group in the source (not a canonical race group): not loaded.  Male/Female strata are not loaded (ledger).  Race basis: the Atlas documents race groups as non-Hispanic with Hispanic any race; the
data field carries no qualifier (race_basis note says so).
Writes geo_indicators_health_vital_deaths_atlas_cvd_county_2010_2014.json and ..._2015_2019.json (25 MB per file limit).
"""
import collections, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

FILES = [('geo_indicators_health_vital_deaths_atlas_cvd_county_2010_2014.json', 2010, 2014), ('geo_indicators_health_vital_deaths_atlas_cvd_county_2015_2019.json', 2015, 2019)]  # <= 25 MB each
SRC = 'CDC Interactive Atlas of Heart Disease and Stroke (NCHS NVSS) via data.cdc.gov'
TOPIC = {'All heart disease': ('heart_disease', 'Heart disease'), 'All stroke': ('stroke', 'Stroke'), 'Cardiovascular disease (CVD)': ('cvd', 'Cardiovascular disease'),
         'Coronary heart disease (CHD)': ('chd', 'Coronary heart disease'), 'Heart failure': ('heart_failure', 'Heart failure'), 'Major Cardiovascular Disease': ('hypertension_related_cvd', 'Hypertension-related cardiovascular disease')}
AGE = {'Ages 35-64 years': ('35_64', 'ages 35-64'), 'Ages 65 years and older': ('65plus', 'ages 65 and older'), 'Ages 65+ years': ('65plus', 'ages 65 and older')}
RACE = {'Overall': 'all', 'White': 'white', 'Black (Non-Hispanic)': 'black', 'Black': 'black', 'Hispanic': 'hispanic', 'American Indian/Alaska Native': 'aian', 'American Indian and Alaska Native': 'aian'}


def main():
    cn = v.counties()
    rows, meta, skipped, seen = [], {}, collections.Counter(), set()
    for ds in ('7b9s-s8ck', 'uc9k-vc2j'):
        for x in v.socrata(ds, where="locationabbr='NE' AND geographiclevel='County' AND stratification3='Overall' AND year>='2010'",
                           select='year,locationid,topic,data_value,data_value_unit,data_value_type,data_value_footnote,confidence_limit_low,confidence_limit_high,stratification1,stratification2'):
            t = TOPIC.get(x['topic']); a = AGE.get(x['stratification1']); rg = RACE.get(x['stratification2'])
            if not t or not a:
                skipped['topic_or_age:' + x['topic'] + '|' + x['stratification1']] += 1; continue
            if rg is None:
                skipped['race:' + x['stratification2']] += 1; continue
            gid = x['locationid']
            if gid not in cn:
                skipped['not_ne_county'] += 1; continue
            iid = f'nea_vital_atlas_{t[0]}_death_rate_{a[0]}'
            if not x['year'].isdigit():
                skipped['year_not_single:' + x['year']] += 1; continue
            y = int(x['year'])
            k = (iid, gid, rg, y)
            if k in seen:
                continue  # topic defined in both datasets would collide; they do not
            seen.add(k)
            val = v.num(x.get('data_value'))
            rows.append(v.make_row(iid, f'{t[1]} death rate, {a[1]} (smoothed county estimate)', gid, 'county', cn[gid], rg, y, val, 'rate_per_100k', 'CDC-Atlas-HDS',
                                   ci_low=v.num(x.get('confidence_limit_low')), ci_high=v.num(x.get('confidence_limit_high')), reason='low_n' if val is None else None,
                                   footnote=x.get('data_value_footnote') if val is None else None, quality_flag='modeled_smoothed'))
            if iid not in meta:
                meta[iid] = {'label': f'{t[1]} death rate, {a[1]} (smoothed county estimate)', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': True,
                             'definition': f'Age-standardized {t[1].lower()} death rate per 100,000 residents {a[1]}, both sexes, by county and year, with a 95% interval. Spatiotemporally smoothed model-based estimate (borrows strength from neighbouring counties and years), so it is a modeled estimate, not a direct count; cells with too few deaths are suppressed.',
                             'source': SRC, 'vintage': '2010-2019', 'subtopic': 'cardiovascular_deaths', 'race_basis': 'nonhispanic_all',
                             'race_basis_note': 'CDC Atlas documentation: racial groups non-Hispanic, Hispanic any race; the data field itself carries no qualifier. Asian/Pacific Islander is published as one group and is not loaded.'}
    info = {}
    for fn, y0, y1 in FILES:
        part = [r for r in rows if y0 <= r['year'] <= y1]
        info[fn] = {'rows': v.write_rows(fn, part), 'suppressed_rows': sum(1 for r in part if r['suppressed']), 'ids': sorted(meta)}
    v.merge_metadata('health_vital_deaths_atlas_cvd', meta)
    v.write_manifest('health_vital_deaths_atlas_cvd', info, [{'kind': 'atlas', 'id': i, 'period': '2010-2019'} for i in ('7b9s-s8ck', 'uc9k-vc2j')],
                     {'skipped': dict(skipped), 'not_loaded': '2000-2009, Male/Female strata, Asian/Pacific Islander combined group, multi-year trend rows'})
    print({k: (x['rows'], x['suppressed_rows']) for k, x in info.items()}, 'ids', len(meta), dict(skipped))


if __name__ == '__main__':
    main()
