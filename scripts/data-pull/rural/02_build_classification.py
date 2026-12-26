#!/usr/bin/env python
"""
02_build_classification.py -- builds public/data/geo_rural_classification.json (owned by topic-rural-data; written ONLY by this script).

Every county, place (city/village/CDP), ZCTA and tract the site serves gets the official rural/urban codes from each
federal definition (source, vintage and rule are recorded in `meta.sources` / `meta.definitions`), a small clean flag set,
the site's primary definition, and population-size classes. Cross-checks (RUCC vs OMB, metro vs frontier, tract sums, ...) are
run here and written to `meta.checks`; the script exits non-zero if a hard check fails.

Inputs are the cached public downloads from 00-download-classifications.mjs / 01-download-census-base.mjs /
01b-download-place-county-parts.mjs (cache: C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data). No API keys are used or printed.

  python scripts/data-pull/rural/02_build_classification.py            write the JSON + report
  python scripts/data-pull/rural/02_build_classification.py --check    exit 1 if the file on disk differs from a fresh build
"""
import csv, json, os, re, sys, zipfile, hashlib, io, datetime
import pandas as pd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
CACHE = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data')
RAW = os.path.join(CACHE, 'raw')
OUT = os.path.join(ROOT, 'public', 'data', 'geo_rural_classification.json')
REPORT_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'rural', 'reports')
os.makedirs(REPORT_DIR, exist_ok=True)

def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()

def jload(name):
    with open(os.path.join(RAW, name), encoding='utf-8') as f:
        return json.load(f)

def rows_of(api):  # Census API [[header],[row]...] -> list of dicts
    h = api[0]
    return [dict(zip(h, r)) for r in api[1:]]

def to_int(x):
    try:
        return int(float(x))
    except (TypeError, ValueError):
        return None

def cached_xlsx_csv(xlsx, sheet, header_row, state_col, state_val, out_name):
    out = os.path.join(CACHE, out_name)
    if not os.path.exists(out):
        df = pd.read_excel(os.path.join(RAW, xlsx), sheet_name=sheet, header=header_row, dtype=str)
        df = df[df[state_col] == state_val]
        df.to_csv(out, index=False)
    return pd.read_csv(out, dtype=str, keep_default_na=False)

# ----------------------------------------------------------------------------------------------- crosswalk (what the site serves)
xw = json.load(open(os.path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), encoding='utf-8'))
bridge = json.load(open(os.path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), encoding='utf-8'))
xw_counties = [e for e in xw if e['geography_type'] == 'county']
xw_places = [e for e in xw if e['geography_type'] == 'place']
xw_zctas = [e for e in xw if e['geography_type'] == 'zcta']
xw_tracts = [e for e in xw if e['geography_type'] == 'tract' and not e.get('legacy')]
xw_legacy = [e for e in xw if e['geography_type'] == 'tract' and e.get('legacy')]

# ----------------------------------------------------------------------------------------------- source tables
def read_csv_any(path, **kw):
    for enc in ('utf-8-sig', 'cp1252'):
        try:
            return pd.read_csv(path, dtype=str, keep_default_na=False, encoding=enc, **kw)
        except UnicodeDecodeError:
            continue
    raise

def long_attr(path):
    df = read_csv_any(path)
    key = df.columns[0]
    w = df.pivot(index=key, columns='Attribute', values='Value')
    st = df.drop_duplicates(key).set_index(key)[['State', 'County_Name']]
    return w.join(st)

rucc = long_attr(os.path.join(RAW, 'rucc2023.csv'))
uic = long_attr(os.path.join(RAW, 'uic2024.csv'))
ruca_t = read_csv_any(os.path.join(RAW, 'ruca2020_tract.csv'))
ruca_t = ruca_t[ruca_t['StateFIPS20'] == '31'].set_index('TractFIPS20')
ruca_z = read_csv_any(os.path.join(RAW, 'ruca2020_zip.csv'))
ruca_z = ruca_z[ruca_z['State'] == 'NE'].set_index('ZIPCode')
far_t = cached_xlsx_csv('far2020_tract.xlsx', 'FAR2020 Tract Data', 1, 'StateFIPS20', '31', 'far2020_tract_ne.csv').set_index('TractFIPS20')
far_z = cached_xlsx_csv('far2020_zip.xlsx', 'FAR2020 ZIP Code Data', 1, 'State', 'NE', 'far2020_zip_ne.csv').set_index('ZIPCode')
cbsa = pd.read_excel(os.path.join(RAW, 'cbsa_list1_2023.xlsx'), header=2, dtype=str)
cbsa = cbsa[cbsa['CBSA Code'].notna() & cbsa['FIPS State Code'].notna()].copy()
cbsa['fips'] = cbsa['FIPS State Code'].str.zfill(2) + cbsa['FIPS County Code'].str.zfill(3)

def gaz(zipname, key='GEOID'):
    z = zipfile.ZipFile(os.path.join(RAW, zipname))
    txt = z.read(z.namelist()[0]).decode('utf-8', 'replace')
    df = pd.read_csv(io.StringIO(txt), sep='\t', dtype=str, keep_default_na=False)
    df.columns = [c.strip() for c in df.columns]
    df['ALAND_SQMI'] = df['ALAND_SQMI'].str.strip().astype(float)
    return df.set_index(key)

gaz_c, gaz_p, gaz_t, gaz_z = gaz('gaz2020_counties.zip'), gaz('gaz2020_place.zip'), gaz('gaz2020_tracts.zip'), gaz('gaz2020_zcta.zip')

dhc = {lvl: rows_of(jload(f'dhc2020_p1p2_{lvl}.json')) for lvl in ['state', 'county', 'tract', 'place', 'zcta', 'county_us']}
parts = json.load(open(os.path.join(CACHE, 'dhc2020_place_county_parts.json'), encoding='utf-8'))
hpsa = json.load(open(os.path.join(CACHE, 'hrsa_hpsa_rural_ne.json'), encoding='utf-8'))['per_county']

def hpsa_status(f):
    o = hpsa.get(f)
    if not o: return None
    keys = set(o['rural']) - {''}
    if not keys: return None
    return 'Rural' if keys == {'Rural'} else 'Non-Rural' if keys == {'Non-Rural'} else 'Mixed'

def pops(rows, keyf):
    d = {}
    for r in rows:
        d[keyf(r)] = dict(pop=to_int(r['P1_001N']), urban=to_int(r['P2_002N']), rural=to_int(r['P2_003N']), name=r['NAME'])
    return d

P_state = pops(dhc['state'], lambda r: r['state'])['31']
P_county = pops(dhc['county'], lambda r: r['state'] + r['county'])
P_tract = pops(dhc['tract'], lambda r: r['state'] + r['county'] + r['tract'])
P_place = pops(dhc['place'], lambda r: r['state'] + r['place'])
P_zcta = pops(dhc['zcta'], lambda r: r['zip code tabulation area'])
P_us_county = {r['state'] + r['county']: to_int(r['P1_001N']) for r in dhc['county_us']}

