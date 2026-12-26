"""Independent verification of the staged county-level facility/site inventories (geo_indicators_environment_epa_sites_county.json).

Four independent paths, each different from the pull (which downloads the whole ECHO state roster as CSV and the CIMC feature service):
  A. ECHO server-side county aggregates: echo_rest_services.get_facilities?p_st=NE&p_co=<COUNTY> summary counts (CAARows, CWARows, RCRRows, SVRows, CVRows,
     V3Rows, FEARows, InfFEARows, INSPRows, TotalPenalties) vs the matching staged measures. ECHO filters on the facility's county NAME field; the pull assigns
     the county from the coordinates, so cells with imprecise coordinates or wrong source county names can differ (listed).
  B. FRS Interests feature services (a different EPA system: Facility Registry Service): RCRA_LQG, RCRA_TSD, RMP, NPDES_MAJOR, ACRES, SEMS_NPL distinct
     registry ids per county FIPS_CODE vs the staged counts.
  C. EPA's NPL status table (Superfund_National_Priorities_List_(NPL)_Sites_with_Status_Information): final / deleted / proposed per county.
  D. CAFO: ECHO CWA service queried per county (p_co) and read through get_qid JSON with qcolumns (not the state CSV): distinct CAFO facilities.
Report: fix-reports\\topic-environment-facilities-sites-verification.json"""
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, http_json  # noqa: E402
import epa_echo as E  # noqa: E402
from epa_sites_core import cafo_facilities  # noqa: E402

REPORT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\topic-environment-facilities-sites-verification.json'
AGS = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services/'
MAP_A = {'CAARows': 'nea_env_caa_facilities', 'CWARows': 'nea_env_npdes_facilities', 'RCRRows': 'nea_env_rcra_handlers', 'SVRows': 'nea_env_echo_significant_violation',
         'CVRows': 'nea_env_echo_current_violation', 'V3Rows': 'nea_env_echo_violation_3yr', 'FEARows': 'nea_env_echo_formal_action_facilities',
         'InfFEARows': 'nea_env_echo_informal_action_facilities', 'INSPRows': 'nea_env_echo_inspected_5yr', 'TotalPenalties': 'nea_env_echo_penalties'}
MAP_B = {'RCRA_LQG': ['nea_env_rcra_large_generators'], 'RCRA_TSD': ['nea_env_rcra_tsdf'], 'RMP': ['nea_env_rmp_facilities'], 'NPDES_MAJOR': ['nea_env_npdes_major_dischargers'],
         'ACRES': ['nea_env_brownfield_properties'], 'SEMS_NPL': ['nea_env_superfund_npl_final', 'nea_env_superfund_npl_deleted']}


def ags_all(layer, where, fields):
    out, off = [], 0
    while True:
        q = urllib.parse.urlencode({'where': where, 'outFields': fields, 'returnGeometry': 'false', 'orderByFields': 'OBJECTID', 'resultOffset': off, 'resultRecordCount': 1000, 'f': 'json'})
        d = http_json(f'{AGS}{layer}/FeatureServer/0/query?{q}')
        fs = [f['attributes'] for f in d['features']]
        out += fs
        if not d.get('exceededTransferLimit'):
            return out
        off += len(fs)


