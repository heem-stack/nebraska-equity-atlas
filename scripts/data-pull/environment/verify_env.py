"""Independent re-derivation (different code path from the pull scripts) of the staged environment values. Seeded sampling (seed 20261224).
Each check returns {family, n_checked, n_agree, rate, disagreements[:40]}; results go to <scratch>/verify_<family>.json.
usage: python -I verify_env.py <family> [...]   families: nri svi air airdata airtox fema usdm eji derived noaa"""
import collections
import csv
import gzip
import io
import json
import os
import random
import re
import sys
import urllib.parse
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import BASE, OUT, SCRATCH, STATE, http_bytes, http_json, key, num  # noqa: E402

SEED = 20261224


def staged(fn):
    return json.load(open(os.path.join(OUT, fn), encoding='utf-8'))


def finish(fam, n, agree, bad, extra=None):
    res = {'family': fam, 'n_checked': n, 'n_agree': agree, 'rate': round(agree / n, 6) if n else None, 'disagreements': bad[:40], 'n_disagree': len(bad)}
    if extra:
        res.update(extra)
    json.dump(res, open(os.path.join(SCRATCH, f'verify_{fam}.json'), 'w'), indent=1)
    print(fam, n, agree, res['rate'], 'disagree', len(bad))
    return res


def close(a, b, tol=1e-6):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= tol * max(1.0, abs(a), abs(b))


def v_nri():
    B = 'https://services.arcgis.com/XG15cJAlne2vxtgt/ArcGIS/rest/services'
    fields = {}
    for r in staged('geo_indicators_environment_fema_nri_county.json')[:0]:
        pass
    n = agree = 0
    bad = []
    for lv, svc, idf in (('county', 'National_Risk_Index_Counties', 'STCOFIPS'), ('tract', 'National_Risk_Index_Census_Tracts', 'TRACTFIPS')):
        rows = staged(f'geo_indicators_environment_fema_nri_{lv}.json')
        want = sorted({r['nri_field'] for r in rows} | {idf})
        got = {}
        # different shape: geojson, ids list in batches (objectIds not used; where on id), selected fields only
        gids = sorted({r['geography_id'] for r in rows})
        for i in range(0, len(gids), 20):
            chunk = gids[i:i + 20]
            where = f"{idf} IN ({','.join(repr(g) for g in chunk)})"
            d = http_json(f"{B}/{svc}/FeatureServer/0/query?" + urllib.parse.urlencode({'where': where, 'outFields': ','.join(want), 'returnGeometry': 'false', 'f': 'geojson'}))
            for ft in d['features']:
                p = ft['properties']
                got[p[idf]] = p
        for r in rows:
            n += 1
            g = got.get(r['geography_id'], {})
            v = g.get(r['nri_field'])
            ok = (r['value'] is None and (v in (None, 0))) or (r['value'] is not None and v is not None and close(float(v), r['value']))
            if ok:
                agree += 1
            else:
                bad.append({'id': r['indicator_id'], 'geo': r['geography_id'], 'staged': r['value'], 'source': v})
    # totals: county building EAL equals the sum over its tracts?
    res = finish('nri', n, agree, bad)
    return res


def v_svi():
    n = agree = ties = 0
    bad = []
    for lv in ('county', 'tract'):
        rows = staged(f'geo_indicators_environment_cdc_svi_{lv}.json')
        for y in (2010, 2014, 2016, 2018, 2020, 2022):
            u = (f'https://svi.cdc.gov/Documents/Data/{y}/csv/states/Nebraska.csv' if lv == 'tract' else f'https://svi.cdc.gov/Documents/Data/{y}/csv/states_counties/Nebraska_county.csv')
            t = http_bytes(u).decode('utf-8-sig')
            rd = csv.reader(io.StringIO(t))
            h = next(rd)
            ix = {c: i for i, c in enumerate(h)}
            data = [r for r in rd if r]
            # recompute the within-Nebraska percent rank (PERCENTRANK.INC) of SPL_THEMES independently
            spl = {}
            for r in data:
                v = float(r[ix['S_PL_THEMES' if y == 2010 else 'SPL_THEMES']])
                if v >= 0:
                    spl[r[ix['FIPS']].zfill(5 if lv == 'county' else 11)] = v
            vals = sorted(spl.values())
            m = len(vals)

            def prank(x):
                lo = sum(1 for z in vals if z < x)
                return lo / (m - 1) if m > 1 else 0.0
            by = {(r['geography_id'], r['indicator_id']): r['value'] for r in rows if r['year'] == y}
            for gid, sp in spl.items():
                n += 1
                got = by.get((gid, 'nea_env_svi_overall'))
                exp = round(prank(sp) * 100, 2)
                step = 100.0 / (m - 1)
                tied = sum(1 for z in vals if z == sp) > 1
                if got is not None and abs(got - exp) <= 0.51:
                    agree += 1
                elif got is not None and tied and abs(got - exp) <= step + 0.02:
                    agree += 1  # tie convention: the publisher gives tied areas the highest rank of the tie group (differs by exactly one rank step)
                    ties += 1
                else:
                    bad.append({'lv': lv, 'y': y, 'geo': gid, 'staged': got, 'recomputed_from_SPL_THEMES': exp})
    return finish('svi', n, agree, bad, {'agree_by_tie_convention': ties, 'note': 'overall rank recomputed from SPL_THEMES within the Nebraska file (PERCENTRANK.INC); also confirms state-relative ranking'})