# 2010 base (ACS 5-year vintages 2011-2021 are published on 2010 census tracts)
sf10 = {lvl: rows_of(jload(f'sf1_2010_{lvl}.json')) for lvl in ('state', 'county', 'tract')}
P10_state = {k: to_int(v) for k, v in sf10['state'][0].items() if k.startswith('P0')}
P10_tract = {r['state'] + r['county'] + r['tract']: dict(pop=to_int(r['P001001']), urban=to_int(r['P002002']), rural=to_int(r['P002005'])) for r in sf10['tract']}
P10_county = {r['state'] + r['county']: dict(pop=to_int(r['P001001']), urban=to_int(r['P002002']), rural=to_int(r['P002005'])) for r in sf10['county']}
ruca10 = pd.read_csv(os.path.join(CACHE, 'ruca2010_tract_ne.csv'), dtype=str, keep_default_na=False).set_index('State-County-Tract FIPS Code (lookup by address at http://www.ffiec.gov/Geocode/)')

# ----------------------------------------------------------------------------------------------- helpers
def size_class(p):
    if p is None: return None
    for hi, lab in [(500, 'under_500'), (1000, '500_999'), (2500, '1000_2499'), (5000, '2500_4999'), (10000, '5000_9999'),
                    (25000, '10000_24999'), (50000, '25000_49999'), (100000, '50000_99999'), (250000, '100000_249999')]:
        if p < hi: return lab
    return '250000_plus'

def rural_pct_class(u, r):
    t = (u or 0) + (r or 0)
    if not t: return None
    pr = r / t
    return 'all_urban' if r == 0 else 'all_rural' if u == 0 else 'mostly_rural' if pr >= .5 else 'mostly_urban'

def dens(pop, land):
    return round(pop / land, 3) if pop is not None and land else None

FRONTIER_MAX = 6.0  # persons per square mile (Nebraska/ERS/HRSA frontier definition)

# ----------------------------------------------------------------------------------------------- county layer
cbsa_members = {}
for _, r in cbsa.iterrows():
    cbsa_members.setdefault(r['CBSA Code'], []).append(r['fips'])
cbsa_pop = {c: sum(P_us_county.get(f, 0) for f in fl) for c, fl in cbsa_members.items()}
cbsa_row = {r['fips']: r for _, r in cbsa.iterrows()}

def nchs_scheme(fips):
    """NCHS Urban-Rural Classification Scheme for Counties (2023), derived from OMB 2023 delineations + 2020 Census populations.
    Official file not downloadable automatically (cdc.gov denies automated clients), so this is a rule-based derivation and marked as such."""
    r = cbsa_row.get(fips)
    if r is None: return 6, 'Noncore'
    typ = r['Metropolitan/Micropolitan Statistical Area']
    if typ.startswith('Micro'): return 5, 'Micropolitan'
    p = cbsa_pop[r['CBSA Code']]
    if p >= 1_000_000:
        return None, 'Large metro (central/fringe split needs principal-city data; not present in Nebraska)'
    if p >= 250_000: return 3, 'Medium metro'
    return 4, 'Small metro'

counties = {}
for e in xw_counties:
    f = e['geography_id']
    rr = rucc.loc[f] if f in rucc.index else None
    uu = uic.loc[f] if f in uic.index else None
    land = float(gaz_c.loc[f, 'ALAND_SQMI'])
    pc = P_county[f]
    cb = cbsa_row.get(f)
    nc, ncl = nchs_scheme(f)
    # tract-level FAR roll-up (grid population shares from the ERS tract file): exact sums of the published tract grid populations
    tr = far_t[far_t['CountyFIPS20'] == f]
    gp = sum(float(x) for x in tr['GridPop'] if x not in ('', 'N/A'))
    far_share = {}
    for k in ('FAR1', 'FAR2', 'FAR3', 'FAR4'):
        s = sum(float(x) for x in tr[k + 'Pop'] if x not in ('', 'N/A'))
        far_share[k.lower() + '_pop_share'] = round(s / gp, 4) if gp else None
    rucc_v = int(rr['RUCC_2023']) if rr is not None else None
    counties[f] = dict(
        name=e['name'], pop2020=pc['pop'], land_sqmi=land, density_2020=dens(pc['pop'], land),
        size_class=size_class(pc['pop']),
        rucc2023=rucc_v, rucc2023_desc=(rr['Description'] if rr is not None else None),
        uic2024=int(uu['UIC_2024']) if uu is not None else None, uic2024_desc=(uu['Description'] if uu is not None else None),
        omb2023=('metro' if cb is not None and cb['Metropolitan/Micropolitan Statistical Area'].startswith('Metro') else
                 'micro' if cb is not None else 'noncore'),
        omb_cbsa_code=(cb['CBSA Code'] if cb is not None else None), omb_cbsa_title=(cb['CBSA Title'] if cb is not None else None),
        omb_central_outlying=(cb['Central/Outlying County'] if cb is not None else None),
        omb_cbsa_pop2020=(cbsa_pop[cb['CBSA Code']] if cb is not None else None),
        nchs2023=nc, nchs2023_label=ncl,
        hrsa_hpsa_rural_status=hpsa_status(f), hrsa_hpsa_rows=(sum(hpsa[f]['rural'].values()) if f in hpsa else 0),
        census_urban_pop=pc['urban'], census_rural_pop=pc['rural'],
        census_rural_pct=round(100 * pc['rural'] / pc['pop'], 2) if pc['pop'] else None,
        census_class=rural_pct_class(pc['urban'], pc['rural']),
        far_county_pop_shares=far_share,
    )
    c = counties[f]
    c['flags'] = dict(
        rural_omb_nonmetro=c['omb2023'] != 'metro',
        rural_rucc_4_9=rucc_v is not None and rucc_v >= 4,
        rural_uic_nonmetro=c['uic2024'] is not None and c['uic2024'] not in (1, 4),
        rural_nchs_micro_noncore=nc in (5, 6),
        rural_hrsa_hpsa_county=(hpsa_status(f) == 'Rural') if hpsa_status(f) else None,
        rural_census_majority=(c['census_rural_pct'] or 0) >= 50,
        frontier_ne=(c['density_2020'] is not None and c['density_2020'] <= FRONTIER_MAX),
    )
    c['flags']['rural_primary'] = c['flags']['rural_omb_nonmetro']

# ----------------------------------------------------------------------------------------------- tract layer (2020 tracts)
def forhp_tract(county_f, ruca_primary, land_sqmi, density):
    """HRSA FORHP-style eligibility, DERIVED (official file blocked to automated download): nonmetro county => eligible; metro county
    tract eligible if RUCA 4-10, or RUCA 2-3 with land area >= 400 sq mi and density <= 35 per sq mi."""
    c = counties[county_f]
    if c['omb2023'] != 'metro': return True, 'nonmetro_county'
    if ruca_primary is not None and ruca_primary >= 4 and ruca_primary <= 10: return True, 'metro_county_ruca_4_10'
    if ruca_primary in (2, 3) and land_sqmi is not None and land_sqmi >= 400 and density is not None and density <= 35:
        return True, 'metro_county_large_area_ruca_2_3'
    if c['flags'].get('rural_hrsa_hpsa_county'): return True, 'metro_county_rural_per_hrsa_hpsa_file'
    return False, None

def ruca_group(p):
    if p is None: return None
    return 'metropolitan' if p <= 3 else 'micropolitan' if p <= 6 else 'small_town' if p <= 9 else 'rural' if p == 10 else 'not_coded'

