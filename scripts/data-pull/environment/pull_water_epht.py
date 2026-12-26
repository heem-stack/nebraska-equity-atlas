"""Stage the CDC National Environmental Public Health Tracking (EPHT) drinking-water, private-well, childhood-blood-lead and radon
measures for Nebraska. Reads the raw Nebraska responses saved by water_epht_fetch.py (<scratch>/water/epht/<measure>_<geoType>.json).

Community water system (CWS) measures (arsenic 769, nitrate 776, uranium 822, radium 817, TTHM 783, HAA5 790, atrazine 797, DEHP 802,
PCE 807, TCE 812) are published by CDC per CWS per year (annual mean, 2012-2021) with the county the system serves, the system id and
its population served; county measures here are computed from those system rows (a multi-county system appears in each of its counties).
Output files: geo_indicators_environment_water_epht_cws_county.json, ..._epht_wells_tract.json, ..._epht_state.json,
              geo_indicators_environment_lead_epht_county.json, geo_indicators_environment_radon_epht_county.json
"""
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, county_name, ne_tracts, pulled_at  # noqa: E402
from stage import add_meta, row, tract_name, write_rows  # noqa: E402

D = os.path.join(SCRATCH, 'water', 'epht')
SRC = 'CDC Environmental Public Health Tracking Network'
CWS = {  # key: (measure, label name, unit text, MCL, MCL text, main?)
    'arsenic': (769, 'arsenic', 'micrograms per liter', 10.0, '10 micrograms per liter', True),
    'nitrate': (776, 'nitrate', 'milligrams per liter', 10.0, '10 milligrams per liter (as nitrogen)', True),
    'uranium': (822, 'uranium', 'micrograms per liter', 30.0, '30 micrograms per liter', True),
    'radium': (817, 'radium', 'picocuries per liter', 5.0, '5 picocuries per liter (combined radium-226 and -228)', True),
    'tthm': (783, 'total trihalomethanes', 'micrograms per liter', 80.0, '80 micrograms per liter', True),
    'haa5': (790, 'haloacetic acids', 'micrograms per liter', 60.0, '60 micrograms per liter', True),
    'atrazine': (797, 'atrazine', 'micrograms per liter', 3.0, '3 micrograms per liter', False),
    'dehp': (802, 'di(2-ethylhexyl) phthalate', 'micrograms per liter', 6.0, '6 micrograms per liter', False),
    'pce': (807, 'tetrachloroethylene', 'micrograms per liter', 5.0, '5 micrograms per liter', False),
    'tce': (812, 'trichloroethylene', 'micrograms per liter', 5.0, '5 micrograms per liter', False),
}


def load(m, g=2):
    p = os.path.join(D, f'{m}_{g}.json')
    if not os.path.exists(p):
        return None
    j = json.load(open(p, encoding='utf-8'))
    # The API can return a same-numbered county of another state (Jefferson County KS came back under geoId 31095): keep Nebraska rows only.
    if 'rows' in j:
        j['rows'] = [r for r in j['rows'] if r.get('parentGeo') in (None, 'Nebraska') and str(r.get('parentGeoId') or '31') == '31' and (g != 2 or str(r.get('title', ', NE')).endswith(', NE'))]
    return j


def fnum(s):
    """'1,342.58' / '0.32%' / '12.4' -> float; None for 'No Data', 'Suppressed', 'Data Not Available' ..."""
    if s is None:
        return None
    t = str(s).replace(',', '').replace('%', '').strip()
    return float(t) if re.fullmatch(r'-?\d+(\.\d+)?', t) else None


def parse_rollover(r):
    d = {}
    for t in r.get('rollover') or []:
        if ':' in t:
            k, v = t.split(':', 1)
            d[k.strip()] = v.strip()
    return d


