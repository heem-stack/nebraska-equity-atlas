"""Independent verification of the facility -> tract / county / place assignment (point in polygon, TIGER 2020) against the U.S. Census Bureau
geocoder (geocoding.geo.census.gov, coordinates endpoint, vintage Current). Seeded random sample of facilities (TRI and ECHO/CIMC/CAFO) that were
assigned a tract. Also compares each facility's ZIP with the ZIP ECHO derives from the facility's own coordinates (FacDerivedZip), as a check on ZCTA
assignment (which is ZIP-based, not a boundary test). <= 4 requests per second (common.http_bytes). Report: fix-reports\\topic-environment-facilities-geo-verification.json"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import http_json  # noqa: E402
from epa_echo import roster_ne  # noqa: E402
from epa_geo import Geo  # noqa: E402
from epa_out import STAGE_DIR  # noqa: E402

REPORT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\topic-environment-facilities-geo-verification.json'
URL = 'https://geocoding.geo.census.gov/geocoder/geographies/coordinates?x={x}&y={y}&benchmark=Public_AR_Current&vintage=Current_Current&format=json'


def census(lat, lon):
    d = http_json(URL.format(x=lon, y=lat))
    g = d['result']['geographies']
    pick = lambda k: (g.get(k) or [{}])[0].get('GEOID')  # noqa: E731
    return {'tract': pick('Census Tracts'), 'county': pick('Counties'), 'place': pick('Incorporated Places') or pick('Census Designated Places')}


def main(n=360, seed=20261224):
    geo = Geo()
    tri = json.load(open(os.path.join(STAGE_DIR, 'tri_facilities.json')))['facilities']
    sites = json.load(open(os.path.join(STAGE_DIR, 'sites_facilities.json')))
    pool = [('tri', t, f['lat'], f['lon'], f['tract'], f['county'], f['place_fips']) for t, f in tri.items() if f['tract']]
    pool += [(r['src'], r['id'], r['lat'], r['lon'], r['tract'], r['county'], None) for r in sites if r['tract']]
    rnd = random.Random(seed)
    tri_p = [p for p in pool if p[0] == 'tri']
    oth = [p for p in pool if p[0] != 'tri']
    samp = rnd.sample(tri_p, min(120, len(tri_p))) + rnd.sample(oth, n - 120)
    res = {'tract': [0, 0], 'county': [0, 0], 'place': [0, 0]}
    dis = []
    for src, fid, lat, lon, tract, county, pf in samp:
        c = census(lat, lon)
        a = geo.assign(lat, lon)
        for k, mine in (('tract', a['tract']), ('county', a['county']), ('place', a['place_fips'])):
            theirs = c[k]
            ok = (mine == theirs) or (k == 'place' and mine is None and theirs is None)
            res[k][0] += ok
            res[k][1] += 1
            if not ok:
                dis.append({'src': src, 'id': fid, 'lat': lat, 'lon': lon, 'level': k, 'staged': mine, 'census': theirs})
    # place disagreements: re-ask the Census geocoder with the 2020 vintage (same boundary year as the TIGER 2020 files used)
    for d in dis:
        if d['level'] == 'place':
            try:
                r20 = http_json(URL.replace('Public_AR_Current', 'Public_AR_Census2020').replace('Current_Current', 'Census2020_Census2020').format(x=d['lon'], y=d['lat']))['result']['geographies']
                pk = lambda k: (r20.get(k) or [{}])[0].get('GEOID')  # noqa: E731
                d['census_2020_vintage_place'] = pk('Incorporated Places') or pk('Census Designated Places')
            except Exception as e:  # noqa: BLE001
                d['census_2020_vintage_place'] = 'error ' + type(e).__name__
    rost, _s, _ = roster_ne()
    by = {r['RegistryID']: r for r in rost}
    zz = [0, 0]
    zdis = []
    for r in sites:
        if r['src'] == 'echo' and r['zcta'] and by.get(r['id'], {}).get('FacDerivedZip'):
            zz[1] += 1
            if by[r['id']]['FacDerivedZip'] == r['zip']:
                zz[0] += 1
            elif len(zdis) < 15:
                zdis.append((r['id'], r['zip'], by[r['id']]['FacDerivedZip']))
    rep = {'sampled_points': len(samp), 'agreement': {k: {'agree': v[0], 'n': v[1], 'rate': round(v[0] / v[1], 4)} for k, v in res.items()},
           'disagreements': dis, 'zip_vs_coordinate_derived_zip_echo': {'agree': zz[0], 'n': zz[1], 'rate': round(zz[0] / zz[1], 4), 'examples': zdis}}
    json.dump(rep, open(REPORT, 'w'), indent=1)
    print(json.dumps({k: v for k, v in rep.items() if k != 'disagreements'}, indent=1))
    print(len(dis), dis[:10])


if __name__ == '__main__':
    main()