tracts = {}
for e in xw_tracts:
    g = e['geography_id']
    cf = g[:5]
    pt = P_tract.get(g)
    land = float(gaz_t.loc[g, 'ALAND_SQMI']) if g in gaz_t.index else None
    rr = ruca_t.loc[g] if g in ruca_t.index else None
    ff = far_t.loc[g] if g in far_t.index else None
    pr = to_int(rr['PrimaryRUCA']) if rr is not None else None
    sec = rr['SecondaryRUCA'] if rr is not None else None
    d = dens(pt['pop'], land) if pt else None
    fh, fb = forhp_tract(cf, pr, land, d)
    t = dict(
        county=cf, pop2020=pt['pop'] if pt else None, land_sqmi=land, density_2020=d,
        ruca2020_primary=pr, ruca2020_secondary=(sec if sec not in ('', None) else None), ruca2020_group=ruca_group(pr),
        ruca_urban_area=(rr['UrbanAreaName20'] if rr is not None and rr['UrbanAreaName20'] not in ('', 'N/A') else None),
        far2020=({k.lower(): to_int(ff[k]) for k in ('FAR1', 'FAR2', 'FAR3', 'FAR4')} if ff is not None and ff['FAR1'] not in ('', 'N/A') else None),
        census_urban_pop=pt['urban'] if pt else None, census_rural_pop=pt['rural'] if pt else None,
        census_rural_pct=round(100 * pt['rural'] / pt['pop'], 2) if pt and pt['pop'] else None,
        census_class=rural_pct_class(pt['urban'], pt['rural']) if pt else None,
        forhp_rural_derived=fh, forhp_basis_derived=fb,
    )
    cc = counties[cf]
    t['county_rucc2023'] = cc['rucc2023']; t['county_omb2023'] = cc['omb2023']; t['county_nchs2023'] = cc['nchs2023']
    t['flags'] = dict(
        rural_primary=cc['flags']['rural_primary'],
        rural_ruca_4_10=pr is not None and 4 <= pr <= 10,
        rural_ruca_7_10=pr is not None and 7 <= pr <= 10,
        rural_census_majority=(t['census_rural_pct'] or 0) >= 50,
        rural_forhp_derived=fh,
        frontier_far_level4=bool(t['far2020'] and t['far2020']['far4'] == 1),
        frontier_ne_density=(d is not None and d <= FRONTIER_MAX),
    )
    tracts[g] = t

tracts10 = {}
for g, t10 in P10_tract.items():
    cf = g[:5]
    rr = ruca10.loc[g] if g in ruca10.index else None
    pr = to_int(rr['Primary RUCA Code 2010']) if rr is not None else None
    cc = counties.get(cf)
    tracts10[g] = dict(
        county=cf, pop2010=t10['pop'], census_urban_pop_2010=t10['urban'], census_rural_pop_2010=t10['rural'],
        census_rural_pct_2010=round(100 * t10['rural'] / t10['pop'], 2) if t10['pop'] else None,
        census_class_2010=rural_pct_class(t10['urban'], t10['rural']),
        ruca2010_primary=pr, ruca2010_secondary=(to_int(rr['Secondary RUCA Code, 2010 (see errata)']) if rr is not None else None), ruca2010_group=ruca_group(pr),
        county_rucc2023=cc['rucc2023'] if cc else None, county_omb2023=cc['omb2023'] if cc else None,
    )
    tracts10[g]['flags'] = dict(
        rural_primary=bool(cc and cc['flags']['rural_primary']),
        rural_ruca_4_10=pr is not None and 4 <= pr <= 10, rural_ruca_7_10=pr is not None and 7 <= pr <= 10,
        rural_census_majority=(tracts10[g]['census_rural_pct_2010'] or 0) >= 50,
    )

legacy = {}
for e in xw_legacy:
    g = e['geography_id']; cf = g[:5]
    if cf not in counties: continue
    cc = counties[cf]
    legacy[g] = dict(county=cf, boundary_vintage=e.get('boundary_vintage'), county_rucc2023=cc['rucc2023'], county_omb2023=cc['omb2023'],
                     flags=dict(rural_primary=cc['flags']['rural_primary']),
                     note='Pre-2020 tract boundaries: tract-level codes (RUCA 2020, FAR 2020, Census 2020) do not apply; only the parent-county classification is given.')

# ----------------------------------------------------------------------------------------------- place layer
fips_by_cwid = {b['crosswalk_id']: b['place_fips'] for b in bridge}
name_to_fips = {}
for k, v in P_place.items():
    nm = re.sub(r', Nebraska$', '', v['name'])
    name_to_fips[nm.lower()] = k
unmatched_places = []
not_in_2020 = []
parts10 = json.load(open(os.path.join(CACHE, 'sf1_2010_place_county_parts.json'), encoding='utf-8'))
place_parts10 = {}
for r in parts10:
    place_parts10.setdefault('31' + r['place (or part)'], []).append(r)
place_parts = {}
for r in parts:
    place_parts.setdefault('31' + r['place (or part)'], []).append(r)
places = {}
for e in xw_places:
    cid = e['geography_id']
    pf = fips_by_cwid.get(cid)
    how = 'bridge'
    if pf is None:
        nm = re.sub(r', NE$', '', e['name']).strip().lower()
        cands = [nm] + [nm + s for s in (' village', ' city', ' cdp')]
        if nm.endswith(' cdp'): cands.append(nm)
        pf = next((name_to_fips[c] for c in cands if c in name_to_fips), None)
        how = 'name'
    if pf is not None and pf not in P_place:
        not_in_2020.append(dict(id=cid, place_fips=pf, name=e['name']))
        places[cid] = dict(name=e['name'], place_fips=pf, match=how,
                           note='This place code is not a 2020 Census place (merged, dissolved or renamed after 2010): no 2020 population, urban/rural split or county parts; classify by the county named in the crosswalk if present.')
        pc_ = e.get('parent_county')
        p10 = sorted(place_parts10.get(pf, []), key=lambda r: -(to_int(r['P001001']) or 0))
        if not pc_ and p10:
            pc_ = '31' + p10[0]['county']
            places[cid]['counties_2010'] = [dict(fips='31' + r['county'], pop2010=to_int(r['P001001'])) for r in p10]
            places[cid]['primary_county_basis'] = '2010 Census place (or part) by county: this place is not a 2020 Census place'
        cc_ = counties.get(pc_) if pc_ else None
        if cc_:
            places[cid].update(primary_county=pc_, county_rucc2023=cc_['rucc2023'], county_omb2023=cc_['omb2023'], flags=dict(rural_primary=cc_['flags']['rural_primary']))
        continue
    if pf is None:
        unmatched_places.append(cid)
        places[cid] = dict(name=e['name'], place_fips=None, note='no Census 2020 place found for this crosswalk id; no codes assigned')
        continue
    pp = P_place[pf]
    land = float(gaz_p.loc[pf, 'ALAND_SQMI']) if pf in gaz_p.index else None
    pts = place_parts.get(pf, [])
    pts_sorted = sorted(pts, key=lambda r: -(to_int(r['P1_001N']) or 0))
    primary_c = ('31' + pts_sorted[0]['county']) if pts_sorted else None
    cc = counties.get(primary_c)
    pl = dict(
        name=e['name'], place_fips=pf, place_class=e.get('place_class'), match=how,
        pop2020=pp['pop'], land_sqmi=land, density_2020=dens(pp['pop'], land), size_class=size_class(pp['pop']),
        census_urban_pop=pp['urban'], census_rural_pop=pp['rural'],
        census_rural_pct=round(100 * pp['rural'] / pp['pop'], 2) if pp['pop'] else None,
        census_class=rural_pct_class(pp['urban'], pp['rural']),
        primary_county=primary_c,
        counties=[dict(fips='31' + r['county'], pop2020=to_int(r['P1_001N'])) for r in pts_sorted],
    )
    if cc:
        pl.update(county_rucc2023=cc['rucc2023'], county_uic2024=cc['uic2024'], county_omb2023=cc['omb2023'], county_nchs2023=cc['nchs2023'])
        pl['flags'] = dict(
            rural_primary=cc['flags']['rural_primary'],
            rural_census_majority=(pl['census_rural_pct'] or 0) >= 50,
            county_frontier_ne=cc['flags']['frontier_ne'],
            density_le6=(pl['density_2020'] is not None and pl['density_2020'] <= FRONTIER_MAX),
        )
    places[cid] = pl

