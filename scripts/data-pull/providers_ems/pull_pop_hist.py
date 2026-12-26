"""Population history for the back-filled rates and race-exposure shares: ACS 5-year B01003 (state, county) and B01001B-I totals (county), vintages 2010-2024.
Writes SCRATCH/stage/pop_hist.json = {year: {'state': {...}, 'county': {gid: {group: [est, moe]}}}} (key in process only)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from pull_pop import GROUPS


def main():
    ck = c.key('CENSUS_API_KEY'); out = {}
    for y in range(2010, 2025):
        out[y] = {'state': {}, 'county': {}}
        for slug, tab in GROUPS:
            est, moe = f'{tab}_001E', f'{tab}_001M'
            for geo, q in (('state', 'for=state:31'), ('county', 'for=county:*&in=state:31')):
                try:
                    d = c.http_json(f'{c.BASE}/{y}/acs/acs5?get=NAME,{est},{moe}&{q}&key={ck}')
                except c.SourceError as e:
                    print('skip', y, slug, geo, c.redact(e)[:60]); continue
                h = d[0]
                for r in d[1:]:
                    rec = dict(zip(h, r)); gid = c.geo_id(rec, geo)
                    out[y][geo].setdefault(gid, {})[slug] = [c.num(rec[est]), c.num(rec[moe])]
        print(y, len(out[y]['county']), flush=True)
    c.dump_json(os.path.join(c.STAGE, 'pop_hist.json'), out)


if __name__ == '__main__':
    main()
