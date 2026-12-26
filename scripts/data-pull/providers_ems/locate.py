"""Build SCRATCH/stage/located.json: for every address key (STREET|CITY|ZIP5) of NPPES / CMS records and for every HRSA / SAMHSA coordinate,
the site geography ids (county, tract, place, zcta) and the method used.
method 'geocoder'  : Census geocoder match (county, tract authoritative; place by polygon; zcta = ZIP5 if a site ZCTA else polygon)
method 'zip_only'  : no geocoder match; zcta = ZIP5 when a site ZCTA; county = county with the largest overlap with that ZCTA polygon, else the county that
                     at least 80% of the geocoded addresses of the same ZIP5 fall in; place = same consensus rule; tract None
method 'none'      : no usable address."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
import geo_assign as ga
import geopandas as gpd


def zip_county_majority():
    L = ga._layers()
    z = L['zcta'].to_crs(5070); k = L['county'].to_crs(5070)
    inter = gpd.overlay(z, k.rename(columns={'GEOID': 'CTY'}), how='intersection')
    inter['a'] = inter.geometry.area
    best = inter.sort_values('a', ascending=False).drop_duplicates('GEOID')
    return dict(zip(best['GEOID'], best['CTY']))


def main():
    S = ga.site_ids()
    geo = json.load(open(os.path.join(c.STAGE, 'geocode_geo.json'), encoding='utf-8'))
    keys = list(geo)
    matched = [k for k in keys if geo[k]]
    polys = ga.points_to_geo([(geo[k][0], geo[k][1]) for k in matched])
    zc = zip_county_majority()
    out = {}
    for k, p in zip(matched, polys):
        lon, lat, mt, cty3, trt6 = geo[k]
        z5 = k.split('|')[2]
        zcta = z5 if z5 in S['zcta'] else (p['zcta_poly'] if p.get('zcta_poly') in S['zcta'] else None)
        county = ('31' + cty3) if cty3 else p.get('county')
        tract = ('31' + cty3 + trt6) if cty3 and trt6 else p.get('tract')
        out[k] = {'lon': lon, 'lat': lat, 'county': county, 'tract': tract if tract in S['tract'] else None,
                  'place_fips': p.get('place_fips'), 'zcta': zcta, 'method': 'geocoder', 'match': mt}
    # empirical ZIP5 fallback: county / place that at least 80% of the geocoded addresses with the same ZIP5 fall in (covers unique-ZIP institutions
    # such as 68198, the University of Nebraska Medical Center, which has no ZCTA polygon)
    import collections
    per_zip = collections.defaultdict(lambda: {'county': collections.Counter(), 'place': collections.Counter()})
    for k, v in out.items():
        z5 = k.split('|')[2]
        if v['county']: per_zip[z5]['county'][v['county']] += 1
        if v['place_fips']: per_zip[z5]['place'][v['place_fips']] += 1
    def consensus(cn):
        tot = sum(cn.values())
        if tot >= 5:
            val, n = cn.most_common(1)[0]
            if n / tot >= 0.8:
                return val
        return None
    for k in keys:
        if geo[k] is None:
            z5 = k.split('|')[2]
            zcta = z5 if z5 in S['zcta'] else None
            cty = zc.get(z5) or consensus(per_zip[z5]['county'])
            plc = consensus(per_zip[z5]['place'])
            out[k] = {'lon': None, 'lat': None, 'county': cty, 'tract': None, 'place_fips': plc, 'zcta': zcta,
                      'method': 'zip_only' if (zcta or cty) else 'none', 'match': None}
    c.dump_json(os.path.join(c.STAGE, 'located.json'), {'zip_county_majority': zc, 'addr': out})
    import collections
    print(collections.Counter(v['method'] for v in out.values()), 'county ok', sum(1 for v in out.values() if v['county']))


if __name__ == '__main__':
    main()
