"""Geography helpers: row identity (names, ids) in the shapes the existing workforce files use."""
import json, os
import common as C


def zcta_list():
    cw = json.load(open(os.path.join(C.OUT, 'geo_zip_crosswalk.json'), encoding='utf-8-sig'))
    return {z['zip'] for z in cw['zips'] if z['status'] == 'zcta_current'}


def ident(level, raw, bridge, cnames):
    """-> (geography_id, geography_name, extra dict) or None when the unit is not served by the site."""
    if level == 'state':
        return '31', 'Nebraska', {}
    if level == 'county':
        return raw, cnames.get(raw, f'County {raw}'), {}
    if level == 'place':
        b = bridge.get(raw)
        return (b['city_id'], b['name'], {'place_fips': raw}) if b else None
    if level == 'zcta':
        return raw, f'ZCTA5 {raw}', {}
    if level == 'tract':
        return raw, f'Census Tract {raw}', {}
    raise ValueError(level)