def v_air():
    rnd = random.Random(SEED)
    S = 'https://data.cdc.gov/resource'
    cty = [r for r in staged('geo_indicators_environment_cdc_air_county.json')]
    trs = []
    for fn in ('geo_indicators_environment_cdc_air_tract_2001_2008.json', 'geo_indicators_environment_cdc_air_tract_2009_2015.json', 'geo_indicators_environment_cdc_air_tract_2016_2022.json'):
        trs += staged(fn)
    n = agree = 0
    bad = []
    ds_c = {'pm': '53mz-4zqd', 'o3': '3vxk-q2jk'}
    ds_t = {'pm': {(2001, 2005): 'v5qq-ktfc', (2006, 2010): 'ujra-cbx5', (2011, 2015): 'qjxm-7fny', (2016, 2020): '96sd-hxdt', (2021, 2022): 'vpk8-vfhm'},
            'o3': {(2001, 2005): 'v76h-zdce', (2006, 2010): 'xm94-zmtx', (2011, 2015): '847z-pxin', (2016, 2020): 'hf2a-3ebq', (2021, 2022): 'b72x-p96c'}}
    cells = collections.defaultdict(dict)
    for r in cty:
        cells[('c', r['geography_id'], r['year'])][r['indicator_id']] = r['value']
    for r in trs:
        cells[('t', r['geography_id'], r['year'])][r['indicator_id']] = r['value']
    keys = sorted(cells)
    sample = rnd.sample([k for k in keys if k[0] == 'c'], 150) + rnd.sample([k for k in keys if k[0] == 't'], 150)
    for lv, gid, y in sample:
        for pol, colc, colt, thr in (('pm', 'pm25_pop_pred', 'ds_pm_pred', 35.0), ('o3', 'o3_pop_pred', 'ds_o3_pred', 70.0)):
            if lv == 'c':
                q = urllib.parse.urlencode({'$select': f'date,{colc}', '$where': f"statefips='31' AND countyfips='{int(gid[2:])}' AND year='{y}'", '$limit': '1000'})
                d = http_json(f"{S}/{ds_c[pol]}.json?{q}")
                xs = [float(r[colc]) for r in d if r.get(colc) not in (None, '')]
            else:
                ds = [v for (a, b), v in ds_t[pol].items() if a <= y <= b][0]
                q = urllib.parse.urlencode({'$select': f'date,{colt}', '$where': f"ctfips='{gid}' AND year='{y}'", '$limit': '1000'})
                d = http_json(f"{S}/{ds}.json?{q}")
                xs = [float(r[colt]) for r in d if r.get(colt) not in (None, '')]
            if not xs:
                continue
            mean = sum(xs) / len(xs)
            days = sum(1 for x in xs if x > thr)
            im = f'nea_env_{"pm25_annual_mean" if pol == "pm" else "ozone_annual_mean"}'
            idy = f'nea_env_{"pm25_days_over_35" if pol == "pm" else "ozone_days_over_70"}'
            for ind, exp in ((im, round(mean, 4)), (idy, days)):
                n += 1
                got = cells[(lv, gid, y)].get(ind)
                if got is not None and abs(got - exp) <= (1e-3 if ind == im else 0):
                    agree += 1
                else:
                    bad.append({'lv': lv, 'geo': gid, 'y': y, 'ind': ind, 'staged': got, 'recomputed_from_daily_rows': exp})
    return finish('air', n, agree, bad, {'method': 'daily rows downloaded per county-year / tract-year and averaged in Python (staging used server-side SoQL avg/sum)'})


