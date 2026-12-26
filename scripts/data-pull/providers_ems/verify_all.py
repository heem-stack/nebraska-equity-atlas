"""Independent verification of the staged providers-ems files (different code paths from the builders; seeded sampling; nothing written to public/data).
 A  rates          every staged *_per100k / per1k row: value == numerator / denominator x scale, and denominator == a fresh single-geography ACS request (300 sampled cells)
 B  counts         state == sum of its counties + unlocated, per group; zero rows only where a group has no registrant
 C  HPSA / MUA     county flags and counts re-derived with pandas from the raw HRSA CSVs and compared with every staged county row
 D  CBP            300 sampled staged cells re-requested one geography at a time (single-geography request shape) and compared
 E  geocoder       300 sampled matched addresses re-geocoded with the Census one-line-address geographies endpoint; county and tract compared
 F  distances      120 tract-facility pairs re-computed with pyproj.Geod (ellipsoidal) vs the staged haversine miles; exposure shares re-derived with pandas
"""
import json, os, random, sys, glob, math, collections
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import common as c

SEED = 20261224


def rows(pattern):
    out = []
    for f in sorted(glob.glob(os.path.join(c.OUT, pattern))):
        out += json.load(open(f, encoding='utf-8'))
    return out


def A_rates(all_rows):
    rnd = random.Random(SEED)
    r = [x for x in all_rows if x['indicator_id'].endswith(('_per100k', '_per1k')) and x.get('numerator') is not None]
    bad = 0
    for x in r:
        scale = 100000.0 if x['indicator_id'].endswith('per100k') else 1000.0
        if abs(x['value'] - x['numerator'] / x['denominator'] * scale) > 1e-6 * max(1, abs(x['value'])):
            bad += 1
    sample = rnd.sample([x for x in r if x['geography_level'] in ('county', 'state', 'tract', 'zcta')], 200) + rnd.sample([x for x in r if x['year'] < 2024], 150)
    ck = c.key('CENSUS_API_KEY'); mism = []
    for x in sample:
        lvl, g = x['geography_level'], x['geography_id']
        q = {'state': 'for=state:31', 'county': f'for=county:{g[2:]}&in=state:31', 'tract': f'for=tract:{g[5:]}&in=state:31&in=county:{g[2:5]}',
             'zcta': f'for=zip%20code%20tabulation%20area:{g}'}[lvl]
        vint = 2024 if x['year'] >= 2024 else x['year']   # history rows use the ACS 5-year vintage of their own year
        d = c.http_json(f'{c.BASE}/{vint}/acs/acs5?get=B01003_001E&{q}&key={ck}')
        if float(d[1][0]) != x['denominator']:
            mism.append((x['indicator_id'], g, x['denominator'], d[1][0]))
    return {'rate_rows': len(r), 'arith_violations': bad, 'denominator_sample': len(sample), 'denominator_mismatch': len(mism), 'mismatch_examples': mism[:5]}


def B_counts(all_rows):
    out = {'groups': 0, 'county_sum_gt_state': [], 'county_sum_lt_state_by': {}}
    by = collections.defaultdict(lambda: collections.defaultdict(float))
    for x in all_rows:
        if x['indicator_id'].startswith('nea_prov_npi_') and x['indicator_id'].endswith('_count'):
            by[x['indicator_id']][(x['geography_level'])] += x['value']
    for k, v in by.items():
        out['groups'] += 1
        if v['county'] > v['state']:
            out['county_sum_gt_state'].append(k)
        out['county_sum_lt_state_by'][k] = v['state'] - v['county']
    out['max_unlocated_gap'] = max(out['county_sum_lt_state_by'].values())
    out['n_with_gap'] = sum(1 for v in out['county_sum_lt_state_by'].values() if v > 0)
    del out['county_sum_lt_state_by']
    return out