def cws_system_rows(m):
    """Deduped system-year rows: [{geo, year, pwsid, value, pop, cat}] for one measure."""
    j = load(m)
    if not j or j.get('status') != 'ok':
        return []
    seen, out = set(), []
    for r in j['rows']:
        ro = parse_rollover(r)
        pw = ro.get('PWS ID')
        v = fnum(r.get('dataValue'))
        if not pw or v is None:
            continue
        k = (r['geoId'], r['temporal'], pw)
        if k in seen:
            continue
        seen.add(k)
        out.append({'geo': r['geoId'], 'year': int(r['temporal']), 'pwsid': pw, 'value': v, 'pop': fnum((ro.get('Population Served') or '').replace(',', '')),
                    'cat': r.get('category')})
    return out


def cws_county_stats(rows, mcl):
    by = collections.defaultdict(list)
    for r in rows:
        by[(r['geo'], r['year'])].append(r)
    out = {}
    for k, rs in by.items():
        over = [r for r in rs if r['cat'] == 'Greater than MCL']
        pops = [(r['pop'], r['value']) for r in rs if r['pop']]
        tp = sum(p for p, _ in pops)
        out[k] = {'tested': len(rs), 'over': len(over), 'max': max(r['value'] for r in rs),
                  'pop_total': tp, 'pop_over': sum(r['pop'] or 0 for r in over),
                  'wmean': (sum(p * v for p, v in pops) / tp) if tp else None}
    return out


def build_cws():
    rows = []
    for key, (m, nm, per, mcl, mcltxt, main) in CWS.items():
        st = cws_county_stats(cws_system_rows(m), mcl)
        for (g, y), s in sorted(st.items()):
            gname = county_name(g)
            base = dict(source=SRC, vintage='EPHT 2012-2021', estimate_type='administrative_measure', quality_flag='administrative')
            rows.append(row(f'nea_env_water_{key}_systems_tested', f'Community water systems tested for {nm} (count)', 'county', g, gname, float(s['tested']), y, 'count', **base))
            rows.append(row(f'nea_env_water_{key}_systems_over_mcl', f'Community water systems with an annual mean {nm} above the limit (count)', 'county', g, gname, float(s['over']), y, 'count',
                            denominator=s['tested'], **base))
            rows.append(row(f'nea_env_water_{key}_max', f'Highest annual mean {nm} among community water systems ({per})', 'county', g, gname, round(s['max'], 4), y, 'rate', per=per,
                            denominator=s['tested'], **base))
            if main:
                rows.append(row(f'nea_env_water_{key}_over_mcl_share', f'Share of community water systems with an annual mean {nm} above the limit', 'county', g, gname,
                                round(100.0 * s['over'] / s['tested'], 3), y, 'percent_0_100', numerator=float(s['over']), denominator=float(s['tested']),
                                **dict(base, quality_flag='small_denominator' if s['tested'] < 5 else 'administrative')))
                if s['pop_total']:
                    rows.append(row(f'nea_env_water_{key}_people_over_mcl_share', f'Share of people served by community water systems with an annual mean {nm} above the limit', 'county', g, gname,
                                    round(100.0 * s['pop_over'] / s['pop_total'], 3), y, 'percent_0_100', numerator=float(s['pop_over']), denominator=float(s['pop_total']),
                                    **dict(base, quality_flag='small_denominator' if s['tested'] < 5 else 'administrative')))
                if s['wmean'] is not None:
                    rows.append(row(f'nea_env_water_{key}_wmean', f'Population-weighted mean of annual mean {nm} among community water systems ({per})', 'county', g, gname,
                                    round(s['wmean'], 4), y, 'rate', per=per, denominator=s['pop_total'], **dict(base, estimate_type='derived_mean')))
    return rows