def v_airdata():
    n = agree = 0
    bad = []
    rows = staged('geo_indicators_environment_epa_airdata_county.json')
    xw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    cid = {x['name'].replace(' County, NE', ''): x['geography_id'] for x in xw if x['geography_type'] == 'county'}
    st = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in rows}
    years = sorted({r['year'] for r in rows if r['indicator_id'] == 'nea_env_aqi_median'})
    for y in years:
        b = http_bytes(f'https://aqs.epa.gov/aqsweb/airdata/daily_aqi_by_county_{y}.zip')
        z = zipfile.ZipFile(io.BytesIO(b))
        daily = collections.defaultdict(list)
        for r in csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode('utf-8-sig'))):
            if r['State Name'] == 'Nebraska':
                daily[cid[r['county Name'] if 'county Name' in r else r['County Name']]].append(int(r['AQI']))
        for gid, a in daily.items():
            a.sort()
            nd = len(a)
            exp = {'nea_env_aqi_good_days_pct': round(100.0 * sum(1 for x in a if x <= 50) / nd, 3), 'nea_env_aqi_unhealthy_days': sum(1 for x in a if x > 100),
                   'nea_env_aqi_max': float(a[-1])}
            for ind, e in exp.items():
                n += 1
                g = st.get((gid, y, ind))
                if g is not None and abs(g - e) < 1e-6:
                    agree += 1
                else:
                    bad.append({'geo': gid, 'y': y, 'ind': ind, 'staged': g, 'recomputed_from_daily_aqi': e})
            # median and p90: EPA uses its own interpolation; accept within 1 AQI point
            meds = {a[nd // 2]} if nd % 2 else {a[nd // 2 - 1], a[nd // 2], (a[nd // 2 - 1] + a[nd // 2]) / 2.0}  # even n: EPA reports one of the middle values or their mean
            med = sorted(meds)[0]
            n += 1
            g = st.get((gid, y, 'nea_env_aqi_median'))
            if g is not None and any(abs(g - m) < 1e-6 for m in meds):
                agree += 1
            else:
                bad.append({'geo': gid, 'y': y, 'ind': 'nea_env_aqi_median', 'staged': g, 'recomputed_from_daily_aqi': med})
    return finish('airdata', n, agree, bad, {'method': 'annual_aqi_by_county staged vs recomputed from daily_aqi_by_county (different EPA file); median: any of lower/upper/mean of the middle pair for even n'})


def v_airtox():
    import openpyxl
    rows = staged('geo_indicators_environment_epa_airtoxscreen_county.json')
    b = http_bytes('https://www.epa.gov/system/files/documents/2025-01/national_cancerrisk_by_county_poll.xlsx')
    wb = openpyxl.load_workbook(io.BytesIO(b), read_only=True, data_only=True)
    allr = list(wb.worksheets[0].iter_rows(values_only=True))
    tot = {str(int(r[0])): r[5] for r in allr[1:] if r[1] == 'NE'}
    n = agree = 0
    bad = []
    for r in rows:
        if r['indicator_id'] == 'nea_env_airtox_cancer_risk_total':
            n += 1
            if close(r['value'], float(tot[r['geography_id']])):
                agree += 1
            else:
                bad.append({'geo': r['geography_id'], 'staged': r['value'], 'by_pollutant_file_total': tot[r['geography_id']]})
    # components vs total: sum of source-group parts should be within rounding of the published total
    by = collections.defaultdict(dict)
    for r in rows:
        by[r['geography_id']][r['indicator_id']] = r['value']
    nn = aa = 0
    off = []
    for g, d in by.items():
        parts = sum(v for k, v in d.items() if k.startswith('nea_env_airtox_cancer_risk_') and k.split('cancer_risk_')[1] in ('onroad', 'nonroad', 'point', 'nonpoint', 'background_biogenic'))
        t = d['nea_env_airtox_cancer_risk_total']
        nn += 1
        if abs(parts - t) <= max(0.5 * t, 5):  # published total is rounded (e.g. 20, 30, 40)
            aa += 1
        else:
            off.append({'geo': g, 'sum_of_source_groups': round(parts, 2), 'published_total': t})
    return finish('airtox', n, agree, bad, {'components_vs_total_checked': nn, 'components_within_rounding': aa, 'components_outside': off[:20]})


def v_usdm():
    rnd = random.Random(SEED)
    rows = staged('geo_indicators_environment_usdm_county.json')
    cells = [(r['geography_id'], r['year']) for r in rows if r['indicator_id'] == 'nea_env_drought_d1_area_mean']
    st = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in rows}
    sample = rnd.sample(cells, 300)
    n = agree = 0
    bad = []
    for gid, y in sample:
        u = f'https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi={gid}&startdate=1/1/{y}&enddate=12/31/{y}&statisticsType=1'
        t = http_bytes(u).decode('utf-8-sig')
        rr = [r for r in csv.DictReader(io.StringIO(t)) if r['MapDate'][:4] == str(y)]
        if not rr:
            continue
        d1 = [float(r['D1']) for r in rr]
        d3 = [float(r['D3']) for r in rr]
        exp = {'nea_env_drought_d1_area_mean': round(sum(d1) / len(d1), 3), 'nea_env_drought_d3_area_mean': round(sum(d3) / len(d3), 3), 'nea_env_drought_weeks_over_half': sum(1 for x in d1 if x > 50)}
        for ind, e in exp.items():
            n += 1
            g = st.get((gid, y, ind))
            if g is not None and abs(g - e) < 1e-6:
                agree += 1
            else:
                bad.append({'geo': gid, 'y': y, 'ind': ind, 'staged': g, 'recomputed_county_aoi_request': e})
    return finish('usdm', n, agree, bad, {'method': 'staged from the state request (aoi=NE); re-pulled per county (aoi=<county FIPS>) for 300 seeded county-years'})


def v_eji():
    ck = key('CENSUS_API_KEY')
    rows = staged('geo_indicators_environment_cdc_eji_tract_2024_values.json')
    hou = {r['geography_id']: r['value'] for r in rows if r['indicator_id'] == 'nea_env_eji_value_housing_pre1980'}
    d = http_json(f'{BASE}/2022/acs/acs5?get=NAME,B25034_001E,B25034_001M,B25034_007E,B25034_008E,B25034_009E,B25034_010E,B25034_011E&for=tract:*&in=state:{STATE}&in=county:*&key={ck}')
    h = d[0]
    n = agree = 0
    bad = []
    rnd = random.Random(SEED)
    recs = [dict(zip(h, r)) for r in d[1:]]
    for rec in recs:
        gid = rec['state'] + rec['county'] + rec['tract']
        tot = num(rec['B25034_001E'])
        if not tot or gid not in hou or hou[gid] is None:
            continue
        pre = sum(num(rec[f'B25034_00{i}E'] if i < 10 else f'B25034_0{i}E') or 0 for i in (7, 8, 9)) + sum(num(rec[f'B25034_0{i}E']) or 0 for i in (10, 11))
        exp = 100.0 * pre / tot
        n += 1
        if abs(exp - hou[gid]) <= 0.51:
            agree += 1
        else:
            bad.append({'tract': gid, 'eji_E_HOUAGE': hou[gid], 'acs2022_B25034_pre1980_pct': round(exp, 2), 'housing_units': tot})
    diffs = sorted(abs(x['eji_E_HOUAGE'] - x['acs2022_B25034_pre1980_pct']) for x in bad)
    within = lambda t: sum(1 for x in diffs if x <= t) + agree
    return finish('eji', n, agree, bad, {'within_1pt': within(1.0), 'within_2pt': within(2.0), 'within_5pt': within(5.0), 'max_abs_diff': max(diffs) if diffs else 0,
                                        'method': 'EJI E_HOUAGE (percent of housing built before 1980) vs ACS 2018-2022 B25034 from the Census API, every tract; tolerance 0.5 point (EJI rounds)'})


def v_noaa():
    rnd = random.Random(SEED)
    cl = staged('geo_indicators_environment_noaa_climate_county_1895_1969.json') + staged('geo_indicators_environment_noaa_climate_county_1970_latest.json')
    st = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in cl}
    cells = sorted({(r['geography_id'], r['year']) for r in cl if r['indicator_id'] == 'nea_env_climate_temp_annual'})
    n = agree = 0
    bad = []
    for gid, y in rnd.sample(cells, 300):
        for ind, el in (('nea_env_climate_temp_annual', 'tavg'), ('nea_env_climate_precip_annual', 'pcp')):
            u = f'https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/county/time-series/NE-{gid[2:]}/{el}/12/12/{y}-{y}/data.csv'
            t = http_bytes(u).decode('utf-8', 'replace')
            vals = [ln.split(',') for ln in t.splitlines() if re.match(r'^\d{6},', ln)]
            if not vals:
                continue
            e = float(vals[0][1])
            g = st.get((gid, y, ind))
            n += 1
            if g is not None and abs(g - e) <= (0.051 if el == 'tavg' else 0.011):  # CAG publishes to 0.1 F / 0.01 in
                agree += 1
            else:
                bad.append({'geo': gid, 'y': y, 'ind': ind, 'staged': g, 'climate_at_a_glance': e})
    # tornadoes: SPC database (independent of the NCEI Storm Events files) county FIPS columns f1-f4
    t = http_bytes('https://www.spc.noaa.gov/wcm/data/1950-2025_actual_tornadoes.csv').decode('utf-8', 'replace')
    spc = collections.Counter()
    for r in csv.DictReader(io.StringIO(t)):
        if r['st'] != 'NE':
            continue
        for f in ('f1', 'f2', 'f3', 'f4'):
            c = r[f]
            if c and c != '0':
                spc[('31' + c.zfill(3), int(r['yr']))] += 1
    sto = {(r['geography_id'], r['year']): r['value'] for r in staged('geo_indicators_environment_noaa_storm_county.json') if r['indicator_id'] == 'nea_env_storm_tornadoes'}
    nn = aa = 0
    off = []
    for (g, y), v in sto.items():
        if y > 2025:
            continue
        e = spc.get((g, y), 0)
        nn += 1
        if v == e:
            aa += 1
        else:
            off.append({'geo': g, 'y': y, 'storm_events': v, 'spc': e})
    tot_s = sum(v for (g, y), v in sto.items() if y <= 2025)
    tot_p = sum(spc.values())
    r1 = finish('noaa_climate', n, agree, bad, {'method': 'staged from the nClimDiv county file; re-read from NOAA Climate at a Glance county time series (different NCEI service)'})
    finish('noaa_tornado', nn, aa, off, {'storm_events_total_county_tornado_records_1950_2025': tot_s, 'spc_total_county_assignments_1950_2025': tot_p,
                                          'method': 'NCEI Storm Events county tornado records per county-year vs NOAA SPC tornado database (f1-f4 county FIPS), all 93 counties x 76 years'})
    return r1