def main():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    counties = {x['geography_id']: x['name'].replace(' County, NE', '') for x in cw if x['geography_type'] == 'county'}
    rows = json.load(open(os.path.join(OUT, 'geo_indicators_environment_epa_sites_county.json'), encoding='utf-8'))
    st = {(r['indicator_id'], r['geography_id']): r['value'] for r in rows}
    cmp = {'A_echo_county_aggregates': [], 'B_frs_interests': [], 'C_npl_status': [], 'D_cafo_get_qid': []}

    for fips, name in counties.items():                                                       # A
        d = json.loads(E.get(E.BASE + 'echo_rest_services.get_facilities?output=JSON&' + urllib.parse.urlencode({'p_st': 'NE', 'p_co': name.upper()})).decode())['Results']
        for k, ind in MAP_A.items():
            v = d[k]
            theirs = float(str(v).replace('$', '').replace(',', '')) if v not in (None, '') else 0.0
            mine = float(st[(ind, fips)])
            cmp['A_echo_county_aggregates'].append({'county': fips, 'measure': ind, 'echo_county_query': theirs, 'staged': mine, 'ok': abs(theirs - mine) < 0.5})

    for layer, inds in MAP_B.items():                                                         # B
        recs = ags_all('FRS_INTERESTS_' + layer, "STATE_CODE='NE'", 'REGISTRY_ID,FIPS_CODE,OBJECTID')
        byc = {}
        for r in recs:
            byc.setdefault(str(r['FIPS_CODE']), set()).add(r['REGISTRY_ID'])
        for fips in counties:
            mine = sum(st[(i, fips)] for i in inds)
            theirs = len(byc.get(fips, ()))
            cmp['B_frs_interests'].append({'county': fips, 'layer': layer, 'frs': theirs, 'staged': mine, 'ok': theirs == mine})

    npl = ags_all('Superfund_National_Priorities_List_(NPL)_Sites_with_Status_Information', "State='Nebraska'", 'Site_Name,County,Status,Latitude,Longitude')   # C
    st_n = {}
    for r in npl:
        st_n.setdefault((str(r['County']).upper().replace(' COUNTY', ''), r['Status']), 0)
        st_n[(str(r['County']).upper().replace(' COUNTY', ''), r['Status'])] += 1
    status_names = {(s) for (_c, s) in st_n}
    for fips, name in counties.items():
        for stat, ind in (('NPL Site', 'nea_env_superfund_npl_final'), ('Deleted NPL Site', 'nea_env_superfund_npl_deleted')):
            theirs = sum(v for (c, s), v in st_n.items() if c == name.upper() and str(s) == stat)
            cmp['C_npl_status'].append({'county': fips, 'status': stat, 'epa_npl_table': theirs, 'staged': st[(ind, fips)], 'ok': theirs == st[(ind, fips)]})

    for fips, name in counties.items():                                                       # D
        d = json.loads(E.get(E.BASE + 'cwa_rest_services.get_facilities?output=JSON&' + urllib.parse.urlencode({'p_st': 'NE', 'p_co': name.upper()})).decode())['Results']
        rows_c, page = [], 1
        n = int(d['QueryRows'])
        while len(rows_c) < n:
            q = json.loads(E.get(E.BASE + 'cwa_rest_services.get_qid?output=JSON&qid=%s&pageno=%d&qcolumns=9,2,53,63' % (d['QueryID'], page)).decode())['Results']
            fs = q.get('Facilities') or []
            if not fs:
                break
            rows_c += fs
            page += 1
        caf = cafo_facilities(rows_c)
        for key, theirs, ind in (('all', len(caf), 'nea_env_cafo_any_permit'), ('active', sum(1 for v in caf.values() if v['active']), 'nea_env_cafo_active')):
            cmp['D_cafo_get_qid'].append({'county': fips, 'measure': ind, 'echo_cwa_county_query': theirs, 'staged': st[(ind, fips)], 'rows_read': len(rows_c), 'rows_expected': n, 'ok': theirs == st[(ind, fips)]})

    # E. statewide: ECHO's own p_st=NE summary vs the sum of staged county values (the gap is facilities with no county) + national context
    d = json.loads(E.get(E.BASE + 'echo_rest_services.get_facilities?output=JSON&p_st=NE').decode())['Results']
    try:   # national context (ECHO may refuse an unfiltered national query: then it is simply not reported)
        nat = json.loads(E.get(E.BASE + 'echo_rest_services.get_facilities?output=JSON&p_st=').decode())['Results']
    except Exception:  # noqa: BLE001
        nat = {}
    state_tot = {}
    for k, ind in MAP_A.items():
        theirs = float(str(d[k]).replace('$', '').replace(',', ''))
        mine = sum(float(st[(ind, f)]) for f in counties)
        state_tot[ind] = {'echo_state_query': theirs, 'staged_sum_of_counties': mine, 'unlocated_to_county': theirs - mine,
                          'national_echo': float(str(nat[k]).replace('$', '').replace(',', '')) if nat.get(k) else None}
    rep = {'E_statewide_totals': state_tot, 'npl_statuses_seen': sorted(map(str, status_names))}
    for k, v in cmp.items():
        ok = sum(1 for x in v if x['ok'])
        rep[k] = {'cells': len(v), 'agree': ok, 'rate': round(ok / len(v), 4) if v else None, 'disagreements': [x for x in v if not x['ok']]}
    json.dump(rep, open(REPORT, 'w'), indent=1)
    for k, v in rep.items():
        if isinstance(v, dict) and 'cells' in v:
            print(k, v['cells'], v['agree'], v['rate'], 'disagree', len(v['disagreements']))


if __name__ == '__main__':
    main()
