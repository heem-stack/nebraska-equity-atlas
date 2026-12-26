"""Population denominators (ACS 5-year, vintage VINTAGE): total and race-iteration totals B01003 / B01001A-I _001, Nebraska,
state/county/place/zcta/tract. Used for per-100,000 supply rates and the race-specific exposure (derived) measures.
Writes SCRATCH/stage/pop.json = {geo_level: {geo_id: {group_slug: [estimate, moe]}}}.  Key read in-process only."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

VINTAGE = 2024
GROUPS = [('all', 'B01003'), ('white', 'B01001H'), ('black', 'B01001B'), ('hispanic', 'B01001I'), ('asian', 'B01001D'),
          ('aian', 'B01001C'), ('nhpi', 'B01001E'), ('multiracial', 'B01001G'), ('other', 'B01001F')]
GEOS = ['state', 'county', 'place', 'zcta', 'tract']


def main():
    out = {g: {} for g in GEOS}
    ck = c.key('CENSUS_API_KEY')
    for geo in GEOS:
        for slug, tab in GROUPS:
            est, moe = f'{tab}_001E', f'{tab}_001M'
            if geo == 'state':
                q = f'for=state:{c.STATE}'
            elif geo == 'county':
                q = f'for=county:*&in=state:{c.STATE}'
            elif geo == 'place':
                q = f'for=place:*&in=state:{c.STATE}'
            elif geo == 'tract':
                q = f'for=tract:*&in=state:{c.STATE}&in=county:*'
            else:
                q = 'for=zip%20code%20tabulation%20area:' + ','.join(c.ne_zctas())
            url = f'{c.BASE}/{VINTAGE}/acs/acs5?get=NAME,{est},{moe}&{q}&key={ck}'
            d = c.http_json(url)
            h = d[0]
            for r in d[1:]:
                rec = dict(zip(h, r))
                gid = c.geo_id(rec, geo)
                if not gid:
                    continue
                out[geo].setdefault(gid, {})[slug] = [c.num(rec[est]), c.num(rec[moe])]
                out[geo][gid].setdefault('_name', rec['NAME'])
        print(geo, len(out[geo]), flush=True)
    os.makedirs(c.STAGE, exist_ok=True)
    c.dump_json(os.path.join(c.STAGE, 'pop.json'), {'vintage': VINTAGE, 'pulled_at': c.pulled_at(), 'pop': out})


if __name__ == '__main__':
    main()