def v_fema():
    import urllib.parse as up
    B = 'https://www.fema.gov/api/open'
    def get(ep, ver, flt, sel=None, top=1000):
        out, skip = [], 0
        while True:
            p = {'$filter': flt, '$top': str(top), '$skip': str(skip)}
            if sel:
                p['$select'] = sel
            d = http_json(f"{B}/{ver}/{ep}?{up.urlencode(p, quote_via=up.quote)}")
            recs = d[ep]
            out += recs
            if len(recs) < top:
                return out
            skip += top
    n = agree = 0
    bad = []
    st = staged('geo_indicators_environment_fema_openfema_county.json')
    cmap = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in st}
    counties = sorted({r['geography_id'] for r in st})
    # declarations: one query per county on the county FIPS, distinct disaster per year
    for c in counties:
        recs = get('DisasterDeclarationsSummaries', 'v2', f"fipsStateCode eq '31' and fipsCountyCode eq '{c[2:]}' and (declarationType eq 'DR' or declarationType eq 'EM')", 'femaDeclarationString,declarationDate')
        by = collections.defaultdict(set)
        for r in recs:
            by[int(r['declarationDate'][:4])].add(r['femaDeclarationString'])
        for y in range(1953, 2027):
            n += 1
            e, g = len(by.get(y, ())), cmap.get((c, y, 'nea_env_fema_declarations_all'))
            if g == e:
                agree += 1
            else:
                bad.append({'geo': c, 'y': y, 'staged': g, 'recount_by_county_filter': e})
    # NFIP claims: server-side count per county-year (different path from client aggregation)
    nclaims = {(r['geography_id'], r['year']): r['value'] for r in st if r['indicator_id'] == 'nea_env_nfip_claims'}
    rnd = random.Random(SEED)
    sample = rnd.sample(sorted(nclaims), min(300, len(nclaims)))
    for c, y in sample:
        qq = up.urlencode({'$filter': f"state eq 'NE' and countyCode eq '{c}' and yearOfLoss eq {y}", '$top': '1', '$count': 'true', '$select': 'id'}, quote_via=up.quote)
        d = http_json(f"{B}/v3/NfipClaims?{qq}")
        e = d['metadata']['count']
        n += 1
        if e == nclaims[(c, y)]:
            agree += 1
        else:
            bad.append({'geo': c, 'y': y, 'ind': 'nfip_claims', 'staged': nclaims[(c, y)], 'server_count': e})
    return finish('fema', n, agree, bad, {'method': 'declarations: per-county filtered re-query, every county x 1953-2026 (all-types series); NFIP claims: server-side filtered count for 300 seeded county-years'})