def meta_cws():
    files = ['geo_indicators_environment_water_epht_cws_county.json']
    for key, (m, nm, per, mcl, mcltxt, main) in CWS.items():
        c = dict(subtopic='drinking_water', source='CDC Environmental Public Health Tracking Network (community water system data from state drinking water programs)', vintage='2012-2021 (EPHT release 2026)',
                 race_basis='not_applicable', race_basis_note='Water-system data carry no race of person; values describe the systems serving an area.', comparableAcrossRaces=False, files=files,
                 estimate_type='administrative measure (no margin of error)')
        base = f'Computed from the CDC Tracking Network community water system (CWS) annual mean {nm} (EPHT measure {m}); a system serving several counties is counted in each. Non-detects are carried as the zero CDC publishes. Limit used by CDC: {mcltxt}.'
        add_meta(f'nea_env_water_{key}_systems_tested', label=f'Community water systems tested for {nm} (count)', unit='count', kind='count', decimals=0, direction='neutral', measureType='count', definition=base, **c)
        add_meta(f'nea_env_water_{key}_systems_over_mcl', label=f'Community water systems with an annual mean {nm} above the limit (count)', unit='count', kind='count', decimals=0, direction='lower_better', measureType='count',
                 definition=base + ' Counts systems whose annual mean exceeded the limit.', **c)
        add_meta(f'nea_env_water_{key}_max', label=f'Highest annual mean {nm} among community water systems ({per})', unit='rate', per=per, kind='amount', decimals=2, direction='lower_better', measureType='descriptive',
                 definition=base + ' Highest system annual mean in the county.', **c)
        if main:
            add_meta(f'nea_env_water_{key}_over_mcl_share', label=f'Share of community water systems with an annual mean {nm} above the limit', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
                     definition=base + ' Systems above the limit divided by systems tested; fewer than 5 systems is flagged.', **c)
            add_meta(f'nea_env_water_{key}_people_over_mcl_share', label=f'Share of people served by community water systems with an annual mean {nm} above the limit', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
                     definition=base + ' People served by systems above the limit divided by people served by systems tested (population served per system as published; multi-county systems count fully in each county).', **c)
            add_meta(f'nea_env_water_{key}_wmean', label=f'Population-weighted mean of annual mean {nm} among community water systems ({per})', unit='rate', per=per, kind='amount', decimals=2, direction='lower_better', measureType='mean',
                     definition=base + ' Mean of system annual means weighted by population served; it describes tested systems, not private wells.', **dict(c, estimate_type='derived mean (no margin of error)'))


def suppress_reason(r):
    dv = (r.get('displayValue') or '').strip()
    if r.get('suppressionFlag') == '1' or dv.lower() == 'suppressed':
        return 'source_suppressed'
    return re.sub(r'[^a-z]+', '_', dv.lower()).strip('_') or 'no_data'


def build_lead():
    out = []
    spec = {1155: ('nea_env_lead_children_tested', 'Children under 6 tested for lead (percent of children)', 'tested', 'Percent of children under 6 years who had a blood lead test'),
            1534: ('nea_env_lead_bll_3_5', 'Children tested with confirmed blood lead of 3.5 micrograms per deciliter or more (percent of tested)', 'elevated', ''),
            1156: ('nea_env_lead_bll_5', 'Children tested with confirmed blood lead of 5 micrograms per deciliter or more (percent of tested)', 'elevated', '')}
    for m, (ind, label, kind, _) in spec.items():
        j = load(m)
        for r in j['rows']:
            v = fnum(r.get('dataValue'))
            n = fnum(r.get('secondaryValue'))
            g = r['geoId']
            if v is None:
                out.append(row(ind, label, 'county', g, county_name(g), None, int(r['temporal']), 'percent_0_100', source=SRC, vintage='EPHT 2017-2022', suppression_reason=suppress_reason(r), estimate_type='administrative_measure'))
            else:
                out.append(row(ind, label, 'county', g, county_name(g), v, int(r['temporal']), 'percent_0_100', numerator=n, source=SRC, vintage='EPHT 2017-2022',
                               estimate_type='administrative_measure', quality_flag='denominator_not_published'))
    return out