# ----------------------------------------------------------------------------------------------- ZCTA layer
rel = pd.read_csv(os.path.join(RAW, 'rel2020_zcta_county.txt'), sep='|', dtype=str, keep_default_na=False, encoding='utf-8-sig')
xw_z = {e['geography_id'] for e in xw_zctas}
rel = rel[rel['GEOID_ZCTA5_20'].isin(xw_z)].copy()
rel['part'] = rel['AREALAND_PART'].astype(float)
zcta_counties = {}
for z, g in rel.groupby('GEOID_ZCTA5_20'):
    tot = g['part'].sum()
    zcta_counties[z] = sorted([dict(fips=r['GEOID_COUNTY_20'], land_share=round(r['part'] / tot, 4) if tot else None) for _, r in g.iterrows()],
                              key=lambda d: -(d['land_share'] or 0))
rel10 = pd.read_csv(os.path.join(RAW, 'rel2010_zcta_county.txt'), dtype=str, keep_default_na=False, encoding='utf-8-sig')
rel10 = rel10[rel10['ZCTA5'].isin(xw_z)].copy()
rel10['pp'] = rel10['POPPT'].astype(float)
zcta_counties10 = {}
for z, g in rel10.groupby('ZCTA5'):
    tot = g['pp'].sum()
    zcta_counties10[z] = sorted([dict(fips=r['GEOID'], pop_share=round(r['pp'] / tot, 4) if tot else None) for _, r in g.iterrows()], key=lambda d: -(d['pop_share'] or 0))
zctas = {}
for e in xw_zctas:
    z = e['geography_id']
    pz = P_zcta.get(z)
    land = float(gaz_z.loc[z, 'ALAND_SQMI']) if z in gaz_z.index else None
    rr = ruca_z.loc[z] if z in ruca_z.index else None
    ff = far_z.loc[z] if z in far_z.index else None
    cl = zcta_counties.get(z, [])
    dom = cl[0]['fips'] if cl else None
    cc = counties.get(dom) if dom else None
    d = dens(pz['pop'], land) if pz else None
    zc = dict(
        pop2020=pz['pop'] if pz else None, land_sqmi=land, density_2020=d, size_class=size_class(pz['pop']) if pz else None,
        census_urban_pop=pz['urban'] if pz else None, census_rural_pop=pz['rural'] if pz else None,
        census_rural_pct=round(100 * pz['rural'] / pz['pop'], 2) if pz and pz['pop'] else None,
        census_class=rural_pct_class(pz['urban'], pz['rural']) if pz else None,
        ruca2020_zip_primary=to_int(rr['PrimaryRUCA']) if rr is not None else None,
        ruca2020_zip_secondary=to_int(rr['SecondaryRUCA']) if rr is not None else None,
        ruca2020_zip_type=(rr['ZIPCodeType'] if rr is not None else None),
        far2020_zip=({k.lower(): to_int(ff[k]) for k in ('FAR1', 'FAR2', 'FAR3', 'FAR4')} if ff is not None and ff['FAR1'] not in ('', 'N/A') else None),
        dominant_county=dom, dominant_county_basis='largest land-area overlap (Census 2020 ZCTA-county relationship file)',
        counties=cl,
    )
    if pz is None and z in zcta_counties10 and zcta_counties10[z][0]['fips'] in counties:
        zc['dominant_county'] = zcta_counties10[z][0]['fips']; dom = zc['dominant_county']; cc = counties.get(dom)
        zc['dominant_county_basis'] = 'largest 2010 population overlap (Census 2010 ZCTA-county relationship file): the ZIP code area has no 2020 ZCTA'
        zc['counties'] = [dict(fips=c_['fips'], pop_share_2010=c_['pop_share']) for c_ in zcta_counties10[z]]
    if pz is None:
        zc['note'] = 'This ZIP code has no 2020 Census ZCTA (PO-box / unique-organization ZIP or merged area): no Census population, land area or county; RUCA and FAR ZIP codes are given when published.'
    pr = zc['ruca2020_zip_primary']
    zc['ruca2020_zip_group'] = ruca_group(pr)
    flags = dict(rural_ruca_4_10=pr is not None and 4 <= pr <= 10, rural_ruca_7_10=pr is not None and 7 <= pr <= 10,
                 rural_census_majority=(zc['census_rural_pct'] or 0) >= 50,
                 frontier_far_level4=bool(zc['far2020_zip'] and zc['far2020_zip']['far4'] == 1),
                 density_le6=(d is not None and d <= FRONTIER_MAX))
    if cc:
        zc.update(county_rucc2023=cc['rucc2023'], county_omb2023=cc['omb2023'], county_nchs2023=cc['nchs2023'])
        flags['rural_primary'] = cc['flags']['rural_primary']
        flags['county_frontier_ne'] = cc['flags']['frontier_ne']
    zc['flags'] = flags
    zctas[z] = zc

# ----------------------------------------------------------------------------------------------- pooled areas (defined BEFORE any outcome is read)
def pool(key, label, level, rule, ids, role):
    ids = sorted(ids)
    popsum = sum((counties[i]['pop2020'] if level == 'county' else (tracts[i]['pop2020'] or 0)) for i in ids)
    return dict(label=label, level=level, rule=rule, role=role, n_members=len(ids), pop2020=popsum, members=ids)