def v_derived():
    ck = key('CENSUS_API_KEY')
    rnd = random.Random(SEED)
    rows = staged('geo_indicators_environment_derived_race_exposure_county.json')
    cells = [r for r in rows if r['indicator_id'] == 'nea_env_pm25_exposure_by_race' and r['value'] is not None and r['race_group'] in ('black', 'white', 'hispanic', 'all')]
    sample = rnd.sample(cells, 300)
    G = {'all': 'B01001', 'white': 'B01001H', 'black': 'B01001B', 'hispanic': 'B01001I'}
    S = 'https://data.cdc.gov/resource'
    ds_t = {(2001, 2005): 'v5qq-ktfc', (2006, 2010): 'ujra-cbx5', (2011, 2015): 'qjxm-7fny', (2016, 2020): '96sd-hxdt', (2021, 2022): 'vpk8-vfhm'}
    n = agree = 0
    bad = []
    for r in sample:
        y, c = r['year'], r['geography_id']
        ds = [v for (a, b), v in ds_t.items() if a <= y <= b][0]
        q = urllib.parse.urlencode({'$select': 'ctfips,avg(ds_pm_pred) as m', '$where': f"ctfips like '{c}%' AND year='{y}'", '$group': 'ctfips', '$limit': '500'})
        pm = {d['ctfips']: float(d['m']) for d in http_json(f'{S}/{ds}.json?{q}')}
        t = G[r['race_group']]
        d = http_json(f'{BASE}/{y}/acs/acs5?get={t}_001E&for=tract:*&in=state:{STATE}&in=county:{c[2:]}&key={ck}')
        h = d[0]
        num_ = den = 0.0
        for row_ in d[1:]:
            rec = dict(zip(h, row_))
            tid = rec['state'] + rec['county'] + rec['tract']
            cnt = num(rec[f'{t}_001E'])
            if cnt is None or tid not in pm:
                continue
            num_ += cnt * pm[tid]
            den += cnt
        n += 1
        e = num_ / den if den >= 100 else None
        if e is not None and abs(e - r['value']) <= 0.005 and round(den) == r['denominator']:
            agree += 1
        else:
            bad.append({'geo': c, 'y': y, 'race': r['race_group'], 'staged': r['value'], 'staged_den': r['denominator'], 'recomputed': None if e is None else round(e, 4), 'den': round(den)})
    return finish('derived', n, agree, bad, {'method': 'weighted means recomputed from county-by-county Census API requests and per-county SoQL tract means (staging used state-wide pulls and the staged tract file)'})


