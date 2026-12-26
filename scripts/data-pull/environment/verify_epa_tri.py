"""Independent verification of the staged TRI county-year cells.

Staged values come from the TRI Basic Data File CSVs (parse_basic_csv -> facility_year -> roll_up -> geography). This script recomputes seeded
random (county, year) cells from a DIFFERENT source path: the Envirofacts REST tables TRI_REPORTING_FORM, TRI_RELEASE_QTY (per environmental
medium), TRI_TRANSFER_QTY (per off-site waste-management code) and TRI_CHEM_INFO (carcinogen / metal / unit flags), joined server-side by county FIPS
and reporting year. Measures compared per cell: facilities, on-site, air, water, land releases, off-site release transfers (excluding the POTW
release share, which EPA derives from POTW percentages and is not recomputable from raw tables), carcinogen releases (same exclusion).
Also: forms per reporting year (REST COUNT vs CSV rows, all years), facility roster (REST TRI_FACILITY vs the CSV facilities: ZIP, county).
Writes C:\\...\\fix-reports\\topic-environment-facilities-tri-verification.json
"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import http_json, OUT  # noqa: E402
from epa_fetch_tri_csv import fetch_all  # noqa: E402
from epa_out import STAGE_DIR  # noqa: E402
from epa_tri_core import GRAMS_PER_POUND, parse_basic_csv  # noqa: E402

E = 'https://data.epa.gov/efservice/'
REPORT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\topic-environment-facilities-tri-verification.json'
RELEASE_CODES = {'M10', 'M41', 'M62', 'M71', 'M81', 'M82', 'M72', 'M63', 'M66', 'M67', 'M64', 'M65', 'M73', 'M79', 'M90', 'M94', 'M99'}
METAL_RELEASE = {'M40', 'M61'}  # a release only for metals and metal compounds
AIR = {'AIR FUG', 'AIR STACK'}
# Before reporting year 1991-era forms, quantities under 1,000 lb could be reported as a range code instead of a number. The TRI Basic Data Files carry the
# range MIDPOINT (A: 1-10 lb = 5, B: 11-499 = 250, C: 500-999 = 750). In the Envirofacts tables the codes are 1 (5 lb), 2 and 3 (250 lb) and 4 (750 lb); the
# mapping was read off the Basic Data CSV values of 485 range-coded air/water rows in the disagreeing cells of a first run (codes 1->5.0 x196, 2->250 x28,
# 3->250 x227, 4->750 x34; no exceptions), then re-run on the whole seeded sample.
RANGE_MID = {'1': 5.0, '2': 250.0, '3': 250.0, '4': 750.0}
RANGE_SEEN = {}


def paged(path, step=1000):
    out, off = [], 0
    while True:
        d = http_json(f'{E}{path}/rows/{off}:{off + step - 1}/JSON')
        out += d
        if len(d) < step:
            return out
        off += step


def chem_info():
    d = paged('TRI_CHEM_INFO')
    return {x['tri_chem_id']: x for x in d}


def rest_cell(fips, year, chem):
    base = f'TRI_FACILITY/STATE_COUNTY_FIPS_CODE/{fips}/TRI_REPORTING_FORM/REPORTING_YEAR/{year}'
    forms = paged(base)
    docs = {f['doc_ctrl_num']: f for f in forms}
    cell = {'facilities': len({f['tri_facility_id'] for f in forms}), 'forms': len(docs), 'onsite': 0.0, 'air': 0.0, 'water': 0.0, 'land': 0.0, 'offsite_ex_potw': 0.0, 'carcinogen_ex_potw': 0.0}
    if not docs:
        return cell
    k = lambda doc: 1.0 / GRAMS_PER_POUND if chem.get(docs[doc]['tri_chem_id'], {}).get('unit_of_measure', 'Pounds') == 'Grams' else 1.0  # noqa: E731
    for q in paged(base + '/TRI_RELEASE_QTY'):
        doc = q['doc_ctrl_num']
        tot = q.get('total_release')
        if tot is None:
            rc = str(q.get('release_range_code') or '')
            if rc not in RANGE_MID:
                continue
            RANGE_SEEN[rc] = RANGE_SEEN.get(rc, 0) + 1
            tot = RANGE_MID[rc]
        v = float(tot) * k(doc)
        cell['onsite'] += v
        med = q['environmental_medium']
        if med in AIR:
            cell['air'] += v
        elif med == 'WATER':
            cell['water'] += v
        else:
            cell['land'] += v
        if chem.get(docs[doc]['tri_chem_id'], {}).get('carc_ind') == '1':
            cell['carcinogen_ex_potw'] += v
    for q in paged(base + '/TRI_TRANSFER_QTY'):
        doc = q['doc_ctrl_num']
        code = q.get('type_of_waste_management')
        tot = q.get('total_transfer')
        if tot is None:
            rc = str(q.get('transfer_range_code') or '')
            if rc not in RANGE_MID:
                continue
            RANGE_SEEN['t' + rc] = RANGE_SEEN.get('t' + rc, 0) + 1
            tot = RANGE_MID[rc]
        ci = chem.get(docs[doc]['tri_chem_id'], {})
        if code in RELEASE_CODES or (code in METAL_RELEASE and ci.get('metal_ind') == '1'):
            v = float(tot) * k(doc)
            cell['offsite_ex_potw'] += v
            if ci.get('carc_ind') == '1':
                cell['carcinogen_ex_potw'] += v
    return cell


def staged_cell(rows_idx, fips, year, potw):
    g = lambda ind: rows_idx.get((ind, fips, year), (None,))[0]  # noqa: E731
    return {'facilities': g('nea_env_tri_facilities'), 'onsite': g('nea_env_tri_releases_onsite'), 'air': g('nea_env_tri_releases_air'), 'water': g('nea_env_tri_releases_water'),
            'land': g('nea_env_tri_releases_land'), 'offsite_ex_potw': (g('nea_env_tri_releases_offsite') or 0) - potw.get(('off', fips, year), 0.0),
            'carcinogen_ex_potw': (g('nea_env_tri_releases_carcinogens') or 0) - potw.get(('carc', fips, year), 0.0)}


def main(n_cells=330, seed=20261224):
    fac = json.load(open(os.path.join(STAGE_DIR, 'tri_facilities.json')))['facilities']
    rows = json.load(open(os.path.join(OUT, 'geo_indicators_environment_epa_tri_county.json'), encoding='utf-8'))
    idx = {(r['indicator_id'], r['geography_id'], r['year']): (r['value'],) for r in rows}
    # POTW release share per county-year, from the CSV parse (needed because it cannot be recomputed from raw tables)
    raw = fetch_all()
    forms = []
    for y in sorted(raw):
        forms += parse_basic_csv(raw[y])
    potw = {}
    for f in forms:
        c = fac[f['trifd']]['county']
        if not c:
            continue
        potw[('off', c, f['year'])] = potw.get(('off', c, f['year']), 0.0) + f['q']['potw_rlse']
        if f['carc']:
            potw[('carc', c, f['year'])] = potw.get(('carc', c, f['year']), 0.0) + f['q']['potw_rlse']
    years = sorted(raw)
    counties = sorted({r['geography_id'] for r in rows})
    rnd = random.Random(seed)
    nonzero = [(r['geography_id'], r['year']) for r in rows if r['indicator_id'] == 'nea_env_tri_facilities' and r['value'] > 0]
    allcells = [(c, y) for c in counties for y in years]
    cells = rnd.sample(nonzero, n_cells // 2) + rnd.sample(allcells, n_cells - n_cells // 2)
    cells = list(dict.fromkeys(cells))
    chem = chem_info()
    cmp_rows, bad, errors = [], [], []
    from concurrent.futures import ThreadPoolExecutor

    def one(c):
        try:
            return c, rest_cell(c[0], c[1], chem), None
        except Exception as e:  # noqa: BLE001  (Envirofacts intermittently answers HTTP 500 for large joins)
            return c, None, str(e)[:160]

    with ThreadPoolExecutor(2) as ex:  # request pacing (<= 4 per second) is enforced inside common.http_bytes
        results = list(ex.map(one, cells))
    for (fips, y), r, err in results:
        if err:
            errors.append({'county': fips, 'year': y, 'error': err})
            continue
        s = staged_cell(idx, fips, y, potw)
        for m in ('facilities', 'onsite', 'air', 'water', 'land', 'offsite_ex_potw', 'carcinogen_ex_potw'):
            a, b = r[m], s[m]
            ok = abs(a - b) <= max(0.5, 1e-6 * max(abs(a), abs(b)))
            cmp_rows.append((fips, y, m, a, b, ok))
            if not ok:
                bad.append({'county': fips, 'year': y, 'measure': m, 'rest': a, 'staged': b})
    # forms per year, REST COUNT vs CSV rows
    fy = {}
    for y in years:
        d = http_json(f'{E}TRI_FACILITY/STATE_ABBR/NE/TRI_REPORTING_FORM/REPORTING_YEAR/{y}/COUNT/JSON')
        fy[y] = (d[0]['TOTALQUERYRESULTS'], sum(1 for f in forms if f['year'] == y))
    # facility roster
    rf = paged('TRI_FACILITY/STATE_ABBR/NE')
    csvf = {f['trifd'] for f in forms}
    restf = {x['tri_facility_id']: x for x in rf}
    zip_bad = [(t, restf[t]['zip_code'], fac[t]['zip']) for t in csvf if t in restf and (restf[t]['zip_code'] or '')[:5] != fac[t]['zip']]
    cty_bad = [(t, restf[t]['state_county_fips_code'], fac[t]['county'], fac[t]['name']) for t in csvf if t in restf and restf[t]['state_county_fips_code'] != fac[t]['county']]
    rep = {
        'range_code_rows_used (code -> n; t = transfer)': RANGE_SEEN,
        'cells_sampled': len(cells), 'cells_nonzero_stratum': n_cells // 2, 'values_compared': len(cmp_rows), 'values_agree': sum(1 for x in cmp_rows if x[5]),
        'agreement_rate': round(sum(1 for x in cmp_rows if x[5]) / len(cmp_rows), 6),
        'cells_fully_agree': sum(1 for c in cells if all(x[5] for x in cmp_rows if (x[0], x[1]) == c)),
        'disagreements': bad, 'rest_errors_cells_not_compared': errors,
        'forms_per_year_rest_vs_csv': {str(y): v for y, v in fy.items()}, 'forms_per_year_all_equal': all(a == b for a, b in fy.values()),
        'facilities': {'rest_tri_facility_rows': len(rf), 'csv_unique_facilities': len(csvf), 'in_rest_not_csv': sorted(set(restf) - csvf), 'in_csv_not_rest': sorted(csvf - set(restf)),
                       'zip_mismatch': zip_bad, 'county_mismatch_rest_vs_staged_county': cty_bad},
    }
    # Facilities whose TRI county field differs from the county of their (FRS) point: check the point against the Census geocoder and show that the
    # remaining disagreements disappear when those facilities are placed by the TRI county field (i.e. they are an assignment-policy difference, not a data error)
    fyj = json.load(open(os.path.join(STAGE_DIR, 'tri_facility_year.json')))
    mv = [t for t, f in fac.items() if f['source_county'] and f['source_county'] != f['county']]
    chk = []
    for t in mv:
        f = fac[t]
        g = http_json(f"https://geocoding.geo.census.gov/geocoder/geographies/coordinates?x={f['lon']}&y={f['lat']}&benchmark=Public_AR_Current&vintage=Current_Current&format=json")['result']['geographies']
        chk.append({'trifd': t, 'name': f['name'], 'city': f['city'], 'tri_county_field': f['source_county'], 'staged_county': f['county'], 'census_geocoder_county_of_point': g['Counties'][0]['GEOID']})
    key = {'onsite': 'onsite', 'air': 'air', 'water': 'water', 'land': 'land', 'offsite_ex_potw': 'offsite', 'carcinogen_ex_potw': 'carcinogen'}
    adj = {}
    for t in mv:
        f = fac[t]
        for k, val in fyj.items():
            tt, yy = k.split('|')
            if tt != t:
                continue
            yy = int(yy)
            for m, src in list(key.items()) + [('facilities', None)]:
                dv = 1 if src is None else val[src]
                adj[(f['county'], yy, m)] = adj.get((f['county'], yy, m), 0) - dv
                adj[(f['source_county'], yy, m)] = adj.get((f['source_county'], yy, m), 0) + dv
    unres = [x for x in bad if abs(x['staged'] + adj.get((x['county'], x['year'], x['measure']), 0) - x['rest']) > max(0.5, 1e-6 * abs(x['rest']))]
    rep['reassigned_facilities_census_check'] = chk
    rep['disagreements_resolved_if_those_facilities_use_the_TRI_county_field'] = {'resolved': len(bad) - len(unres), 'of': len(bad), 'unresolved': unres}
    json.dump(rep, open(REPORT, 'w'), indent=1)
    print({k: v for k, v in rep.items() if k not in ('forms_per_year_rest_vs_csv', 'disagreements', 'facilities')})
    print('disagreements', len(bad), bad[:12])
    print('facilities', {k: (v if not isinstance(v, list) else v[:6]) for k, v in rep['facilities'].items()})


if __name__ == '__main__':
    main()
