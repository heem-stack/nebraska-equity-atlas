"""Census SAHIE (Small Area Health Insurance Estimates) for Nebraska: state by race/age/income, county all races by age/sex/income, 2006-2024.

API: https://api.census.gov/data/timeseries/healthins/sahie (key read in-process). Model-based estimates (ACS + administrative records + IRS + SNAP + Medicaid/CHIP):
the 90% margin of error is carried; rows are flagged 'modeled' (reliability standard section 3: ranked only against other modeled values).
State rows carry the race and ethnicity categories the Census publishes for the year: 2008-2020 All, White non-Hispanic, Black non-Hispanic, Hispanic; 2021+ also
AIAN, Asian, NHPI and two or more races (all non-Hispanic). County rows are all races only.
Existing site series sahie_uninsured_under65_pct / sahie_uninsured_under19_pct cover 2015-2024: this script backfills 2006-2014 under the same ids (separate file) and adds new
age x income combinations and counts under new ids for all years.
Output: public/data/geo_indicators_health_insurance_sahie_*.json (written only here).
"""
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

BASE = 'https://api.census.gov/data/timeseries/healthins/sahie'
YEARS = list(range(2006, 2025))
RACECAT = {'0': 'all', '1': 'white', '2': 'black', '3': 'hispanic', '4': 'aian', '5': 'asian', '6': 'nhpi', '7': 'multiracial'}
SRC = 'U.S. Census Bureau, Small Area Health Insurance Estimates (SAHIE) program, API timeseries/healthins/sahie'
RACE_NOTE = ('SAHIE race groups are non-Hispanic race alone (White, Black, American Indian and Alaska Native, Asian, Native Hawaiian and Other Pacific Islander) '
             'or two or more races, plus Hispanic of any race; before 2021 only White, Black and Hispanic are published. Groups do not overlap. State level only; county estimates are all races.')
AGE = {'0': 'under 65', '1': '18 to 64', '4': 'under 19', '5': '21 to 64'}
IPR = {'0': 'any income', '1': 'income at or below 200% of poverty', '2': 'income at or below 250% of poverty', '3': 'income at or below 138% of poverty',
       '4': 'income at or below 400% of poverty', '5': 'income 138% to 400% of poverty'}
# (agecat, iprcat) -> (id, label); existing ids reused for the two combos the site already carries
COMBOS = {
    ('0', '0'): ('sahie_uninsured_under65_pct', 'Uninsured rate, under 65 (SAHIE model estimate)', True),
    ('4', '0'): ('sahie_uninsured_under19_pct', 'Uninsured rate, children under 19 (SAHIE model estimate)', True),
    ('1', '0'): ('nea_hi_sahie_unins_18_64_pct', 'Uninsured rate, adults 18-64 (SAHIE model estimate)', False),
    ('0', '3'): ('nea_hi_sahie_unins_u65_le138_pct', 'Uninsured rate, under 65 with income at or below 138% of poverty (SAHIE model estimate)', False),
    ('5', '3'): ('nea_hi_sahie_unins_21_64_le138_pct', 'Uninsured rate, adults 21-64 with income at or below 138% of poverty (SAHIE model estimate)', False),
    ('0', '1'): ('nea_hi_sahie_unins_u65_le200_pct', 'Uninsured rate, under 65 with income at or below 200% of poverty (SAHIE model estimate)', False),
    ('0', '2'): ('nea_hi_sahie_unins_u65_le250_pct', 'Uninsured rate, under 65 with income at or below 250% of poverty (SAHIE model estimate)', False),
    ('0', '4'): ('nea_hi_sahie_unins_u65_le400_pct', 'Uninsured rate, under 65 with income at or below 400% of poverty (SAHIE model estimate)', False),
    ('0', '5'): ('nea_hi_sahie_unins_u65_138_400_pct', 'Uninsured rate, under 65 with income 138% to 400% of poverty (SAHIE model estimate)', False),
    ('4', '1'): ('nea_hi_sahie_unins_u19_le200_pct', 'Uninsured rate, children under 19 with income at or below 200% of poverty (SAHIE model estimate)', False),
}
COUNT_COMBOS = {('0', '0'): ('nea_hi_sahie_uninsured_u65_count', 'People under 65 without health insurance (SAHIE model estimate)', 'NUI'),
                ('0', '3'): ('nea_hi_sahie_uninsured_u65_le138_count', 'People under 65 at or below 138% of poverty without health insurance (SAHIE model estimate)', 'NUI'),
                ('4', '0'): ('nea_hi_sahie_uninsured_u19_count', 'Children under 19 without health insurance (SAHIE model estimate)', 'NUI')}
GET = 'NAME,PCTUI_PT,PCTUI_MOE,NUI_PT,NUI_MOE,NIC_PT,NIC_MOE,NIPR_PT,NIPR_MOE,RACECAT,AGECAT,SEXCAT,IPRCAT'