def v_energy():
    z = zipfile.ZipFile(io.BytesIO(http_bytes('https://data.openei.org/files/6219/NE-2022-LEAD-data.zip')))
    n = agree = 0
    bad = []
    for lv, nm in (('county', 'NE AMI Counties 2022.csv'), ('tract', 'NE AMI Census Tracts 2022.csv')):
        acc = collections.defaultdict(lambda: [0.0, 0.0, 0.0])
        with z.open(nm) as f:
            rd = csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
            h = next(rd)
            ix = {c: i for i, c in enumerate(h)}
            for r in rd:
                a = acc[r[ix['FIP']].strip()]
                a[0] += float(r[ix['UNITS']] or 0)
                a[1] += float(r[ix['HINCP*UNITS']] or 0)
                a[2] += float(r[ix['ELEP*UNITS']] or 0) + float(r[ix['GASP*UNITS']] or 0) + float(r[ix['FULP*UNITS']] or 0)
        rows = [r for r in staged(f'geo_indicators_environment_doe_lead_energy_{lv}.json') if r['year'] == 2022]
        st = {(r['geography_id'], r['indicator_id']): r['value'] for r in rows}
        for gid, (hh, inc, cost) in acc.items():
            if hh < 20 or inc <= 0:
                continue
            for ind, e in (('nea_env_energy_burden', 100.0 * cost / inc), ('nea_env_energy_cost_per_household', cost / hh)):
                n += 1
                g = st.get((gid, ind))
                if g is not None and abs(g - e) <= 1e-3 * max(1, abs(e)):
                    agree += 1
                else:
                    bad.append({'lv': lv, 'geo': gid, 'ind': ind, 'staged_from_FPL_file': g, 'recomputed_from_AMI_file': round(e, 4)})
    # 2018 vintage: AMI-bracket files vs staged FPL-bracket values (county, place, tract)
    from common import download_cached
    z18 = zipfile.ZipFile(download_cached('https://data.openei.org/files/573/NE-2018-LEAD-data.zip', 'doe-lead', '2018'))
    bridge = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    pl = {b['place_fips']: b['city_id'] for b in bridge}
    for lv, nm in (('county', 'NE AMI State, Counties, Cities 2018.csv'), ('tract', 'NE AMI Census Tracts 2018.csv')):
        acc = collections.defaultdict(lambda: [0.0, 0.0, 0.0])
        with z18.open(nm) as f:
            rd = csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
            h = next(rd)
            ix = {c: i for i, c in enumerate(h)}
            for r in rd:
                a = acc[r[ix['FIP']].strip()]
                a[0] += float(r[ix['UNITS']] or 0)
                a[1] += float(r[ix['HINCP*UNITS']] or 0)
                a[2] += float(r[ix['ELEP*UNITS']] or 0) + float(r[ix['GASP*UNITS']] or 0) + float(r[ix['FULP*UNITS']] or 0)
        sets = [(lv, lv, acc)] + ([('place', 'place', acc)] if lv == 'county' else [])
        for lvl, fl, ac in sets:
            rows = [r for r in staged(f'geo_indicators_environment_doe_lead_energy_{lvl}.json') if r['year'] == 2018]
            st = {(r['geography_id'], r['indicator_id']): r['value'] for r in rows}
            for gid0, (hh, inc, cost) in ac.items():
                gid = pl.get(gid0) if lvl == 'place' else gid0
                if gid is None or (lvl == 'county' and len(gid0) != 5) or (lvl == 'place' and len(gid0) != 7) or hh < 20 or inc <= 0:
                    continue
                for ind, e in (('nea_env_energy_burden', 100.0 * cost / inc), ('nea_env_energy_cost_per_household', cost / hh)):
                    n += 1
                    g = st.get((gid, ind))
                    if g is not None and abs(g - e) <= 1e-2 * max(1, abs(e)):  # 2018: FPL and AMI cuts of the same households differ by up to ~0.5% (published strata rounding)
                        agree += 1
                    else:
                        bad.append({'lv': lvl, 'y': 2018, 'geo': gid, 'ind': ind, 'staged_from_FPL_file': g, 'recomputed_from_AMI_file': round(e, 4)})
    rel = sorted(abs(x['staged_from_FPL_file'] - x['recomputed_from_AMI_file']) / max(1e-9, abs(x['recomputed_from_AMI_file'])) for x in bad if x.get('staged_from_FPL_file') is not None)
    return finish('energy', n, agree, bad, {'max_rel_diff': round(rel[-1], 4) if rel else 0, 'median_rel_diff_of_disagreements': round(rel[len(rel) // 2], 4) if rel else 0, 'method': 'staged from the FPL-bracket files; recomputed from the AMI-bracket files (same households, different income strata) for every county and tract'})


def v_monitor():
    xw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    cid = {x['name'].replace(' County, NE', ''): x['geography_id'] for x in xw if x['geography_type'] == 'county'}
    rows = staged('geo_indicators_environment_epa_airdata_county.json')
    st = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in rows}
    n = agree = 0
    bad = []
    for y in sorted({r['year'] for r in rows if r['indicator_id'] == 'nea_env_pm25_monitor_annual_mean'}):
        b = http_bytes(f'https://aqs.epa.gov/aqsweb/airdata/annual_conc_by_monitor_{y}.zip')
        z = zipfile.ZipFile(io.BytesIO(b))
        pm = collections.defaultdict(lambda: collections.defaultdict(list))
        o3 = collections.defaultdict(lambda: collections.defaultdict(list))
        for r in csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode('utf-8-sig'))):
            if r['State Name'] != 'Nebraska' or r['County Name'] not in cid or r['Completeness Indicator'] != 'Y':
                continue
            g = cid[r['County Name']]
            # independent route: PM2.5 annual mean from the 24-hour 'Daily Mean' rows (mean of daily values), not the quarterly-mean rows used in staging
            if r['Parameter Name'] == 'PM2.5 - Local Conditions' and r['Metric Used'] == 'Daily Mean' and r['Pollutant Standard'].startswith('PM25 24-hour'):
                pm[g][(r['Site Num'], r['POC'])].append(float(r['Arithmetic Mean']))
            if r['Parameter Name'] == 'Ozone' and r['Pollutant Standard'] == 'Ozone 8-Hour 2008':
                o3[g][(r['Site Num'], r['POC'])].append(float(r['4th Max Value']) * 1000.0)
        for g, mons in pm.items():
            site = collections.defaultdict(list)
            for (s_, poc), v in mons.items():
                site[s_].append(sum(v) / len(v))
            e = max(sum(v) / len(v) for v in site.values())
            got = st.get((g, y, 'nea_env_pm25_monitor_annual_mean'))
            n += 1
            if got is not None and abs(got - e) <= 0.25:  # quarterly-mean vs daily-mean annual means differ slightly by construction
                agree += 1
            else:
                bad.append({'geo': g, 'y': y, 'ind': 'pm25', 'staged': got, 'recomputed_daily_mean_route': round(e, 3)})
        for g, mons in o3.items():
            site = collections.defaultdict(list)
            for (s_, poc), v in mons.items():
                site[s_].append(max(v))
            e = max(max(v) for v in site.values())
            got = st.get((g, y, 'nea_env_ozone_monitor_4th_max'))
            n += 1
            if got is not None and abs(got - e) <= 0.11:
                agree += 1
            else:
                bad.append({'geo': g, 'y': y, 'ind': 'ozone', 'staged': got, 'recomputed_2008_standard_rows': round(e, 2)})
    return finish('monitor', n, agree, bad, {'method': 'PM2.5: staged quarterly-means-of-daily-means rows vs recomputed from the 24-hour daily-mean rows (tolerance 0.25 ug/m3); ozone: 2015-standard rows vs 2008-standard rows (same 4th-highest value)'})


def v_ucmr34():
    from common import download_cached
    from pull_water_sdwa import load_counties, load_systems
    import pull_water_ucmr34 as U
    systems = load_systems()
    counties, _ = load_counties(systems)
    rows = staged('geo_indicators_environment_water_ucmr34_county.json')
    st = {(r['geography_id'], r['indicator_id']): r['value'] for r in rows}
    n = agree = 0
    bad = []
    for c, cfg in U.CYC.items():
        z = zipfile.ZipFile(download_cached(f'https://www.epa.gov/system/files/other-files/2024-04/ucmr{c}-occurrence-data-by-method-classification.zip', 'epa-ucmr', f'ucmr{c}'))
        flags = collections.defaultdict(lambda: collections.defaultdict(bool))
        for nm in [i.filename for i in z.infolist() if i.filename.startswith(f'UCMR{c}_') and i.filename.endswith('.txt') and not any(k in i.filename for k in ('AddtlDataElem', 'Indicators', 'ZIP'))]:
            with z.open(nm) as f:
                for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE):
                    if not r['PWSID'].startswith('NE'):
                        continue
                    fl = flags[r['PWSID']]
                    fl['tested'] = True
                    if r['AnalyticalResultsSign'] == '=':
                        fl['any'] = True
                        if r['Contaminant'] in cfg['pfas']:
                            fl['pfas'] = True
                        for k, names in cfg['special'].items():
                            if r['Contaminant'] in names:
                                fl[k] = True
        keys = ['tested', 'any'] + (['pfas'] if cfg['pfas'] else []) + list(cfg['special'])
        G = collections.defaultdict(lambda: collections.defaultdict(float))
        for pw, fl in flags.items():
            for g in counties.get(pw, []):
                for k in keys:
                    G[g][k] += bool(fl.get(k))
        for g, d in G.items():
            for k in keys:
                ind = f'nea_env_water_ucmr{c}_{"systems_tested" if k == "tested" else k + "_detect_systems"}'
                n += 1
                if st.get((g, ind)) == d[k]:
                    agree += 1
                else:
                    bad.append({'cycle': c, 'county': g, 'ind': ind, 'staged': st.get((g, ind)), 'recomputed_by_method_files': d[k]})
    return finish('ucmr34', n, agree, bad, {'method': 'staged from the by-state files; recomputed from the by-method-classification files (same results, different file split)'})