C = counties; T = tracts
pools = {
    'nebraska': pool('nebraska', 'Nebraska (all 93 counties)', 'county', 'All Nebraska counties; reference total for the partition checks.', list(C), 'reference'),
    'rural_nonmetro': pool('rural_nonmetro', 'Rural Nebraska (non-metropolitan counties, pooled)', 'county', 'OMB 2023 non-metro counties = USDA RUCC 4-9.', [f for f, c in C.items() if c['flags']['rural_omb_nonmetro']], 'primary'),
    'urban_metro': pool('urban_metro', 'Urban Nebraska (metropolitan counties, pooled)', 'county', 'OMB 2023 metropolitan counties = USDA RUCC 1-3 (Omaha-Council Bluffs, Lincoln, Grand Island, Sioux City areas).', [f for f, c in C.items() if not c['flags']['rural_omb_nonmetro']], 'primary'),
    'frontier': pool('frontier', 'Frontier counties (6 or fewer people per square mile, pooled)', 'county', '2020 Census population / 2020 land area <= 6 persons per sq mi (all are non-metropolitan).', [f for f, c in C.items() if c['flags']['frontier_ne']], 'primary'),
    'nonmetro_nonfrontier': pool('nonmetro_nonfrontier', 'Non-metropolitan, non-frontier counties (pooled)', 'county', 'Non-metropolitan counties with more than 6 persons per sq mi.', [f for f, c in C.items() if c['flags']['rural_omb_nonmetro'] and not c['flags']['frontier_ne']], 'secondary'),
    'micropolitan': pool('micropolitan', 'Micropolitan counties (pooled)', 'county', 'OMB 2023 micropolitan statistical area counties.', [f for f, c in C.items() if c['omb2023'] == 'micro'], 'secondary'),
    'noncore': pool('noncore', 'Noncore counties (pooled)', 'county', 'Counties in no metropolitan or micropolitan statistical area.', [f for f, c in C.items() if c['omb2023'] == 'noncore'], 'secondary'),
    'rucc_2': pool('rucc_2', 'RUCC 2: metro, 250,000 to 1 million (pooled)', 'county', 'USDA RUCC 2023 = 2.', [f for f, c in C.items() if c['rucc2023'] == 2], 'secondary'),
    'rucc_3': pool('rucc_3', 'RUCC 3: metro, under 250,000 (pooled)', 'county', 'USDA RUCC 2023 = 3.', [f for f, c in C.items() if c['rucc2023'] == 3], 'secondary'),
    'rucc_4_5': pool('rucc_4_5', 'RUCC 4-5: non-metro with an urban population of 20,000 or more (pooled)', 'county', 'USDA RUCC 2023 = 4 or 5.', [f for f, c in C.items() if c['rucc2023'] in (4, 5)], 'secondary'),
    'rucc_6_7': pool('rucc_6_7', 'RUCC 6-7: non-metro with an urban population of 5,000 to 19,999 (pooled)', 'county', 'USDA RUCC 2023 = 6 or 7.', [f for f, c in C.items() if c['rucc2023'] in (6, 7)], 'secondary'),
    'rucc_8_9': pool('rucc_8_9', 'RUCC 8-9: non-metro, completely rural or urban population under 5,000 (pooled)', 'county', 'USDA RUCC 2023 = 8 or 9.', [f for f, c in C.items() if c['rucc2023'] in (8, 9)], 'secondary'),
    'tract_ruca_rural': pool('tract_ruca_rural', 'Rural tracts, RUCA 4-10 (pooled, tract-based)', 'tract', 'Primary RUCA 2020 of 4 to 10 (micropolitan, small town, rural); counts rural tracts inside metropolitan counties.', [g for g, t in T.items() if t['flags']['rural_ruca_4_10']], 'secondary'),
    'tract_ruca_urban': pool('tract_ruca_urban', 'Metropolitan tracts, RUCA 1-3 (pooled, tract-based)', 'tract', 'Primary RUCA 2020 of 1 to 3.', [g for g, t in T.items() if t['ruca2020_primary'] is not None and t['ruca2020_primary'] <= 3], 'secondary'),
    'tract_ruca_small_town_rural': pool('tract_ruca_small_town_rural', 'Small-town and isolated rural tracts, RUCA 7-10 (pooled, tract-based)', 'tract', 'Primary RUCA 2020 of 7 to 10.', [g for g, t in T.items() if t['flags']['rural_ruca_7_10']], 'secondary'),
    'tract_census_rural': pool('tract_census_rural', 'Mostly rural tracts, Census 2020 (pooled, tract-based)', 'tract', '50 percent or more of the tract 2020 population is outside Census urban areas.', [g for g, t in T.items() if t['flags']['rural_census_majority']], 'secondary'),
    'tract_census_urban': pool('tract_census_urban', 'Mostly urban tracts, Census 2020 (pooled, tract-based)', 'tract', 'Fewer than 50 percent of the tract 2020 population is outside Census urban areas.', [g for g, t in T.items() if not t['flags']['rural_census_majority']], 'secondary'),
}

pools['tract_ruca_rural']['members_2010'] = sorted(g for g, t in tracts10.items() if t['flags']['rural_ruca_4_10'])
pools['tract_ruca_urban']['members_2010'] = sorted(g for g, t in tracts10.items() if t['ruca2010_primary'] is not None and t['ruca2010_primary'] <= 3)
pools['tract_ruca_small_town_rural']['members_2010'] = sorted(g for g, t in tracts10.items() if t['flags']['rural_ruca_7_10'])
pools['tract_census_rural']['members_2010'] = sorted(g for g, t in tracts10.items() if t['flags']['rural_census_majority'])
pools['tract_census_urban']['members_2010'] = sorted(g for g, t in tracts10.items() if not t['flags']['rural_census_majority'])
for k in ('tract_ruca_rural', 'tract_ruca_urban', 'tract_ruca_small_town_rural', 'tract_census_rural', 'tract_census_urban'):
    pools[k]['n_members_2010'] = len(pools[k]['members_2010'])
    pools[k]['pop2010'] = sum(tracts10[g]['pop2010'] for g in pools[k]['members_2010'])
    pools[k]['rule_2010'] = pools[k]['rule'].replace('RUCA 2020', 'RUCA 2010').replace('2020 population', '2010 population') + ' Applied to 2010 census tracts and 2010 RUCA / 2010 Census urban-rural for ACS 5-year vintages built on 2010 tracts (2011-2021).'

# ZIP-code areas that are neither 2020 nor 2010 ZCTAs (post-office or large-volume ZIPs): county from the post-office name matched to a Census place of the same
# name (APPROXIMATE: the ZIP has no area; flagged on the entry). Needed only to give them the county-based rural_primary flag.
_place_by_name = {}
for _cid, _pl in places.items():
    if _pl.get('primary_county') and _pl.get('match') and not _pl['name'].lower().endswith(' cdp, ne'):
        _place_by_name.setdefault(re.sub(r', NE$', '', _pl['name']).lower(), set()).add(_pl['primary_county'])
for z_, zc_ in zctas.items():
    if zc_['dominant_county'] or z_ not in ruca_z.index: continue
    po = str(ruca_z.loc[z_, 'POName']).strip().lower()
    cset = _place_by_name.get(po)
    if cset and len(cset) == 1:
        c_ = next(iter(cset)); cc_ = counties[c_]
        zc_['dominant_county'] = c_
        zc_['dominant_county_basis'] = 'APPROXIMATE: post-office name "' + ruca_z.loc[z_, 'POName'] + '" matched to the Census place of that name (the ZIP code has no area, no ZCTA)'
        zc_.update(county_rucc2023=cc_['rucc2023'], county_omb2023=cc_['omb2023'], county_nchs2023=cc_['nchs2023'])
        zc_['flags']['rural_primary'] = cc_['flags']['rural_primary']; zc_['flags']['county_frontier_ne'] = cc_['flags']['frontier_ne']
        zc_['county_approximate'] = True

# ----------------------------------------------------------------------------------------------- consistency checks
checks = []
def chk(name, ok, detail='', hard=True):
    checks.append(dict(name=name, pass_=bool(ok), hard=hard, detail=detail))

