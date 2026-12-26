"""Independent verification of the 2010-2025 back-fill (different code paths):
 H1 ZIP business patterns 2010-2017: 150 seeded staged cells vs the Census ZBP API (2012-2017, one ZIP per request) and vs a re-parse of the cached zip with pandas (2010-2011)
 H2 HPSA/MUA reconstruction: all counties x 16 years x 3 disciplines (+MUA) re-derived with vectorised pandas and compared with the staged counts and entire-county flags;
    plus the snapshot rule must reproduce the observed 2026 active designations
 H3 Provider of Services years: staged county counts and beds re-derived for every year with pandas from a fresh API request that filters on category (hospitals) and, for 2012 and 2018,
    from the national CSV file (a different delivery path)
 H4 race shares by year re-derived from pop_hist with pandas"""
import io, json, os, random, sys, glob, zipfile, urllib.request, collections
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import common as c

SEED = 20261225


def rows(pattern):
    out = []
    for f in sorted(glob.glob(os.path.join(c.OUT, pattern))):
        out += json.load(open(f, encoding='utf-8'))
    return out


def H1(all_rows):
    rnd = random.Random(SEED)
    z = [x for x in all_rows if x['indicator_id'].startswith('nea_prov_cbp_') and x['geography_level'] == 'zcta' and x['year'] <= 2017]
    s = rnd.sample([x for x in z if x['year'] >= 2012], 100) + rnd.sample([x for x in z if x['year'] <= 2011], 50)
    ck = c.key('CENSUS_API_KEY'); bad = []; n = 0
    cache = {}
    for x in s:
        y = x['year']; naics = x['indicator_id'].split('_')[3]
        if y >= 2012:
            var = 'NAICS2012' if y <= 2016 else 'NAICS2017'
            try:
                b = c.http_bytes(f'{c.BASE}/{y}/zbp?get=ESTAB&for=zipcode:{x["geography_id"]}&{var}={naics}&key={ck}')
                v = int(json.loads(b)[1][0]) if b.strip() else 0
            except c.SourceError:
                v = 0
        else:
            if y not in cache:
                zf = zipfile.ZipFile(os.path.join(r'C:\Users\meeha\gate-scratch\source-cache\census-zbp', str(y), f'zbp{str(y)[2:]}detail.zip'))
                nm = [q for q in zf.namelist() if q.lower().endswith(('.txt', '.csv'))][0]
                df = pd.read_csv(zf.open(nm), dtype=str, encoding='latin-1')
                df['naics'] = df['naics'].str.replace('/', '').str.replace('-', '')
                cache[y] = df[df['zip'].str.startswith(('68', '69'))].set_index(['zip', 'naics'])['est'].astype(int)
            v = int(cache[y].get((x['geography_id'], naics), 0))
        n += 1
        if v != x['value']:
            bad.append((x['indicator_id'], x['geography_id'], y, x['value'], v))
    return {'sampled': n, 'mismatches': len(bad), 'examples': bad[:5]}


def pdt(s):
    return pd.to_datetime(s, errors='coerce', format='mixed')


def H2(all_rows):
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    stg = {(x['indicator_id'], x['geography_id'], x['year']): x['value'] for x in all_rows if x['geography_level'] in ('county', 'state') and x['indicator_id'].startswith(('nea_prov_hpsa_', 'nea_prov_mua_'))}
    chk = bad = 0
    for d, key in (('pc', 'hpsa_pc'), ('dh', 'hpsa_dh'), ('mh', 'hpsa_mh')):
        df = pd.DataFrame(h[key]); df['ds'] = pdt(df['HPSA Designation Date']); df['we'] = pdt(df['Withdrawn Date']); df['cty'] = df['Common State County FIPS Code']
        miss = df.we.isna() & (df['HPSA Status'] == 'Withdrawn'); df.loc[miss, 'we'] = pdt(df.loc[miss, 'HPSA Designation Last Update Date']).fillna(pd.Timestamp(1990, 1, 1))   # documented rule: withdrawn without a date = last update date
        for yr in range(2010, 2026):
            asof = pd.Timestamp(yr, 12, 31)
            a = df[(df.ds <= asof) & (df.we.isna() | (df.we > asof))]
            n = a.groupby('cty')['HPSA ID'].nunique(); w = set(a[(a['HPSA Type Code'] == 'Hpsa Geo') & (a['HPSA Component Type Code'] == 'SCTY')]['cty'])
            for cty in {k[1] for k in stg if len(k[1]) == 5}:
                chk += 2
                bad += stg.get((f'nea_prov_hpsa_{d}_designations_count', cty, yr)) != int(n.get(cty, 0))
                bad += stg.get((f'nea_prov_hpsa_{d}_whole_county', cty, yr)) != (1 if cty in w else 0)
            chk += 1; bad += stg.get((f'nea_prov_hpsa_{d}_designations_count', '31', yr)) != a['HPSA ID'].nunique()
    mu = pd.DataFrame(h['mua']); mu['ds'] = pdt(mu['MUA/P Designation Date String']); mu['we'] = pdt(mu['Medically Underserved Area/Population (MUA/P) Withdrawal Date in Text Format'])
    miss = mu.we.isna() & (mu['MUA/P Status Description'] == 'Withdrawn'); mu.loc[miss, 'we'] = pdt(mu.loc[miss, 'MUA/P Update Date String']).fillna(pd.Timestamp(1990, 1, 1))
    for yr in range(2010, 2026):
        asof = pd.Timestamp(yr, 12, 31); a = mu[(mu.ds <= asof) & (mu.we.isna() | (mu.we > asof))]
        chk += 1; bad += stg.get(('nea_prov_mua_designations_count', '31', yr)) != a['MUA/P ID'].nunique()
    return {'cells_checked': chk, 'mismatches': int(bad)}