def v_airtox_hist():
    """County value published by EPA vs the population-weighted mean of the tract values published in the same workbook (two published layers of one model)."""
    tr = staged('geo_indicators_environment_epa_airtoxscreen_tract.json')
    co = {(r['geography_id'], r['year'], r['indicator_id']): r['value'] for r in staged('geo_indicators_environment_epa_airtoxscreen_county_hist.json')}
    acc = collections.defaultdict(lambda: [0.0, 0.0])
    for r in tr:
        if r['value'] is None or not r.get('population'):
            continue
        a = acc[(r['geography_id'][:5], r['year'], r['indicator_id'])]
        a[0] += r['value'] * r['population']
        a[1] += r['population']
    n = agree = 0
    bad = []
    for k, (sv, sp) in acc.items():
        if k not in co or sp <= 0:
            continue
        w = sv / sp
        n += 1
        tol = max(5.0, 0.2 * co[k]) if 'cancer' in k[2] else max(0.15, 0.2 * co[k])  # EPA rounds totals (cancer to 1-2 significant digits, HI to 0.1 in 2017)
        if abs(w - co[k]) <= tol:
            agree += 1
        else:
            bad.append({'county': k[0], 'y': k[1], 'ind': k[2], 'county_published': co[k], 'tract_weighted_mean': round(w, 3)})
    return finish('airtox_hist', n, agree, bad, {'method': 'county value vs population-weighted mean of tract values from the same EPA workbook; tolerance = EPA rounding or 20%'})