def meta_lead():
    c = dict(subtopic='lead', source='CDC Environmental Public Health Tracking Network (Nebraska DHHS blood lead surveillance)', vintage='2017-2022', race_basis='not_applicable',
             race_basis_note='The Tracking Network publishes these by county and age group only, with no race detail.', comparableAcrossRaces=False, files=['geo_indicators_environment_lead_epht_county.json'],
             estimate_type='surveillance count and percent (no margin of error; small counts suppressed by the source)')
    add_meta('nea_env_lead_children_tested', label='Children under 6 tested for lead (percent of children)', unit='percent_0_100', kind='share', decimals=1, direction='higher_better', measureType='share',
             definition='Percent of children under 6 years who had a blood lead test in the year (CDC Tracking measure 1155). The number tested is carried as the numerator; the child population denominator is not published. Source-suppressed county-years are empty with a reason.', **c)
    add_meta('nea_env_lead_bll_3_5', label='Children tested with confirmed blood lead of 3.5 micrograms per deciliter or more (percent of tested)', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
             definition='Percent of children under 6 years tested whose confirmed blood lead level was at or above the CDC 3.5 micrograms per deciliter reference value (CDC Tracking measure 1534; 2022 only). Number of children is the numerator; the tested count is not published.', **c)
    add_meta('nea_env_lead_bll_5', label='Children tested with confirmed blood lead of 5 micrograms per deciliter or more (percent of tested)', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
             definition='Percent of children under 6 years tested whose confirmed blood lead level was 5 micrograms per deciliter or more (CDC Tracking measure 1156; 2017-2021, the former CDC reference value). Number of children is the numerator.', **c)


