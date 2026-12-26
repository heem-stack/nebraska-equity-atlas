"""CDC Mapping Injury, Overdose, and Violence (MIOV): suicide, homicide, firearm and drug-overdose deaths for Nebraska.

Source: CDC NCIPC, data.cdc.gov  fpsi-y8tj (state), psx4-wq38 (county of residence), 4day-mt2f (census-tract aggregations); NVSS death records.
License: public domain U.S. government work. Updated monthly. Race: ALL RACES only (no race detail is published).
Rates: deaths per 100,000 residents, CRUDE (not age-adjusted; the data dictionary calls it 'Rate of deaths per 100,000 people').
Suppression / reliability (data dictionary): count_sup is '1-9' when 1-9 deaths; the county / tract rate is then a Bayesian MODEL estimate (rate_m = 1) with a
credible interval (rate_m_ci); rate -999 = unstable rate (not published).  Modeled rows are kept with quality_flag 'modeled_bayesian' and ci_low/ci_high.
Periods loaded: calendar years (state/county 2019-2024, tract aggregations 2022-2024). The trailing-twelve-month window is NOT loaded (a moving window with a different
date range per measure); it is recorded in the ledger as available.
Tract level: the source does NOT publish per-tract rates. It publishes 'tract aggregations' (114 Nebraska groups of contiguous tracts, id NE-xxxx-xxxx, member
tract FIPS in `name`). The aggregation value is attached to each member tract under SEPARATE ids (*_tract_group_*) with cluster_id/cluster_size so it is never read as a single-tract rate.
Writes geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json and geo_indicators_health_vital_deaths_miov_tract_group_2022_2024.json.
"""
import collections, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

SRC = 'CDC NCIPC Mapping Injury, Overdose, and Violence (NVSS death records) via data.cdc.gov'
F_SC = 'geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json'
F_TR = 'geo_indicators_health_vital_deaths_miov_tract_group_2022_2024.json'
INTENT = {
    'All_Suicide': ('suicide', 'Suicide', 'deaths from suicide by any method'),
    'FA_Suicide': ('firearm_suicide', 'Firearm suicide', 'deaths from firearm suicide'),
    'All_Homicide': ('homicide', 'Homicide', 'deaths from homicide by any method'),
    'FA_Homicide': ('firearm_homicide', 'Firearm homicide', 'deaths from firearm homicide'),
    'FA_Deaths': ('firearm', 'Firearm injury', 'deaths from any firearm injury (suicide, homicide, unintentional, legal intervention, undetermined)'),
    'Drug_OD': ('drug_overdose', 'Drug overdose (unintentional or undetermined intent)', 'deaths from unintentional or undetermined-intent drug overdose'),
}


def parse_ci(s):
    m = re.match(r'^\s*(-?[\d.]+)\s*-\s*(-?[\d.]+)\s*$', s or '')
    return (float(m.group(1)), float(m.group(2))) if m else (None, None)