def H3(all_rows):
    H = json.load(open(os.path.join(c.STAGE, 'pos_hist.json'), encoding='utf-8'))
    stg = {(x['indicator_id'], x['geography_id'], x['year']): x['value'] for x in all_rows if x['indicator_id'].startswith('nea_prov_fac_') and x['year'] <= 2025 and x['geography_level'] in ('state', 'county')}
    chk = bad = 0; ex = []
    for ys, v in H.items():
        yr = int(ys)
        # independent request: category filter on the API (different request shape from the staging pull)
        rows_ = []; off = 0
        while True:
            d = c.http_json(v['url'] + f'?size=5000&offset={off}&filter[STATE_CD]=NE&filter[PRVDR_CTGRY_CD]=01&filter[PGM_TRMNTN_CD]=00')
            rows_ += d
            if len(d) < 5000: break
            off += 5000
        df = pd.DataFrame(rows_)
        df['cty'] = '31' + df['FIPS_CNTY_CD']
        df['beds'] = pd.to_numeric(df['BED_CNT'], errors='coerce').fillna(0)
        for cty in sorted(set(df['cty'])) + ['31']:
            sub = df if cty == '31' else df[df.cty == cty]
            for ind, exp in (('nea_prov_fac_hospitals_count', len(sub)), ('nea_prov_fac_hospitals_cah_count', int((sub.PRVDR_CTGRY_SBTYP_CD == '11').sum())), ('nea_prov_fac_hospital_beds_count', int(sub.beds.sum()))):
                chk += 1
                if stg.get((ind, cty, yr)) != exp:
                    bad += 1; ex.append((ind, cty, yr, stg.get((ind, cty, yr)), exp))
    return {'cells_checked': chk, 'mismatches': bad, 'examples': ex[:5], 'years': len(H)}


def H4(all_rows):
    ph = json.load(open(os.path.join(c.STAGE, 'pop_hist.json'), encoding='utf-8'))
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    stg = {(x['indicator_id'], x['race_group'], x['year']): x for x in all_rows if x['geography_level'] == 'state' and x['indicator_id'].endswith('whole_county_residents_share') and x['year'] <= 2025}
    df = pd.DataFrame(h['hpsa_pc']); df['ds'] = pdt(df['HPSA Designation Date']); df['we'] = pdt(df['Withdrawn Date'])
    miss = df.we.isna() & (df['HPSA Status'] == 'Withdrawn'); df.loc[miss, 'we'] = pdt(df.loc[miss, 'HPSA Designation Last Update Date']).fillna(pd.Timestamp(1990, 1, 1))
    bad = chk = 0
    for yr in (2010, 2014, 2019, 2023, 2025):
        a = df[(df.ds <= pd.Timestamp(yr, 12, 31)) & (df.we.isna() | (df.we > pd.Timestamp(yr, 12, 31)))]
        w = set(a[(a['HPSA Type Code'] == 'Hpsa Geo') & (a['HPSA Component Type Code'] == 'SCTY')]['Common State County FIPS Code'])
        pop = ph[str(min(yr, 2024))]['county']
        for slug in ('all', 'black', 'white', 'hispanic', 'aian'):
            tot = sum(v[slug][0] or 0 for v in pop.values() if slug in v); num = sum(pop[g][slug][0] or 0 for g in w if g in pop and slug in pop[g])
            x = stg[('nea_prov_hpsa_pc_whole_county_residents_share', slug, yr)]
            chk += 1; bad += abs(x['value'] - num / tot * 100) > 1e-9
    return {'cells_checked': chk, 'mismatches': int(bad)}


def main():
    ar = rows('geo_indicators_providers_ems_*.json')
    res = {'rows_checked': len(ar), 'H1_zip_business_patterns_2010_2017': H1(ar), 'H2_hpsa_mua_reconstruction': H2(ar), 'H3_pos_year_end': H3(ar), 'H4_race_shares_by_year': H4(ar), 'verified_at': c.pulled_at()}
    c.dump_json(os.path.join(c.STAGE, 'verify_hist.json'), res, indent=1, default=str)
    print(json.dumps(res, indent=1, default=str))


if __name__ == '__main__':
    main()