chk('state_total_2020', P_state['pop'] == 1961504, f"NE 2020 population {P_state['pop']} (published 1,961,504)")
chk('state_urban_rural_sum', P_state['urban'] + P_state['rural'] == P_state['pop'], f"urban {P_state['urban']} + rural {P_state['rural']}")
chk('counties_93', len(counties) == 93, str(len(counties)))
chk('counties_sum_to_state', sum(c['pop2020'] for c in counties.values()) == P_state['pop'])
chk('tracts_sum_to_state', sum(P_tract[g]['pop'] for g in P_tract) == P_state['pop'], f"{len(P_tract)} tracts")
chk('tract_pop_by_county_matches_county', all(sum(P_tract[g]['pop'] for g in P_tract if g[:5] == f) == counties[f]['pop2020'] for f in counties))
chk('urban_rural_sum_every_tract', all(v['urban'] + v['rural'] == v['pop'] for v in P_tract.values()))
chk('urban_rural_sum_every_county', all(c['census_urban_pop'] + c['census_rural_pop'] == c['pop2020'] for c in counties.values()))
chk('site_tracts_all_in_dhc', all(e['geography_id'] in P_tract for e in xw_tracts), f"{sum(e['geography_id'] not in P_tract for e in xw_tracts)} missing")
chk('site_tracts_all_in_ruca', all(g in ruca_t.index for g in tracts), f"{sum(g not in ruca_t.index for g in tracts)} missing")
ruca_pop_mismatch = [g for g in tracts if g in ruca_t.index and to_int(ruca_t.loc[g, 'Population']) != tracts[g]['pop2020']]
chk('ruca_tract_population_equals_census_2020', not ruca_pop_mismatch, f"{len(ruca_pop_mismatch)} tracts differ (RUCA file population vs DHC P1)", hard=False)
chk('site_tracts_all_in_far', all(g in far_t.index for g in tracts), f"{sum(g not in far_t.index for g in tracts)} missing")
# RUCC vs OMB (RUCC 2023 is built on the 2023 OMB delineations: RUCC 1-3 must be exactly the metro counties)
bad = [f for f, c in counties.items() if (c['rucc2023'] <= 3) != (c['omb2023'] == 'metro')]
chk('rucc_1_3_equals_omb_metro', not bad, f"disagree: {bad}")
badu = [f for f, c in counties.items() if (c['uic2024'] in (1, 4)) != (c['omb2023'] == 'metro')]
chk('uic_1_4_equals_omb_metro', not badu, f"disagree: {badu}")
bad = [f for f, c in counties.items() if c['omb2023'] == 'metro' and c['flags']['frontier_ne']]
chk('no_metro_county_is_frontier', not bad, f"{bad}")
bad = [f for f, c in counties.items() if c['rucc2023'] is not None and c['pop2020'] != to_int(rucc.loc[f, 'Population_2020'])]
chk('rucc_file_population_equals_dhc', not bad, f"{bad}")
bad = [f for f, c in counties.items() if c['nchs2023'] in (3, 4) and not (c['rucc2023'] in (2, 3))]
chk('nchs_metro_equals_rucc_2_3', not bad, f"{bad}")
bad = [f for f, c in counties.items() if (c['nchs2023'] == 3) != (c['rucc2023'] == 2) and c['nchs2023'] in (3, 4)]
chk('nchs_medium_equals_rucc_2_small_equals_rucc_3', not bad, f"{bad}")
bad = [f for f, c in counties.items() if (c['nchs2023'] == 5) and not (c['omb2023'] == 'micro')]
chk('nchs_micro_equals_omb_micro', not bad)
# frontier vs RUCC: frontier counties are nonmetro; frontier must be a subset of RUCC 4-9
chk('frontier_subset_of_nonmetro', all(c['flags']['rural_omb_nonmetro'] for c in counties.values() if c['flags']['frontier_ne']))
# the single-county sum identity for places: place parts sum to place pop
bad = [pf for pf, pp in place_parts.items() if pf in P_place and sum(to_int(r['P1_001N']) for r in pp) != P_place[pf]['pop']]
chk('place_county_parts_sum_to_place_pop', not bad, f"{len(bad)} places: {bad[:5]}")
chk('places_matched', not unmatched_places, f"{len(unmatched_places)} crosswalk places without a Census place: {unmatched_places}", hard=False)
chk('zctas_have_dhc', all(z in P_zcta for z in zctas), f"{sum(z not in P_zcta for z in zctas)} missing", hard=False)
chk('zctas_have_ruca_zip', all(zc['ruca2020_zip_primary'] is not None for zc in zctas.values()), f"{sum(zc['ruca2020_zip_primary'] is None for zc in zctas.values())} ZCTAs without a RUCA ZIP row (ZIP code != ZCTA)", hard=False)
chk('zctas_have_county', all(zc['dominant_county'] for zc in zctas.values()), f"{sum(not zc['dominant_county'] for zc in zctas.values())} missing", hard=False)
chk('pools_rural_plus_urban_equals_nebraska', set(pools['rural_nonmetro']['members']) | set(pools['urban_metro']['members']) == set(C) and not (set(pools['rural_nonmetro']['members']) & set(pools['urban_metro']['members'])))
chk('pools_frontier_subset_of_rural', set(pools['frontier']['members']) <= set(pools['rural_nonmetro']['members']))
chk('pools_micro_noncore_partition_rural', set(pools['micropolitan']['members']) | set(pools['noncore']['members']) == set(pools['rural_nonmetro']['members']))
chk('pools_rucc_groups_partition_state', sum(pools[k]['n_members'] for k in ('rucc_2','rucc_3','rucc_4_5','rucc_6_7','rucc_8_9')) == 93)
chk('pools_tract_ruca_partition', pools['tract_ruca_rural']['n_members'] + pools['tract_ruca_urban']['n_members'] == len(T), f"{pools['tract_ruca_rural']['n_members']}+{pools['tract_ruca_urban']['n_members']} of {len(T)} (tracts without a RUCA code fall in neither)", hard=False)
chk('pools_tract_census_partition', pools['tract_census_rural']['n_members'] + pools['tract_census_urban']['n_members'] == len(T))
chk('pools_county_population_sum_nebraska', pools['rural_nonmetro']['pop2020'] + pools['urban_metro']['pop2020'] == P_state['pop'])
bad = [f for f, c in counties.items() if c['omb2023'] != 'metro' and c['hrsa_hpsa_rural_status'] not in (None, 'Rural')]
chk('hrsa_hpsa_never_calls_a_nonmetro_county_non_rural', not bad, f"{bad}")
bad = [f for f, c in counties.items() if c['omb2023'] == 'metro' and c['hrsa_hpsa_rural_status'] == 'Rural']
chk('hrsa_hpsa_rural_metro_counties_listed', True, f"metro counties HRSA marks Rural (outlying-county rule): {bad}")
chk('tracts10_532_sum_to_state_2010', sum(t['pop2010'] for t in tracts10.values()) == P10_state['P001001'] == 1826341, f"{len(tracts10)} tracts, state {P10_state['P001001']}")
chk('tracts10_urban_rural_sum', all(t['census_urban_pop_2010'] + t['census_rural_pop_2010'] == t['pop2010'] for t in tracts10.values()))
bad10 = [g for g in tracts10 if g in ruca10.index and to_int(ruca10.loc[g, 'Tract Population, 2010']) != tracts10[g]['pop2010']]
chk('ruca2010_population_equals_sf1_2010', not bad10, f"{len(bad10)} differ")
chk('tracts10_all_have_ruca2010', all(t['ruca2010_primary'] is not None for t in tracts10.values()), f"{sum(t['ruca2010_primary'] is None for t in tracts10.values())} missing")
chk('tracts10_pools_partition', pools['tract_census_rural']['n_members_2010'] + pools['tract_census_urban']['n_members_2010'] == len(tracts10) and pools['tract_ruca_rural']['n_members_2010'] + pools['tract_ruca_urban']['n_members_2010'] <= len(tracts10))
chk('county_2010_sum', sum(c['pop'] for c in P10_county.values()) == P10_state['P001001'])
chk('forhp_all_nonmetro_county_tracts_eligible', all(t['forhp_rural_derived'] for t in tracts.values() if t['county_omb2023'] != 'metro'))

