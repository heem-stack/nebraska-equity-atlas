"""CDC Vision and Eye Health Surveillance System (VEHSS) modeled estimates: vision loss / blindness prevalence, Nebraska state + 93 counties, by race/ethnicity.

Source: data.cdc.gov Socrata dataset qeru-k2y2 (public domain, no key). 'Modeled Estimate' = Bayesian meta-analytic composite of several surveys.
Nebraska rows exist for data year 2024 only. Staged: topic 'Visual Function' / category 'Measured Visual Acuity' (best-corrected acuity: any vision loss, visual impairment,
US-defined blindness; presenting acuity: any vision loss), all ages, both sexes, all persons (no risk-factor stratum), crude and age-adjusted prevalence.
Race groups published: All races; Black, non-Hispanic; Hispanic, any race; White, non-Hispanic; Other. (Nebraska has no Asian / AIAN / NHPI strata in this source.)
Status in the reliability standard: modeled. Carries ci_low/ci_high (95%), moe (90% level converted), numerator, sample_size (source) as sample_num/sample_n.
Usage: python vehss_pull.py
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

DS = 'qeru-k2y2'
SRC = 'CDC Vision and Eye Health Surveillance System (VEHSS) modeled estimates (data.cdc.gov qeru-k2y2)'
RESP = {'Any vision loss': ('any_vision_loss', 'Any vision loss (best-corrected visual acuity worse than 20/40)'),
        'Visual impairment': ('visual_impairment', 'Visual impairment (best-corrected visual acuity 20/40 or worse but better than 20/200)'),
        'US-defined blindness': ('blindness', 'US-defined blindness (best-corrected visual acuity 20/200 or worse)'),
        'Presenting with any vision loss': ('presenting_any_vision_loss', 'Any vision loss with usual correction (presenting visual acuity)')}
RACE = {'All races': ('all', 'All'), 'Black, non-Hispanic': ('black', 'Black'), 'Hispanic, any race': ('hispanic', 'Latino'),
        'White, non-Hispanic': ('white', 'White'), 'Other': ('other', 'Other')}
DT = {'Crude Prevalence': ('crude', 'crude prevalence'), 'Adjusted Prevalence': ('ageadj', 'age-adjusted prevalence')}
NOTE = ('VEHSS race/ethnicity: Black and White are NON-Hispanic; Hispanic is any race; Other combines all remaining non-Hispanic groups (Asian, American Indian/Alaska Native, '
        'Native Hawaiian/Pacific Islander, multiracial). Modeled estimates: not direct counts.')


def main():
    names = d.county_names()
    where = ("stateabbr='NE' AND topic='Visual Function' AND riskfactor='All persons' AND age='All ages' AND sex='Both sexes' "
             "AND data_value_type in ('Crude Prevalence','Adjusted Prevalence')")
    data = d.soda_get(DS, {'$where': where, '$limit': '50000'})
    state = d.soda_get(DS, {'$where': where.replace("stateabbr='NE'", "locationabbr='NE' AND geographiclevel='State'"), '$limit': '50000'})
    rows, meta, seen = [], {}, set()
    for r in state + data:
        resp = RESP.get(r['response'])
        race = RACE.get(r['raceethnicity'])
        dt = DT.get(r['data_value_type'])
        if not (resp and race and dt):
            continue
        lvl = r['geographiclevel'].lower()
        gid = '31' if lvl == 'state' else r['locationid']
        if lvl == 'county' and gid not in names:
            continue
        iid = f'dd.vehss.{resp[0]}.{dt[0]}'
        label = f'{resp[1].split(" (")[0]} (CDC VEHSS modeled, {dt[1]})'
        v = r.get('data_value'); lo, hi = r.get('low_confidence_limit'), r.get('high_confidence_limit')
        key = (iid, gid, int(r['yearstart']), race[0])
        if key in seen:
            continue
        seen.add(key)
        row = dict(indicator_id=iid, indicator=label, domain='health', geography_id=gid, geography_level=lvl,
                   geography_name='Nebraska' if lvl == 'state' else names[gid]['name'], race_group=race[0], raceth_label=race[1],
                   unit='percent', year=int(r['yearstart']), source='CDC-VEHSS-modeled', modeled=True)
        if v in (None, ''):
            row.update(value=None, suppressed=True, suppression_reason='api_no_estimate')
        else:
            fv = float(v)
            row.update(value=fv, suppressed=False)
            if lo not in (None, '') and hi not in (None, ''):
                row.update(ci_low=float(lo), ci_high=float(hi), moe=round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 3), moe_level=0.95)
            if r.get('numerator') not in (None, ''): row['sample_num'] = int(float(r['numerator']))
            if r.get('sample_size') not in (None, ''): row['sample_n'] = int(float(r['sample_size']))
        rows.append(row)
        if iid not in meta:
            meta[iid] = dict(label=label, domain='health', subTopic='vision_disability', unit='percent_0_100', kind='share', decimals=2, direction='lower_better',
                             comparableAcrossRaces=dt[0] == 'ageadj', measureType='share',
                             definition=(f'{resp[1]}: {dt[1]} among people of all ages in Nebraska, CDC VEHSS composite (modeled) estimate. Both sexes, no risk-factor stratum.'),
                             source=SRC, vintage='2024', pooled=False, race_basis='nonhispanic_all', race_basis_note=NOTE, modeled=True)
    rows.sort(key=lambda r: (r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group']))
    name = 'geo_indicators_disability_vehss_state_county_2024.json'
    path, nb = d.write_staged(name, rows)
    print(name, len(rows), nb, 'suppressed', sum(1 for r in rows if r.get('suppressed')), 'ids', len(meta))
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_vehss_indicator_metadata.json'), meta, indent=1)
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_vehss.json'),
                  {'domain': 'disability_vehss', 'pulled_at': d.pulled_at(), 'source': SRC, 'script': 'scripts/data-pull/disability/vehss_pull.py',
                   'files': {name: {'rows': len(rows), 'indicator_ids': len(meta), 'levels': sorted({r['geography_level'] for r in rows}),
                                    'races': sorted({r['race_group'] for r in rows}), 'years': ['2024'], 'suppressed_rows': sum(1 for r in rows if r.get('suppressed'))}},
                   'note': 'Nebraska rows exist for data year 2024 only. Age-adjusted values are the ones to compare across places and races.'}, indent=1)


if __name__ == '__main__':
    main()
