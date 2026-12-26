"""Life expectancy at birth, Nebraska: census tracts (USALEEP 2010-2015) and state by sex (NCHS U.S. State Life Tables 2018-2021).

USALEEP (U.S. Small-area Life Expectancy Estimates Project: NCHS, NAPHSIS, RWJF), data.cdc.gov 5h56-n989: one estimate per 2010 census tract for 2010-2015 pooled deaths
(five years of deaths and populations pooled), all races/sexes combined, with a standard error. 34 Nebraska tracts have no estimate (value null, reason 'not_estimated': tracts with
too few deaths or population). Tract ids use 2010 tract boundaries; only tracts that exist in public/data/geo_crosswalk.json (2020 tracts) are written; unmatched
2010 tracts are listed in the manifest (boundary changes: not remapped, never apportioned).
State by sex (a5a8-jsrq 2018, ncvk-7amm 2019, ss2j-8ajj 2020, it4f-frdc 2021): Total, Male, Female with standard error.  Race: all races (the NCHS state life tables are not
published by race; Black/White/Hispanic/AIAN/Asian life expectancy by county comes from County Health Rankings: see pull_chr.py).
Writes geo_indicators_health_vital_deaths_life_expectancy_2010_2021.json.
"""
import collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

SRC_TRACT = 'CDC NCHS U.S. Small-area Life Expectancy Estimates Project (USALEEP) 2010-2015 via data.cdc.gov'
SRC_STATE = 'CDC NCHS U.S. State Life Tables via data.cdc.gov'
FILE = 'geo_indicators_health_vital_deaths_life_expectancy_2010_2021.json'


def tract_code(full_ct_num):
    # '9654.00' -> '965400' ; '9654.01' -> '965401' (6-digit census tract code = round(number x 100))
    return str(int(round(float(full_ct_num) * 100))).zfill(6)


def main():
    cw = json.load(open(os.path.join(v.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    tracts = {x['geography_id']: x['name'] for x in cw if x['geography_type'] == 'tract'}
    name2fips = {x['name']: x['geography_id'] for x in cw if x['geography_type'] == 'county'}
    rows, meta, unmatched = [], {}, []
    iid = 'nea_vital_usaleep_life_expectancy_tract'
    n_src = 0
    for x in v.socrata('5h56-n989', where="state_name='Nebraska'"):
        if x.get('full_ct_num') in (None, ''):
            le_s = v.num(x.get('le'))
            rows.append(v.make_row('nea_vital_usaleep_life_expectancy_state', 'Life expectancy at birth, state (USALEEP 2010-2015)', '31', 'state', 'Nebraska', 'all', '2010-2015', le_s, 'years', 'CDC-NCHS-USALEEP',
                                   se=v.num(x.get('se_le')), period='2010-2015', vintage='2010-2015'))
            continue  # state row
        n_src += 1
        cf = name2fips.get(x['county_name'])
        if not cf:
            unmatched.append(('county?', x['county_name'], x['full_ct_num'])); continue
        gid = cf + tract_code(x['full_ct_num'])
        if gid not in tracts:
            unmatched.append(('tract_not_in_crosswalk', gid, x.get('le'))); continue
        le = v.num(x.get('le'))
        se = v.num(x.get('se_le'))
        rows.append(v.make_row(iid, 'Life expectancy at birth (tract, 2010-2015)', gid, 'tract', tracts[gid], 'all', '2010-2015', le, 'years', 'CDC-NCHS-USALEEP',
                               se=se, reason='not_estimated', footnote=None if le is not None else 'USALEEP published no estimate for this tract', period='2010-2015', vintage='2010-2015'))
    meta[iid] = {'label': 'Life expectancy at birth (tract, 2010-2015)', 'domain': 'health', 'unit': 'years', 'kind': 'mean', 'decimals': 1, 'direction': 'higher_better', 'comparableAcrossRaces': False,
                 'definition': 'Life expectancy at birth in years for the census tract, from deaths and populations pooled over 2010-2015 (CDC NCHS USALEEP); all races and sexes combined; 2010 tract boundaries. '
                               'A standard error is published; tracts with too few deaths or residents have no estimate.',
                 'source': SRC_TRACT, 'vintage': '2010-2015', 'subtopic': 'life_expectancy', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; USALEEP is not published by race.'}
    meta['nea_vital_usaleep_life_expectancy_state'] = {'label': 'Life expectancy at birth, state (USALEEP 2010-2015)', 'domain': 'health', 'unit': 'years', 'kind': 'mean', 'decimals': 1, 'direction': 'higher_better', 'comparableAcrossRaces': False,
                 'definition': 'Life expectancy at birth in years for Nebraska, from deaths and populations pooled over 2010-2015 (CDC NCHS USALEEP state row); all races and sexes combined, with a standard error.',
                 'source': SRC_TRACT, 'vintage': '2010-2015', 'subtopic': 'life_expectancy', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}
    # state by sex
    for ds, yr in (('a5a8-jsrq', 2018), ('ncvk-7amm', 2019), ('ss2j-8ajj', 2020), ('it4f-frdc', 2021)):
        w = "area='Nebraska'" if ds == 'it4f-frdc' else "state='Nebraska'"
        for x in v.socrata(ds, where=w):
            sx = {'Total': '', 'Male': '_male', 'Female': '_female'}[x['sex']]
            lab = 'Life expectancy at birth' + ('' if not sx else (', males' if sx == '_male' else ', females'))
            sid = 'nea_vital_nchs_life_expectancy_state' + sx
            val = v.num(x.get('le') or x.get('leb'))
            rows.append(v.make_row(sid, lab + ' (NCHS state life tables)', '31', 'state', 'Nebraska', 'all', yr, val, 'years', 'CDC-NCHS-state-life-tables', se=v.num(x.get('se'))))
            meta.setdefault(sid, {'label': lab + ' (NCHS state life tables)', 'domain': 'health', 'unit': 'years', 'kind': 'mean', 'decimals': 1, 'direction': 'higher_better', 'comparableAcrossRaces': False,
                                  'definition': 'Life expectancy at birth in years, Nebraska residents%s, from the NCHS U.S. State Life Tables (single calendar year), with a standard error. All races combined.' % ('' if not sx else (', males' if sx == '_male' else ', females')),
                                  'source': SRC_STATE, 'vintage': '2018-2021', 'subtopic': 'life_expectancy', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; the NCHS state life tables are not published by race.'})
    n = v.write_rows(FILE, rows)
    v.merge_metadata('health_vital_deaths_life_expectancy', meta)
    ntract = sum(1 for r in rows if r['geography_level'] == 'tract')
    v.write_manifest('health_vital_deaths_life_expectancy', {FILE: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': 'usaleep', 'id': '5h56-n989', 'period': '2010-2015'}] + [{'kind': 'state_life_table', 'id': d, 'period': str(y)} for d, y in (('a5a8-jsrq', 2018), ('ncvk-7amm', 2019), ('ss2j-8ajj', 2020), ('it4f-frdc', 2021))],
                     {'tract_source_rows': n_src, 'tract_rows_written': ntract, 'tract_unmatched': len(unmatched), 'tract_unmatched_examples': unmatched[:15]})
    print(FILE, n, 'tract rows', ntract, 'of', n_src, 'unmatched', len(unmatched), unmatched[:5])


if __name__ == '__main__':
    main()