# ----------------------------------------------------------------------------------------------- summary + meta
def cnt(d, f): return sum(1 for v in d.values() if f(v))
summary = dict(
    counties=len(counties), places=len(places), zctas=len(zctas), tracts=len(tracts), legacy_tracts=len(legacy), tracts_2010=len(tracts10),
    nonmetro_counties=cnt(counties, lambda c: c['flags']['rural_omb_nonmetro']),
    metro_counties=cnt(counties, lambda c: not c['flags']['rural_omb_nonmetro']),
    frontier_counties=cnt(counties, lambda c: c['flags']['frontier_ne']),
    rucc_counts={str(k): cnt(counties, lambda c, k=k: c['rucc2023'] == k) for k in range(1, 10)},
    nchs_counts={str(k): cnt(counties, lambda c, k=k: c['nchs2023'] == k) for k in range(1, 7)},
    ne_urban_pop_2020=P_state['urban'], ne_rural_pop_2020=P_state['rural'],
    nonmetro_pop_2020=sum(c['pop2020'] for c in counties.values() if c['flags']['rural_omb_nonmetro']),
    metro_pop_2020=sum(c['pop2020'] for c in counties.values() if not c['flags']['rural_omb_nonmetro']),
    frontier_pop_2020=sum(c['pop2020'] for c in counties.values() if c['flags']['frontier_ne']),
    ruca_rural_tracts=cnt(tracts, lambda t: t['flags']['rural_ruca_4_10']),
    forhp_rural_tracts_derived=cnt(tracts, lambda t: t['flags']['rural_forhp_derived']),
)

def src(file, url, label, vintage, rule):
    p = os.path.join(RAW, file)
    return dict(label=label, url=url, vintage=vintage, rule=rule, file=file, sha256=sha(p) if os.path.exists(p) else None)

