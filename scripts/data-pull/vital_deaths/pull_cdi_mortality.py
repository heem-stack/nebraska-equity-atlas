"""CDC U.S. Chronic Disease Indicators (CDI), mortality questions, Nebraska, by race/ethnicity and sex.

Source: data.cdc.gov dataset hksd-2xuw "U.S. Chronic Disease Indicators" (CDC Division of Population Health), mortality rows are NVSS death-certificate
data (underlying cause unless the question says "underlying or contributing"). License: public (CDC open data). Geography: STATE only (Nebraska 'NE').
Race basis: race single, NON-Hispanic, plus Hispanic (any race): CDC NVSS convention (race_basis nonhispanic_all).
Cancer mortality questions are NOT loaded: topic-cancer owns cancer mortality and incidence (agreed 2026-12-23).
Years: single calendar years 2019-2022 for the cardiovascular / COPD / diabetes / liver / asthma questions; cancer mortality questions carry 5-year
pooled periods (2015-2019, 2016-2020, 2017-2021) published by U.S. Cancer Statistics.
Values: age-adjusted rate per 100,000 (2000 US standard population) with 95% CI, and the number of deaths. Suppressed cells (too few cases) are rows with value null.
Writes geo_indicators_health_vital_deaths_cdi_state_2015_2022.json (+ manifest + metadata).
"""
import collections, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

DS = 'hksd-2xuw'
SRC = 'CDC U.S. Chronic Disease Indicators (NCHS NVSS mortality) via data.cdc.gov hksd-2xuw'
FILE = 'geo_indicators_health_vital_deaths_cdi_state_2015_2022.json'

# question text (prefix) -> (slug, reader label, definition fragment)
Q = [
    ('Chronic liver disease mortality among all people, underlying cause', 'chronic_liver_disease', 'Chronic liver disease', 'chronic liver disease and cirrhosis (underlying cause)'),
    ('Asthma mortality among all people, underlying cause', 'asthma', 'Asthma', 'asthma (underlying cause)'),
    ('Cerebrovascular disease (stroke) mortality among all people, underlying cause', 'stroke', 'Stroke', 'cerebrovascular disease / stroke (underlying cause)'),
    ('Coronary heart disease mortality among all people, underlying cause', 'coronary_heart_disease', 'Coronary heart disease', 'coronary heart disease (underlying cause)'),
    ('Diseases of the heart mortality among all people, underlying cause', 'heart_disease', 'Heart disease', 'diseases of the heart (underlying cause)'),
    ('Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying cause', 'copd_underlying_45plus', 'COPD, adults 45+ (underlying cause)', 'COPD among adults 45 and older (underlying cause)'),
    ('Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying or contributing cause', 'copd_any_45plus', 'COPD, adults 45+ (underlying or contributing cause)', 'COPD among adults 45 and older (underlying or contributing cause)'),
    ('Diabetes mortality among all people, underlying or contributing cause', 'diabetes', 'Diabetes (underlying or contributing cause)', 'diabetes (underlying or contributing cause)'),
    ('Diabetic ketoacidosis mortality among all people, underlying or contributing cause', 'diabetic_ketoacidosis', 'Diabetic ketoacidosis (underlying or contributing cause)', 'diabetic ketoacidosis (underlying or contributing cause)'),
]
QMAP = {q: rest for q, *rest in Q}
RACE = {
    'Overall': 'all', 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', 'Hispanic': 'hispanic',
    'American Indian or Alaska Native, non-Hispanic': 'aian', 'Asian, non-Hispanic': 'asian',
    'Native Hawaiian or Other Pacific Islander, non-Hispanic': 'nhpi', 'Multiracial, non-Hispanic': 'multiracial',
}
SEX = {'Male': '_male', 'Female': '_female'}
VT = {'Age-adjusted Rate': 'rate', 'Number': 'count'}  # crude rate and age strata are not loaded (derivable / shard budget); recorded in the ledger