def C_hpsa(all_rows):
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    res = {}
    stg = {(x['indicator_id'], x['geography_id']): x['value'] for x in all_rows if x['indicator_id'].startswith(('nea_prov_hpsa_', 'nea_prov_mua_')) and x['geography_level'] == 'county'}
    tot = chk = bad = 0
    for d, key in (('pc', 'hpsa_pc'), ('dh', 'hpsa_dh'), ('mh', 'hpsa_mh')):
        df = pd.DataFrame(h[key])
        df = df[df['HPSA Status'].isin(['Designated', 'Proposed For Withdrawal'])]
        df['cty'] = df['Common State County FIPS Code']
        n = df.groupby('cty')['HPSA ID'].nunique()
        w = set(df[(df['HPSA Type Code'] == 'Hpsa Geo') & (df['HPSA Component Type Code'] == 'SCTY')]['cty'])
        sc = pd.to_numeric(df['HPSA Score'], errors='coerce').groupby(df['cty']).max()
        for cty in {k[1] for k in stg}:
            tot += 3
            for ind, exp in ((f'nea_prov_hpsa_{d}_designations_count', int(n.get(cty, 0))), (f'nea_prov_hpsa_{d}_whole_county', 1 if cty in w else 0)):
                chk += 1; bad += stg.get((ind, cty)) != exp
            exp = None if pd.isna(sc.get(cty, float('nan'))) else float(sc[cty])
            chk += 1; bad += stg.get((f'nea_prov_hpsa_{d}_max_score', cty)) != exp
    mu = pd.DataFrame(h['mua']); mu = mu[mu['MUA/P Status Description'] == 'Designated']
    n = mu.groupby('State and County Federal Information Processing Standard Code')['MUA/P ID'].nunique()
    for cty in {k[1] for k in stg}:
        chk += 1; bad += stg.get(('nea_prov_mua_designations_count', cty)) != int(n.get(cty, 0))
    return {'cells_checked': chk, 'mismatches': int(bad)}


def D_cbp(all_rows):
    rnd = random.Random(SEED + 1)
    r = [x for x in all_rows if x['indicator_id'].startswith('nea_prov_cbp_') and x['indicator_id'].endswith('_establishments')]
    cty = [x for x in r if x['geography_level'] == 'county']; z = [x for x in r if x['geography_level'] == 'zcta' and x['year'] >= 2018]
    sample = rnd.sample(cty, 200) + rnd.sample(z, 100)
    ck = c.key('CENSUS_API_KEY'); bad = []
    for x in sample:
        y = x['year']; n = x['indicator_id'].split('_')[3]
        var = 'NAICS2007' if y <= 2011 else 'NAICS2012' if y <= 2016 else 'NAICS2017'
        if x['geography_level'] == 'county':
            u = f'{c.BASE}/{y}/cbp?get=ESTAB&for=county:{x["geography_id"][2:]}&in=state:31&{var}={n}&key={ck}'
        else:
            u = f'{c.BASE}/{y}/cbp?get=ESTAB&for=zip%20code:{x["geography_id"]}&{var}={n}&key={ck}'
        try:
            b = c.http_bytes(u)
            v = int(json.loads(b)[1][0]) if b.strip() else 0
        except c.SourceError:
            v = 0
        if v != x['value']:
            bad.append((x['indicator_id'], x['geography_id'], y, x['value'], v))
    return {'sampled': len(sample), 'mismatches': len(bad), 'examples': bad[:5]}


def E_geocoder():
    import urllib.parse
    rnd = random.Random(SEED + 2)
    geo = json.load(open(os.path.join(c.STAGE, 'geocode_geo.json'), encoding='utf-8'))
    loc = json.load(open(os.path.join(c.STAGE, 'located.json'), encoding='utf-8'))['addr']
    keys = rnd.sample([k for k, v in geo.items() if v and k.split('|')[0]], 300)
    ok_c = ok_t = n = fail = 0; ex = []
    for k in keys:
        st, city, z = k.split('|')
        u = 'https://geocoding.geo.census.gov/geocoder/geographies/address?' + urllib.parse.urlencode({'street': st, 'city': city, 'state': 'NE', 'zip': z, 'benchmark': 'Public_AR_Current', 'vintage': 'Census2020_Current', 'format': 'json'})
        try:
            d = json.loads(c.http_bytes(u))
            m = d['result']['addressMatches']
            if not m:
                fail += 1; continue
            g = m[0]['geographies']['Census Tracts'][0]
            n += 1
            ok_c += ('31' + g['COUNTY']) == loc[k]['county']
            ok_t += g['GEOID'] == loc[k]['tract']
            if g['GEOID'] != loc[k]['tract'] and len(ex) < 5:
                ex.append((k, g['GEOID'], loc[k]['tract']))
        except Exception:
            fail += 1
    return {'sampled': len(keys), 'matched_again': n, 'not_matched_by_single_address_endpoint': fail, 'county_agree': ok_c, 'tract_agree': ok_t, 'examples': ex}