def mk(x, level, gid, gname, ids, meta, extra=None, group=False):
    slug, label, deff = INTENT[x['intent']]
    year = int(x['period'])
    sfx = '_tract_group' if group else ''
    rid = f'nea_vital_miov_{slug}{sfx}_death_rate'
    cs = (x.get('count_sup') or '').strip()
    count = int(cs) if cs.isdigit() else None
    rate = v.num(x.get('rate'))
    unstable = x.get('rate') is not None and float(x['rate']) <= -999
    modeled = str(x.get('rate_m', '')).strip().split('.')[0] == '1'
    lo, hi = parse_ci(x.get('rate_m_ci'))
    if unstable or rate is None:
        rows = [v.make_row(rid, '', gid, level, gname, 'all', year, None, 'rate_per_100k', 'CDC-MIOV', reason='unstable_rate' if unstable else 'api_no_estimate',
                           footnote=f'count {cs}' if cs else None, extra=extra)]
    else:
        rows = [v.make_row(rid, '', gid, level, gname, 'all', year, round(rate, 1), 'rate_per_100k', 'CDC-MIOV', numerator=count, ci_low=lo, ci_high=hi,
                           quality_flag='modeled_bayesian' if modeled else 'observed',
                           footnote='1-9 deaths: Bayesian model-based rate' if modeled else None, extra=extra)]
    lab_rate = f'{label} death rate, crude{", tract-group estimate" if group else ""}'
    rows[0]['indicator'] = lab_rate
    if rid not in meta:
        meta[rid] = {
            'label': lab_rate, 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': False,
            'definition': f'Crude {deff} per 100,000 residents (CDC Mapping Injury, Overdose, and Violence). All races combined: the source publishes no race detail. '
                          'Where 1-9 deaths occurred the rate is a Bayesian model estimate with a credible interval and is flagged modeled.' +
                          (' Published for aggregations of contiguous census tracts, not single tracts: every tract in a group shows the group value.' if group else ''),
            'source': SRC, 'vintage': '2022-2024' if group else '2019-2024', 'subtopic': 'injury_overdose_violence', 'race_basis': 'not_applicable',
            'race_basis_note': 'All races combined; the source publishes no race detail.'}
    out = rows
    if not group and level in ('state', 'county'):
        cid = f'nea_vital_miov_{slug}_deaths'
        r2 = v.make_row(cid, f'{label} deaths', gid, level, gname, 'all', year, count, 'count', 'CDC-MIOV', reason='low_n' if cs == '1-9' else 'api_no_estimate',
                        footnote='1-9 deaths: count suppressed by NCHS rule' if cs == '1-9' else None)
        out = rows + [r2]
        if cid not in meta:
            meta[cid] = {'label': f'{label} deaths', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                         'definition': f'Number of {deff}, by county of residence, all races (CDC MIOV). Counts of 1-9 are suppressed.', 'source': SRC, 'vintage': '2019-2024',
                         'subtopic': 'injury_overdose_violence', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}
    return out


def main():
    cw = {x['geography_id'] for x in json.load(open(os.path.join(v.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'tract'}
    meta, rows_sc, rows_tr = {}, [], []
    skipped = collections.Counter()
    # state
    for x in v.socrata('fpsi-y8tj', where="geoid='31'"):
        if x['period'] == 'TTM': skipped['ttm_state'] += 1; continue
        rows_sc += mk(x, 'state', '31', 'Nebraska', None, meta)
    cn = v.counties()
    for x in v.socrata('psx4-wq38', where="st_geoid='31'"):
        if x['period'] == 'TTM': skipped['ttm_county'] += 1; continue
        gid = x['geoid']
        if gid not in cn: skipped['county_not_in_crosswalk'] += 1; continue
        rows_sc += mk(x, 'county', gid, cn[gid], None, meta)
    cl_seen = {}
    for x in v.socrata('4day-mt2f', where="st_geoid='31'"):
        if x['period'] == 'TTM': skipped['ttm_tract'] += 1; continue
        members = [t.strip() for t in x['name'].split(',') if t.strip()]
        cl_seen[x['geoid']] = members
        for t in members:
            if t not in cw: skipped['member_tract_not_in_crosswalk'] += 1; continue
            rows_tr += mk(x, 'tract', t, f'Census Tract {t[5:]}, {v.counties()[t[:5]]}', None, meta, extra={'cluster_id': x['geoid'], 'cluster_size': len(members)}, group=True)
    n1 = v.write_rows(F_SC, rows_sc)
    n2 = v.write_rows(F_TR, rows_tr)
    v.merge_metadata('health_vital_deaths_miov', meta)
    v.write_manifest('health_vital_deaths_miov', {F_SC: {'rows': n1, 'suppressed_rows': sum(1 for r in rows_sc if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows_sc})},
                                                  F_TR: {'rows': n2, 'suppressed_rows': sum(1 for r in rows_tr if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows_tr}), 'clusters': len(cl_seen)}},
                     [{'kind': 'miov', 'id': i, 'period': '2019-2024'} for i in ('fpsi-y8tj', 'psx4-wq38', '4day-mt2f')], {'skipped': dict(skipped), 'tract_clusters_note': 'aggregations of contiguous tracts'})
    print(F_SC, n1, F_TR, n2, dict(skipped), 'clusters', len(cl_seen))


if __name__ == '__main__':
    main()