def pull():
    ck = c.key('CENSUS_API_KEY')
    data = {}
    for yr in YEARS:
        for geo, q in (('state', 'for=state:31'), ('county', 'for=county:*&in=state:31')):
            try:
                d = c.http_json(f'{BASE}?get={GET}&{q}&time={yr}&key={ck}')
            except c.SourceError as e:
                print('skip', yr, geo, e)
                continue
            h = d[0]
            data[(yr, geo)] = [dict(zip(h, r)) for r in d[1:]]
    return data


def main():
    data = pull()
    rows = []
    back = []
    for (yr, geo), recs in sorted(data.items()):
        for r in recs:
            ac, ic, sc, rc = r['AGECAT'], r['IPRCAT'], r['SEXCAT'], r['RACECAT']
            race = RACECAT.get(rc)
            if race is None or sc != '0':
                continue
            if geo == 'county' and race != 'all':
                continue
            gid = '31' if geo == 'state' else '31' + r['county']
            gname = 'Nebraska' if geo == 'state' else c.county_name(gid)
            if (ac, ic) in COMBOS:
                sid, lab, existing = COMBOS[(ac, ic)]
                if sid not in c.META:
                    c.reg(sid, lab, 'percent', 'lower_better',
                          f'Model-based percent of people ({AGE[ac]}, {IPR[ic]}) with no health insurance coverage (Census SAHIE, 90% margin of error). State rows by race and ethnicity; county rows all races only.',
                          SRC, '2006-2024', 'uninsured_sahie', per='percent of people in the group', kind='share', race_basis='nonhispanic_all', race_note=RACE_NOTE, comparable=True, modeled=True)
                v, _ = c.parse_num(r['PCTUI_PT'])
                m, _ = c.parse_num(r['PCTUI_MOE'])
                row = c.mkrow(sid, v, yr, level=geo, gid=gid, gname=gname, race=race, source=f'SAHIE {yr}', moe=m, suppressed=v is None, reason='sahie_not_published' if v is None else None, flag='modeled_estimate')
                (back if (existing and yr <= 2014) else rows).append(row) if not (existing and yr >= 2015) else None
            if (ac, ic) in COUNT_COMBOS:
                sid, lab, col = COUNT_COMBOS[(ac, ic)]
                if sid not in c.META:
                    c.reg(sid, lab, 'count', 'lower_better',
                          f'Model-based number of people ({AGE[ac]}, {IPR[ic]}) with no health insurance coverage (Census SAHIE, 90% margin of error).', SRC, '2006-2024', 'uninsured_sahie', per='people', kind='count',
                          race_basis='nonhispanic_all', race_note=RACE_NOTE, modeled=True)
                v, _ = c.parse_num(r['NUI_PT'])
                m, _ = c.parse_num(r['NUI_MOE'])
                rows.append(c.mkrow(sid, v, yr, level=geo, gid=gid, gname=gname, race=race, source=f'SAHIE {yr}', moe=m, suppressed=v is None, reason='sahie_not_published' if v is None else None, flag='modeled_estimate'))
    # sex splits (all ages under 65, all incomes), state and county all races
    for sex, lab in (('1', 'males'), ('2', 'females')):
        sid = f'nea_hi_sahie_unins_u65_{lab}_pct'
        c.reg(sid, f'Uninsured rate, {lab} under 65 (SAHIE model estimate)', 'percent', 'lower_better',
              f'Model-based percent of {lab} under 65 with no health insurance (Census SAHIE, 90% margin of error), all races.', SRC, '2006-2024', 'uninsured_sahie', per=f'percent of {lab} under 65', kind='share', comparable=True, modeled=True)
        for (yr, geo), recs in sorted(data.items()):
            for r in recs:
                if r['AGECAT'] == '0' and r['IPRCAT'] == '0' and r['SEXCAT'] == sex and r['RACECAT'] == '0':
                    gid = '31' if geo == 'state' else '31' + r['county']
                    v, _ = c.parse_num(r['PCTUI_PT'])
                    m, _ = c.parse_num(r['PCTUI_MOE'])
                    rows.append(c.mkrow(sid, v, yr, level=geo, gid=gid, gname=('Nebraska' if geo == 'state' else c.county_name(gid)), source=f'SAHIE {yr}', moe=m, suppressed=v is None, flag='modeled_estimate'))
    out = collections.defaultdict(list)
    for r in rows:
        out['geo_indicators_health_insurance_sahie_state_county_2006_2024.json'].append(r)
    for r in back:
        out['geo_indicators_health_insurance_sahie_backfill_2006_2014.json'].append(r)
    for fn, lst in out.items():
        seen, keep = set(), []
        for r in lst:
            k = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
            if k in seen:
                continue
            seen.add(k)
            keep.append(r)
        c.atomic_write_text(os.path.join(c.OUT, fn), json.dumps(keep, separators=(',', ':'), ensure_ascii=False))
        print('wrote', fn, len(keep), 'ids', len({r['indicator_id'] for r in keep}), 'races', sorted({r['race_group'] for r in keep}))
    c.dump_json(os.path.join(c.STAGE, 'sahie_meta.json'), c.META, indent=1)
    c.dump_json(os.path.join(c.STAGE, 'sahie_raw.json'), {f'{k[0]}_{k[1]}': v for k, v in data.items()})


if __name__ == '__main__':
    main()
