"""Assign a coordinate or an address to the site's Nebraska geographies.
 county, tract : authoritative values returned by the Census geocoder for the matched address (2020 vintage); for points without a
                 geocoder answer (HRSA, SAMHSA coordinates) point-in-polygon on the Census cartographic boundary files (2023, 500k).
 place         : point-in-polygon, cb_2023_31_place_500k (generalised boundary; an address within ~100 m of a place line can fall on the wrong side).
 zcta          : the ZIP code itself when it is one of the site's ZCTAs (a ZIP is not a ZCTA, but for delivery ZIPs they carry the same 5 digits),
                 else point-in-polygon on cb_2020_us_zcta520_500k.
Site ids: county '31XXX', tract 11 digits, zcta 5 digits, place 'City:<Name>' (geo_place_bridge.json, by 7-digit place FIPS)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
import geopandas as gpd
from shapely.geometry import Point

TIGER = os.path.join(c.SCRATCH, 'raw', 'tiger')
_cache = {}


def _layers():
    if 'L' in _cache:
        return _cache['L']
    rd = lambda n: gpd.read_file('zip://' + os.path.join(TIGER, n)).to_crs(4326)
    county = rd('cb_2023_us_county_500k.zip'); county = county[county.STATEFP == '31'][['GEOID', 'geometry']]
    tract = rd('cb_2023_31_tract_500k.zip')[['GEOID', 'geometry']]
    place = rd('cb_2023_31_place_500k.zip')[['GEOID', 'geometry']]
    z = gpd.read_file('zip://' + os.path.join(TIGER, 'cb_2020_us_zcta520_500k.zip'), bbox=(-104.2, 39.9, -95.2, 43.1)).to_crs(4326)[['GEOID20', 'geometry']].rename(columns={'GEOID20': 'GEOID'})
    _cache['L'] = {'county': county, 'tract': tract, 'place': place, 'zcta': z}
    return _cache['L']


def site_ids():
    if 'S' in _cache:
        return _cache['S']
    cw = json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    br = json.load(open(os.path.join(c.OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    _cache['S'] = {
        'zcta': {x['geography_id'] for x in cw if x['geography_type'] == 'zcta'},
        'tract': {x['geography_id'] for x in cw if x['geography_type'] == 'tract'},
        'county': {x['geography_id'] for x in cw if x['geography_type'] == 'county'},
        'place_by_fips': {b['place_fips']: b['city_id'] for b in br},
    }
    return _cache['S']


def points_to_geo(pts):
    """pts: list of (lon, lat) -> list of dict(county, tract, place_fips, zcta_poly) via point-in-polygon (None where outside)."""
    L = _layers()
    g = gpd.GeoDataFrame({'i': range(len(pts))}, geometry=[Point(p) for p in pts], crs=4326)
    out = [dict() for _ in pts]
    for lvl, key in (('county', 'county'), ('tract', 'tract'), ('place', 'place_fips'), ('zcta', 'zcta_poly')):
        j = gpd.sjoin(g, L[lvl], how='left', predicate='within')
        j = j[~j.index.duplicated(keep='first')]
        for i, v in zip(j['i'], j['GEOID']):
            out[int(i)][key] = v if isinstance(v, str) else None
    return out