def main():
    raw = v.socrata(DS, where="locationabbr='NE' AND (question like '%mortality%') AND stratificationcategory1 in ('Overall','Race/Ethnicity','Sex')",
                    select='yearstart,yearend,question,datavaluetype,datavalue,datavalueunit,lowconfidencelimit,highconfidencelimit,stratificationcategory1,stratification1,datavaluefootnote,datavaluefootnotesymbol')
    rows, seen, skipped = [], set(), collections.Counter()
    meta = {}
    vint = collections.defaultdict(set)
    for x in raw:
        q = x['question']
        if q not in QMAP:
            skipped['question_not_in_scope:' + q[:70]] += 1; continue
        vt = VT.get(x['datavaluetype'])
        if not vt:
            skipped['valuetype:' + x['datavaluetype']] += 1; continue
        slug, label, deff = QMAP[q]
        cat, st = x['stratificationcategory1'], x['stratification1']
        sfx = ''
        if cat == 'Sex':
            sfx = SEX[st]; rg = 'all'
            if vt == 'count':
                skipped['sex_count_not_loaded'] += 1; continue
        else:
            rg = RACE.get(st)
            if rg is None:
                skipped['race:' + st] += 1; continue
        y0, y1 = int(x['yearstart']), int(x['yearend'])
        year = y0 if y0 == y1 else f'{y0}-{y1}'
        iid = f'nea_vital_cdi_{slug}_death_rate{sfx}' if vt == 'rate' else f'nea_vital_cdi_{slug}_deaths'
        sx_lab = '' if sfx == '' else (', males' if sfx == '_male' else ', females')
        lab = f'{label} death rate{sx_lab}, age-adjusted' if vt == 'rate' else f'{label} deaths'
        dv = v.num(x.get('datavalue'))
        k = (iid, rg, str(year))
        if k in seen:
            raise SystemExit(f'duplicate {k}')
        seen.add(k)
        unit = 'rate_per_100k' if vt == 'rate' else 'count'
        r = v.make_row(iid, lab, '31', 'state', 'Nebraska', rg, year, dv, unit, 'CDC-CDI-NVSS',
                       ci_low=v.num(x.get('lowconfidencelimit')), ci_high=v.num(x.get('highconfidencelimit')),
                       reason=('low_n' if 'suppress' in (x.get('datavaluefootnote') or '').lower() else 'api_no_estimate'),
                       footnote=x.get('datavaluefootnote'), vintage=str(year))
        if vt == 'count' and dv is not None:
            r['value'] = int(round(dv))
        rows.append(r)
        vint[iid].add(str(year))
        if iid not in meta:
            meta[iid] = {
                'label': lab, 'domain': 'health', 'unit': unit, 'kind': 'rate' if vt == 'rate' else 'count', 'decimals': 1 if vt == 'rate' else 0,
                'direction': 'lower_better' if vt == 'rate' else 'neutral', 'comparableAcrossRaces': vt == 'rate',
                'definition': (f'Age-adjusted death rate per 100,000 (2000 US standard population) for {deff}' if vt == 'rate' else f'Number of deaths from {deff}') +
                              ('; males only' if sfx == '_male' else '; females only' if sfx == '_female' else '') +
                              '. Nebraska residents; race single non-Hispanic except Hispanic (any race). Cells with too few deaths are suppressed by the source.',
                'source': SRC, 'vintage': '', 'subtopic': 'cause_of_death', 'race_basis': 'nonhispanic_all',
                'race_basis_note': 'CDC NVSS death certificates: single race non-Hispanic (White, Black, AIAN, Asian, NHPI, multiracial), Hispanic any race.',
            }
    for iid, ys in vint.items():
        meta[iid]['vintage'] = '-'.join(sorted(ys)[0].split('-')[:1] + sorted(ys)[-1].split('-')[-1:])
    n = v.write_rows(FILE, rows)
    sup = sum(1 for r in rows if r['suppressed'])
    v.merge_metadata('health_vital_deaths_cdi', meta)
    v.write_manifest('health_vital_deaths_cdi', {FILE: {'rows': n, 'suppressed_rows': sup, 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': 'cdi', 'id': DS, 'period': '2015-2022'}],
                     {'skipped': dict(skipped), 'not_loaded': 'CDI crude rates (derivable) and age-stratified rows (shard budget); sex strata loaded for rates only',
                      'license': 'CDC open data (public domain US government work)'})
    print(FILE, n, 'suppressed', sup, 'ids', len(meta), 'skipped', dict(skipped))


if __name__ == '__main__':
    main()