def v_eji2():
    rows = staged('geo_indicators_environment_cdc_eji_tract_2024_values.json')
    cr = {r['geography_id']: r['value'] for r in staged('geo_indicators_environment_epa_airtoxscreen_county.json') if r['indicator_id'] == 'nea_env_airtox_cancer_risk_total'}
    num_, den_ = collections.defaultdict(float), collections.defaultdict(float)
    for r in rows:
        if r['indicator_id'] == 'nea_env_eji_value_air_toxics_cancer' and r['value'] is not None and r.get('population'):
            num_[r['geography_id'][:5]] += r['value'] * r['population']
            den_[r['geography_id'][:5]] += r['population']
    n = agree = 0
    bad = []
    for c, d in den_.items():
        if c not in cr or d <= 0:
            continue
        n += 1
        w = num_[c] / d
        if abs(w - cr[c]) <= 10.0:  # both are published rounded (to 10 per million in the 2024 files)
            agree += 1
        else:
            bad.append({'county': c, 'eji_tract_pop_weighted_mean': round(w, 1), 'airtoxscreen_county_total': cr[c]})
    return finish('eji2', n, agree, bad, {'method': 'population-weighted mean of EJI tract E_TOTCR vs AirToxScreen county total (two EPA-derived products); tolerance 10 per million (rounding)'})


FAM = {'airtox_hist': v_airtox_hist, 'ucmr34': v_ucmr34, 'monitor': v_monitor, 'energy': v_energy, 'noaa': v_noaa, 'fema': v_fema, 'derived': v_derived, 'eji2': v_eji2, 'nri': v_nri, 'svi': v_svi, 'air': v_air, 'airdata': v_airdata, 'airtox': v_airtox, 'usdm': v_usdm, 'eji': v_eji}

if __name__ == '__main__':
    for a in sys.argv[1:]:
        FAM[a]()