nm_pop = sum(c['pop2020'] for c in counties.values() if c['flags']['rural_omb_nonmetro'])
nm_rural = sum(c['census_rural_pop'] for c in counties.values() if c['flags']['rural_omb_nonmetro'])
nm_urban_pct = 100 * (nm_pop - nm_rural) / nm_pop
metro_rural_pct = 100 * sum(c['census_rural_pop'] for c in counties.values() if not c['flags']['rural_omb_nonmetro']) / P_state['rural']
meta = dict(
    generated_by='scripts/data-pull/rural/02_build_classification.py', schema_version=1,
    generated_at=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    note='Written only by the script above. Pooled-area (rural/urban) series use these flags; they are pooled areas, never local values.',
    primary_definition=dict(
        key='rural_primary', label='Rural = outside a metropolitan area (OMB 2023 non-metro county; equals USDA RUCC 4-9)',
        why=['County is the finest geography at which every race-specific source (ACS race-iteration tables, decennial P-tables, NCHS, FBI, CRDC, QWI) is published, so pools of counties can be built for every measure.',
             'It is the definition used by USDA ERS, the Census Bureau (metro/non-metro), NCHS and, in part, HRSA, so figures can be compared with published rural statistics.',
             'It is additive and reproducible: a pool is a named list of FIPS codes defined before looking at any outcome.'],
        limits=['Metropolitan counties contain rural land (Cass, Saunders, Seward, Washington, Sarpy edges): RUCA tract flags and Census urban/rural flags (flags.rural_ruca_4_10, flags.rural_census_majority) show those; the pooled tract series use them.',
                f"Non-metropolitan counties contain urban population (Scottsbluff, Kearney, Norfolk, Hastings, North Platte, Columbus, Lexington): by the 2020 Census {nm_urban_pct:.1f} percent of non-metropolitan residents live in Census-defined urban areas, and {metro_rural_pct:.1f} percent of Nebraska's Census-rural residents live in metropolitan counties.",
                'Sub-county places, ZCTAs and tracts inherit the parent county (county of largest part) for rural_primary; use the finer flags when the question is about the place itself.']),
    definitions={
        'rural_omb_nonmetro': 'County not in an OMB Metropolitan Statistical Area (micropolitan or no CBSA). OMB 2023 delineations (Bulletin 23-01).',
        'rural_rucc_4_9': 'USDA ERS Rural-Urban Continuum Code 2023 of 4 to 9 (nonmetro).',
        'rural_uic_nonmetro': 'USDA ERS Urban Influence Code 2024 other than 1 (large metro) and 4 (small metro): codes 2, 3, 5, 6, 7, 8, 9 are micropolitan or noncore.',
        'rural_nchs_micro_noncore': 'NCHS 2023 urban-rural scheme code 5 (micropolitan) or 6 (noncore).',
        'rural_census_majority': '50 percent or more of the 2020 Census population lives outside Census-defined urban areas (urban area = at least 5,000 people or 2,000 housing units).',
        'frontier_ne': 'Nebraska/ERS/HRSA frontier county: 6 or fewer persons per square mile = 2020 Census population / 2020 Gazetteer land area (square miles), computed here.',
        'rural_ruca_4_10': 'Primary RUCA code 2020 of 4 to 10 (tract or ZIP).',
        'rural_ruca_7_10': 'Primary RUCA code 2020 of 7 to 10 (small town and isolated rural).',
        'rural_forhp_derived': 'DERIVED approximation of HRSA FORHP rural eligibility (see sources.hrsa_forhp). Not the official HRSA list.',
        'rural_hrsa_hpsa_county': "HRSA's own county Rural Status in its open HPSA designation data: True when every HPSA record of the county says Rural (observed, but only for counties with HPSA records; Sarpy and Seward have none).",
        'frontier_far_level4': 'USDA ERS Frontier and Remote Area code level 4 (the broadest FAR level) majority-population flag, 2020 FAR.',
        'density_le6': 'The geography itself has 6 or fewer persons per square mile (2020 population / 2020 land area).',
        'county_frontier_ne': 'Parent county is a Nebraska frontier county.',
    },
    sources=dict(
        rucc=src('rucc2023.csv', 'https://www.ers.usda.gov/data-products/rural-urban-continuum-codes', 'USDA ERS Rural-Urban Continuum Codes', '2023 (2020 Census population, OMB 2023 delineations)', 'Codes 1-3 metro by metro-area population (>=1M, 250k-1M, <250k); 4-9 nonmetro by urban population (>=20k, 2.5k-19.9k, <2.5k) and adjacency to a metro area.'),
        uic=src('uic2024.csv', 'https://www.ers.usda.gov/data-products/urban-influence-codes', 'USDA ERS Urban Influence Codes', '2024', '9 codes (2024 scheme): 1 large metro, 4 small metro; 2/3 micropolitan/noncore adjacent to a large metro, 5/6 adjacent to a small metro, 7 micropolitan not adjacent, 8 noncore with a town of 5,000+, 9 noncore without.'),
        ruca_tract=src('ruca2020_tract.csv', 'https://www.ers.usda.gov/data-products/rural-urban-commuting-area-codes', 'USDA ERS Rural-Urban Commuting Area codes, census tracts', '2020 (2020 tracts, 2020 Census, ACS 2016-2020 commuting)', 'Primary RUCA 1-10 (1-3 metropolitan, 4-6 micropolitan, 7-9 small town, 10 rural) from urban-area size and commuting flows; secondary RUCA refines.'),
        ruca_zip=src('ruca2020_zip.csv', 'https://www.ers.usda.gov/data-products/rural-urban-commuting-area-codes', 'USDA ERS RUCA codes, ZIP codes', '2020', 'ZIP-code approximation of tract RUCA; ZIP codes are not ZCTAs, matched by 5-digit string.'),
        far_tract=src('far2020_tract.xlsx', 'https://www.ers.usda.gov/data-products/frontier-and-remote-area-codes', 'USDA ERS Frontier and Remote Area codes, census tracts', '2020 (released 2026-03-13)', 'FAR levels 1-4 by travel time to urban areas of 50k+/25-49.9k/10-24.9k/5-9.9k; tract flagged when the majority of grid population qualifies.'),
        far_zip=src('far2020_zip.xlsx', 'https://www.ers.usda.gov/data-products/frontier-and-remote-area-codes', 'USDA ERS FAR codes, ZIP codes', '2020', 'Same, ZIP codes.'),
        census_urban_rural=dict(label='Census Bureau 2020 Decennial DHC table P2 (urban and rural population), exact counts', url='https://api.census.gov/data/2020/dec/dhc', vintage='2020',
                                 rule='Urban = urban area (at least 5,000 people or 2,000 housing units, 87 FR 80114); rural = everything else. Pulled for state, county, tract, place and ZCTA; place-by-county parts via place (or part) geography.'),
        omb_cbsa=src('cbsa_list1_2023.xlsx', 'https://www.census.gov/geographies/reference-files/time-series/demo/metro-micro/delineation-files.html', 'OMB CBSA delineations (List 1)', 'July 2023 (OMB Bulletin 23-01)', 'Metropolitan (core of 50,000+) / micropolitan (10,000-49,999) statistical areas and member counties; central or outlying.'),
        nchs=dict(label='NCHS Urban-Rural Classification Scheme for Counties', vintage='2023', status='DERIVED, not downloaded',
                  rule='Metro by CBSA population (large >=1M central/fringe, medium 250k-999,999, small <250k), micropolitan, noncore; derived from the OMB 2023 list and 2020 Census populations. Cross-checked against RUCC (all 93 counties agree on metro/micro/noncore) and against the open CDC dataset data.cdc.gov kn79-hsxy, which carries NCHS urban_rural_code (2013 scheme) for 82 Nebraska counties: 76 agree with the derived 2023 code and the 6 differences are OMB delineation changes between 2013 and 2023 (Dixon, Hamilton, Colfax, Webster, Clay, Sioux; cross-check run by the Part 2 probe). The official NCHS file could not be fetched (cdc.gov returns Access Denied to automated clients and the file is not on data.cdc.gov); no large metro exists in Nebraska so the central/fringe split is not needed.'),
        hrsa_forhp=dict(label='HRSA FORHP rural eligibility', vintage='derived 2020 RUCA', status='DERIVED, not downloaded',
                        rule='Nonmetro county: all of it; metro-county tracts with RUCA 4-10; RUCA 2-3 tracts of 400+ sq mi and density <=35 per sq mi; plus every tract of a metropolitan county that the HRSA open HPSA data (data.hrsa.gov BCD_HPSA_FCT_DET_PC.csv, field Rural Status) marks Rural (Cass, Howard, Merrick, Saunders, Washington: the HRSA outlying-county rule, observed rather than derived). HRSA publishes the official eligible list only through its Rural Health Grants Eligibility Analyzer (hrsa.gov returns Access Denied to automated clients). HRSA also treats certain outlying metropolitan counties as rural: that part is taken from the HRSA open HPSA file (county Rural Status) instead of being derived, so counties the file does not list (Sarpy, Seward, Dixon) follow the derived rule only; HRSA may use 2010-tract RUCA. Treat as approximate until checked against the Analyzer.'),
        gazetteer=src('gaz2020_counties.zip', 'https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html', '2020 Census Gazetteer (land area, square miles) for counties, places, tracts, ZCTAs', '2020', 'ALAND_SQMI; density = 2020 population / land square miles.'),
        zcta_county=src('rel2020_zcta_county.txt', 'https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html', 'Census 2020 ZCTA to county relationship file', '2020', 'Dominant county = largest land-area overlap.'),
    ),
    size_classes='Census-style bands of 2020 population: under_500, 500_999, 1000_2499, 2500_4999, 5000_9999, 10000_24999, 25000_49999, 50000_99999, 100000_249999, 250000_plus',
    pools_proposal=dict(
        note='Pooled areas for rural-vs-urban series are the `pools` section of this file (named member lists defined from the flags above, before any outcome is read). Pooled series are clearly labelled pooled areas, never local values.'),
    merge_into_crosswalk_proposal=dict(
        owner='stat-datawriter',
        fields_per_entry=['rural_primary (bool)', 'rucc2023 (county; parent county for sub-county rows)', 'omb2023 (metro|micro|noncore)', 'ruca2020 (tract: primary; zcta: ZIP primary)', 'census_class (all_urban|mostly_urban|mostly_rural|all_rural)', 'frontier_ne (county)', 'size_class'],
        how='Read this file by geography_type and geography_id (counties: 5-digit FIPS; places: crosswalk id such as city_omaha; zcta: 5-digit; tract: 11-digit GEOID) and append the fields after place_class, as build-place-class.mjs does; never re-derive codes in the crosswalk builder.'),
    unmatched_places=unmatched_places,
    places_not_in_2020_census=not_in_2020,
    summary=summary,
    checks=[dict(name=c['name'], pass_=c['pass_'], hard=c['hard'], detail=c['detail']) for c in checks],
)
for c in meta['checks']:
    c['pass'] = c.pop('pass_')

out = dict(meta=meta, pools=pools, counties=counties, places=places, zctas=zctas, tracts=tracts, tracts_2010=tracts10, legacy_tracts=legacy)

def stable(o):
    # volatile timestamp excluded when comparing for --check
    o2 = json.loads(json.dumps(o))
    o2['meta'].pop('generated_at', None)
    return json.dumps(o2, sort_keys=True, separators=(',', ':'), ensure_ascii=False)

if '--check' in sys.argv:
    cur = json.load(open(OUT, encoding='utf-8')) if os.path.exists(OUT) else None
    same = cur is not None and stable(cur) == stable(out)
    print('check:', 'same' if same else 'DIFFERENT')
    sys.exit(0 if same else 1)

with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
with open(os.path.join(REPORT_DIR, 'classification-checks.json'), 'w', encoding='utf-8') as f:
    json.dump(dict(summary=summary, checks=meta['checks']), f, indent=1)
print(json.dumps(summary, indent=1))
fails = [c for c in meta['checks'] if not c['pass']]
for c in meta['checks']:
    print(('PASS ' if c['pass'] else ('FAIL ' if c['hard'] else 'WARN ')), c['name'], '-', c['detail'])
sys.exit(1 if any(c['hard'] for c in fails) else 0)
