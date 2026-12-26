"""Second look at the cells where verify_epa_sites.py found a difference (no network): the staged county is coordinate-based, while ECHO's county filter
and the FRS Interests FIPS_CODE are based on the county name/code each record carries. Re-group the SAME downloaded roster by the record's own county
name / FIPS and see how many of the differing cells then match exactly. Appends 'alt_regrouping' to the report written by verify_epa_sites.py."""
import json
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT  # noqa: E402
from epa_echo import cwa_roster_ne, roster_ne  # noqa: E402
from epa_sites_core import cafo_facilities, echo_measures  # noqa: E402
import pull_epa_sites as P  # noqa: E402
import verify_epa_sites as V  # noqa: E402

IND = {'nea_env_caa_facilities': 'caa_permitted', 'nea_env_npdes_facilities': 'npdes_permitted', 'nea_env_rcra_handlers': 'rcra_handlers', 'nea_env_echo_significant_violation': 'echo_sig_violation',
       'nea_env_echo_current_violation': 'echo_current_violation', 'nea_env_echo_violation_3yr': 'echo_violation_3yr', 'nea_env_echo_formal_action_facilities': 'echo_formal_5yr',
       'nea_env_echo_informal_action_facilities': 'echo_informal_5yr', 'nea_env_echo_inspected_5yr': 'echo_inspected_5yr', 'nea_env_echo_penalties': 'echo_penalties_5yr'}
LAYER = {'RCRA_LQG': 'rcra_lqg', 'RCRA_TSD': 'rcra_tsdf', 'RMP': 'rmp', 'NPDES_MAJOR': 'npdes_major'}


def main():
    rep = json.load(open(V.REPORT))
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))

    class G:
        counties = {x['geography_id']: x['name'] for x in cw if x['geography_type'] == 'county'}
    rows, snap, _ = roster_ne()
    byname, byfips = defaultdict(lambda: defaultdict(float)), defaultdict(lambda: defaultdict(float))
    for r in rows:
        m = echo_measures(r)
        n = P.exact_county(r['FacCounty'], G)
        f = r['FacDerivedStctyFIPS'] if r['FacDerivedStctyFIPS'] in G.counties else None
        for k, v in m.items():
            if n:
                byname[n][k] += v
            if f:
                byfips[f][k] += v
    out = {}
    a = rep['A_echo_county_aggregates']['disagreements']
    ok_name = sum(1 for x in a if abs(byname[x['county']][IND[x['measure']]] - x['echo_county_query']) < 0.5)
    ok_within = sum(1 for x in a if abs(byname[x['county']][IND[x['measure']]] - x['echo_county_query']) <= 3)
    out['A'] = {'differing_cells': len(a), 'match_exactly_when_grouped_by_the_record_county_name': ok_name, 'within_3_facilities_when_grouped_by_name': ok_within}
    b = rep['B_frs_interests']['disagreements']
    bl = [x for x in b if x['layer'] in LAYER]
    ok_fips = sum(1 for x in bl if abs(byfips[x['county']][LAYER[x['layer']]] - x['frs']) < 0.5)
    ok_nm = sum(1 for x in bl if abs(byname[x['county']][LAYER[x['layer']]] - x['frs']) < 0.5)
    out['B'] = {'differing_cells_total': len(b), 'differing_cells_for_layers_with_an_ECHO_equivalent': len(bl), 'match_when_grouped_by_ECHO_derived_county_FIPS': ok_fips,
                'match_when_grouped_by_county_name': ok_nm,
                'note': 'ACRES and SEMS_NPL have no ECHO roster equivalent; ACRES (FRS interests, 356 NE registry ids) is a different universe from the CIMC brownfield property list (381 properties); SEMS_NPL is compared to the CIMC NPL count in C'}
    cwa = cwa_roster_ne(snap)
    by_c = defaultdict(list)
    for r in cwa:
        c = P.exact_county(r['CWPCounty'], G)
        if c:
            by_c[c].append(r)
    d = rep['D_cafo_get_qid']['disagreements']
    ok = 0
    for x in d:
        caf = cafo_facilities(by_c.get(x['county'], []))
        mine = len(caf) if x['measure'].endswith('any_permit') else sum(1 for v in caf.values() if v['active'])
        ok += mine == x['echo_cwa_county_query']
    out['D'] = {'differing_cells': len(d), 'match_exactly_when_grouped_by_the_permit_record_county_name': ok}
    rep['alt_regrouping'] = out
    json.dump(rep, open(V.REPORT, 'w'), indent=1)
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