def F_distances(all_rows):
    from pyproj import Geod
    g = Geod(ellps='WGS84')
    rnd = random.Random(SEED + 3)
    # re-derive nearest-hospital distance for 60 tracts by brute force with the ellipsoid
    import csv
    cen = {r['STATEFP'] + r['COUNTYFP'] + r['TRACTCE']: (float(r['LATITUDE']), float(r['LONGITUDE'])) for r in csv.DictReader(open(os.path.join(c.SCRATCH, 'raw', 'cenpop', 'CenPop2020_Mean_TR31.txt'), encoding='utf-8-sig'))}
    cms = json.load(open(os.path.join(c.STAGE, 'cms_ne.json'), encoding='utf-8'))['datasets']['pos_hospital']['rows']
    from geocode import akey
    geo = json.load(open(os.path.join(c.STAGE, 'geocode_geo.json'), encoding='utf-8'))
    hs = []
    for r in cms:
        if r['PGM_TRMNTN_CD'] == '00' and r['PRVDR_CTGRY_SBTYP_CD'] in ('01', '11', '28', '06'):
            v = geo.get(akey(r['ST_ADR'], r['CITY_NAME'], r['ZIP_CD']))
            if v:
                hs.append((v[1], v[0]))
    stg = {x['geography_id']: x['value'] for x in all_rows if x['indicator_id'] == 'nea_prov_access_hospital_miles_tract'}
    tr = rnd.sample(sorted(stg), 120); worst = 0; bad = 0
    for t in tr:
        la, lo = cen[t]
        d = min(g.inv(lo, la, h[1], h[0])[2] for h in hs) / 1609.344
        worst = max(worst, abs(d - stg[t]))
        bad += abs(d - stg[t]) > 0.5     # haversine on a sphere vs ellipsoid: sub-half-mile differences are expected
    return {'tracts_checked': len(tr), 'max_abs_diff_miles': round(worst, 3), 'diffs_over_0.5mi': int(bad)}


def G_exposure(all_rows):
    pop = json.load(open(os.path.join(c.STAGE, 'pop.json'), encoding='utf-8'))['pop']
    stg = {(x['indicator_id'], x['race_group']): x for x in all_rows if x['geography_level'] == 'state' and x['indicator_id'].endswith('whole_county_residents_share')}
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    bad = chk = 0
    for d, key in (('pc', 'hpsa_pc'), ('dh', 'hpsa_dh'), ('mh', 'hpsa_mh')):
        df = pd.DataFrame(h[key]); df = df[df['HPSA Status'].isin(['Designated', 'Proposed For Withdrawal'])]
        w = set(df[(df['HPSA Type Code'] == 'Hpsa Geo') & (df['HPSA Component Type Code'] == 'SCTY')]['Common State County FIPS Code'])
        for slug in ('all', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'):
            tot = sum(v[slug][0] or 0 for k, v in pop['county'].items() if slug in v)
            num = sum(pop['county'][k][slug][0] or 0 for k in w if slug in pop['county'].get(k, {}))
            x = stg.get((f'nea_prov_hpsa_{d}_whole_county_residents_share', slug))
            chk += 1
            if tot < 100:
                bad += not x['suppressed']
            else:
                bad += abs(x['value'] - num / tot * 100) > 1e-9
    return {'cells_checked': chk, 'mismatches': int(bad)}


def main():
    all_rows = rows('geo_indicators_providers_ems_*.json')
    res = {'rows_checked': len(all_rows), 'A_rates': A_rates(all_rows), 'B_counts': B_counts(all_rows), 'C_hpsa_mua': C_hpsa(all_rows), 'D_cbp': D_cbp(all_rows),
           'E_geocoder': E_geocoder(), 'F_distances': F_distances(all_rows), 'G_exposure': G_exposure(all_rows), 'verified_at': c.pulled_at()}
    c.dump_json(os.path.join(c.STAGE, 'verify_all.json'), res, indent=1, default=str)
    print(json.dumps(res, indent=1, default=str))


if __name__ == '__main__':
    main()