RADON = {  # measure: (id, label, unit, per, kind, decimals, direction, measureType, source tag)
    742: ('nea_env_radon_tests_state', 'Buildings tested for radon in the year, state-reported tests (count)', 'count', None, 'count', 0, 'neutral', 'count', 'state'),
    747: ('nea_env_radon_median_state', 'Median radon level before mitigation, state-reported tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'median', 'state'),
    748: ('nea_env_radon_max_state', 'Highest radon level before mitigation, state-reported tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'descriptive', 'state'),
    1132: ('nea_env_radon_mean_state', 'Mean radon level before mitigation, state-reported tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'mean', 'state'),
    843: ('nea_env_radon_tests_lab', 'Buildings tested for radon in the year, laboratory-reported tests (count)', 'count', None, 'count', 0, 'neutral', 'count', 'lab'),
    864: ('nea_env_radon_tests_10yr_lab', 'Buildings tested for radon over a 10-year period, laboratory tests (count)', 'count', None, 'count', 0, 'neutral', 'count', 'lab'),
    865: ('nea_env_radon_test_rate_lab', 'Housing units tested for radon over a 10-year period per 10,000 units, laboratory tests', 'rate', 'housing units tested per 10,000 units', 'rate', 1, 'higher_better', 'rate', 'lab'),
    870: ('nea_env_radon_median_10yr_lab', 'Median radon level before mitigation over a 10-year period, laboratory tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'median', 'lab'),
    871: ('nea_env_radon_max_10yr_lab', 'Highest radon level before mitigation over a 10-year period, laboratory tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'descriptive', 'lab'),
    971: ('nea_env_radon_mean_10yr_lab', 'Mean radon level before mitigation over a 10-year period, laboratory tests (picocuries per liter)', 'rate', 'picocuries per liter of air', 'amount', 1, 'lower_better', 'mean', 'lab'),
}


def build_radon():
    out = []
    for m, (ind, label, unit, per, kind, dec, direc, mt, tag) in RADON.items():
        j = load(m)
        if not j or j.get('status') != 'ok':
            continue
        for r in j['rows']:
            g = r['geoId']
            v = fnum(r.get('dataValue'))
            ro = ' '.join(r.get('rollover') or [])
            few = '< 10 Tests' in ro
            extra = {'per': per} if per else {}
            if r.get('minimumTemporal'):
                extra['period'] = f"{r['minimumTemporal']}-{r['temporal']}"
            if v is None:
                out.append(row(ind, label, 'county', g, county_name(g), None, int(r['temporal']), unit, source=SRC, vintage='EPHT radon', suppression_reason=suppress_reason(r), estimate_type='administrative_measure', **extra))
            else:
                out.append(row(ind, label, 'county', g, county_name(g), v, int(r['temporal']), unit, source=SRC, vintage='EPHT radon', estimate_type='administrative_measure',
                               quality_flag='fewer_than_10_tests' if few else 'administrative', **extra))
    return out


def meta_radon():
    for m, (ind, label, unit, per, kind, dec, direc, mt, tag) in RADON.items():
        src = ('CDC Environmental Public Health Tracking Network (radon test results reported to Nebraska DHHS)' if tag == 'state'
               else 'CDC Environmental Public Health Tracking Network (radon test results from national laboratories)')
        extra = {'per': per} if per else {}
        add_meta(ind, label=label, unit=unit, kind=kind, decimals=dec, direction=direc, measureType=mt, subtopic='radon', comparableAcrossRaces=False, source=src, vintage='2014-2023' if tag == 'state' else '2005-2017 (lab)',
                 definition=f'{label}. Tests are voluntary and not a random sample of homes, so county values describe tested buildings only. County-years with fewer than 10 tests are flagged (fewer_than_10_tests) and are not reliable.',
                 race_basis='not_applicable', race_basis_note='Area measure; tested buildings carry no race of person.', estimate_type='administrative measure (no margin of error)',
                 files=['geo_indicators_environment_radon_epht_county.json'], **extra)


def build_wells():
    cw = ne_tracts()
    out, dropped = [], 0
    spec = {1582: ('nea_env_water_well_people', 'People dependent on private well water (count, 2010 estimate)', 'count', 2010, None),
            1583: ('nea_env_water_well_share', 'Share of people dependent on private well water (2010 estimate)', 'percent_0_100', 2010, None),
            1584: ('nea_env_water_well_nitrate', 'Modeled nitrate in private well water (milligrams per liter, tract average)', 'rate', 2024, 'milligrams per liter'),
            1585: ('nea_env_water_well_arsenic_prob', 'Modeled probability that private well arsenic exceeds 10 micrograms per liter', 'proportion', 2024, None)}
    for m, (ind, label, unit, year, per) in spec.items():
        j = load(m, 7)
        for r in j['rows']:
            g = r['geoId']
            if g not in cw:
                dropped += 1
                continue
            v = fnum(r.get('dataValue'))
            if m == 1583 and v is not None:
                # CDC publishes this 'Percent' measure as a 0-1 fraction (rollover text says 'Percent: 0.32%' for a tract whose well count / population is 0.33);
                # checked 2026-12-24: corr 0.995 with measure 1582 / ACS tract population over 508 tracts. Stored as percent_0_100.
                v = round(v * 100, 2)
            extra = {'per': per} if per else {}
            out.append(row(ind, label, 'tract', g, tract_name(g), v, year, unit, source=SRC, vintage='EPHT private well data 2024', estimate_type='modeled', quality_flag='modeled',
                           tract_boundaries='2020', suppression_reason=None if v is not None else suppress_reason(r), **extra))
    return out, dropped


def meta_wells():
    c = dict(subtopic='private_wells', source='CDC Environmental Public Health Tracking Network (USGS private well models; 2010 Census well dependence)', race_basis='not_applicable',
             race_basis_note='Area measure from USGS models; no race detail.', comparableAcrossRaces=False, files=['geo_indicators_environment_water_epht_wells_tract.json'])
    add_meta('nea_env_water_well_people', label='People dependent on private well water (count, 2010 estimate)', unit='count', kind='count', decimals=0, direction='neutral', measureType='count', vintage='2010 Census-based estimate',
             definition='Estimated number of people in the 2020 census tract who depended on private (self-supplied) wells in 2010 (CDC Tracking measure 1582, from USGS).', estimate_type='modeled (no margin of error)', **c)
    add_meta('nea_env_water_well_share', label='Share of people dependent on private well water (2010 estimate)', unit='percent_0_100', kind='share', decimals=1, direction='neutral', measureType='share', vintage='2010 Census-based estimate',
             definition='Estimated percent of people in the 2020 census tract who depended on private wells in 2010 (CDC Tracking measure 1583, published as a 0-1 fraction and multiplied by 100 here).', estimate_type='modeled (no margin of error)', **c)
    add_meta('nea_env_water_well_nitrate', label='Modeled nitrate in private well water (milligrams per liter, tract average)', unit='rate', per='milligrams per liter', kind='amount', decimals=2, direction='lower_better', measureType='mean', vintage='USGS model, EPHT 2024',
             definition='Average modeled nitrate concentration in private well water in the tract (CDC Tracking measure 1584, USGS national model). Private wells are not regulated or tested by public water programs; model values are not measurements of any home.', estimate_type='modeled (no margin of error)', **c)
    add_meta('nea_env_water_well_arsenic_prob', label='Modeled probability that private well arsenic exceeds 10 micrograms per liter', unit='proportion', kind='share', decimals=2, direction='lower_better', measureType='share', vintage='USGS model, EPHT 2024',
             definition='Average modeled probability (0 to 1) that arsenic in private well water in the tract exceeds 10 micrograms per liter (CDC Tracking measure 1585, USGS model).', estimate_type='modeled (no margin of error)', **c)


def build_state():
    out = []
    for m, ind, label in ((873, 'nea_env_water_cws_systems_epht', 'Community water systems in Nebraska (count, CDC Tracking Network)'),
                          (129, 'nea_env_water_cws_people_epht', 'People receiving water from community water systems in Nebraska (count, CDC Tracking Network)')):
        for r in load(m, 1)['rows']:
            out.append(row(ind, label, 'state', '31', 'Nebraska', fnum(r['dataValue']), int(r['temporal']), 'count', source=SRC, vintage='EPHT 2012-2021', estimate_type='administrative_count'))
        add_meta(ind, label=label, unit='count', kind='count', decimals=0, direction='neutral', measureType='count', subtopic='drinking_water', comparableAcrossRaces=False, source='CDC Environmental Public Health Tracking Network (EPA SDWIS)',
                 vintage='2012-2021', definition=label + '; from EPA SDWIS as processed by CDC (measures 873 and 129).', race_basis='not_applicable', race_basis_note='Area measure.',
                 estimate_type='administrative count', files=['geo_indicators_environment_water_epht_state.json'])
    return out


def main():
    ent = {'source': SRC, 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_water_epht.py'}
    rc = build_cws()
    print('cws', write_rows('geo_indicators_environment_water_epht_cws_county.json', rc, dict(ent, geo_levels=['county'])))
    meta_cws()
    rl = build_lead()
    print('lead', write_rows('geo_indicators_environment_lead_epht_county.json', rl, dict(ent, geo_levels=['county'])))
    meta_lead()
    rr = build_radon()
    print('radon', write_rows('geo_indicators_environment_radon_epht_county.json', rr, dict(ent, geo_levels=['county'])))
    meta_radon()
    rw, dropped = build_wells()
    print('wells', write_rows('geo_indicators_environment_water_epht_wells_tract.json', rw, dict(ent, geo_levels=['tract'])), 'dropped (tract not in crosswalk)', dropped)
    meta_wells()
    rs = build_state()
    print('state', write_rows('geo_indicators_environment_water_epht_state.json', rs, dict(ent, geo_levels=['state'])))


if __name__ == '__main__':
    main()
