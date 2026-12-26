"""CDC National Environmental Public Health Tracking Network (EPHT) API fetcher for the drinking-water, private-well,
childhood-lead and radon measures, Nebraska only. No API token (the API says a token raises the rate limit; none is requested).
One request per >= 5 s (common.epht_json), raw responses cached; the throttle shows up as HTTP 200 + JSON code 429 and is retried.

Discovered call forms (verified 2026-12-23, see README water section):
  /geographicTypes/<measure>                         -> which geography levels the measure has
  /stratificationlevel/<measure>/<geoType>/<smooth>  -> stratification levels (the level with no stratificationType = plain)
  /geographicItems/<measure>/<geoType>/<smooth>      -> item list (parent state + child county/tract ids)
  /getCoreHolder/<measure>/<strat>/<geoType>/<items csv>/<years csv>/<smooth>/<stratItems>   (stratItems 0 = none)
Years must be a comma list of numbers ('ALL' is rejected); unknown years are skipped by the server.

Output: <scratch>/water/epht/<measure>_<geoType>.json  (list of tableResult rows for Nebraska + measure information)
Usage: python -I scripts/data-pull/environment/water_epht_fetch.py [measureId ...]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, atomic_write_text, epht_json, ne_tracts  # noqa: E402

B = 'https://ephtracking.cdc.gov/apigateway/api/v1'
OUTD = os.path.join(SCRATCH, 'water', 'epht')
YEARS = ','.join(str(y) for y in range(1990, 2026))
# measure -> short key. Every measure of the Drinking Water, Childhood Lead Poisoning and Radon content areas.
MEASURES = [769, 1047, 1045, 1048, 1046,             # arsenic (CWS)
            776, 1051, 1049, 1052, 1050, 1090, 1085,  # nitrate
            822, 1083, 1081, 1084, 1082,             # uranium
            817, 1079, 1077, 1080, 1078,             # radium
            783, 790, 1059, 1055, 1057, 1053, 1060, 1056, 1058, 1054, 1130, 1086, 1131, 1087,  # disinfection byproducts
            735, 734, 733,                           # PFAS
            892,                                     # perchlorate
            797, 1063, 1061, 1064, 1062, 1088, 1089,  # atrazine
            802, 1067, 1065, 1068, 1066,             # DEHP
            807, 1071, 1069, 1072, 1070,             # PCE
            812, 1075, 1073, 1076, 1074,             # TCE
            873, 129,                                # public water use
            1584, 1585, 1582, 1583, 1579, 1580, 1578, 1581,  # private wells
            1155, 1534, 1156,                        # childhood blood lead
            843, 871, 971, 870, 864, 867, 866, 869, 868, 865,  # radon (labs)
            748, 1132, 747, 742, 744, 743, 746, 745]  # radon (states)
NE_STATE = 31


def ne_items(measure, gtype):
    if gtype == 1:
        return [NE_STATE]
    if gtype == 2:
        return [int(f'31{c:03d}') for c in range(1, 186, 2)]
    if gtype == 7:
        return sorted(int(t) for t in ne_tracts())
    return None


def fetch(measure, gtype, gname):
    out = os.path.join(OUTD, f'{measure}_{gtype}.json')
    if os.path.exists(out):
        return json.load(open(out, encoding='utf-8'))
    sl = epht_json(f'{B}/stratificationlevel/{measure}/{gtype}/0')
    plain = [s for s in sl if isinstance(s, dict) and s.get('geographicTypeId') == gtype and not s.get('stratificationType')]
    if not plain and os.environ.get('EPHT_ALLOW_STRATIFIED') and isinstance(sl, list) and sl:
        plain = [sl[0]]
    if not plain:
        res = {'measure': measure, 'geoType': gtype, 'status': 'no plain stratification level', 'levels': sl}
        atomic_write_text(out, json.dumps(res))
        return res
    strat = plain[0]['id']
    items = ne_items(measure, gtype)
    if items is None:
        res = {'measure': measure, 'geoType': gtype, 'geoName': gname, 'status': 'geo type not staged'}
        atomic_write_text(out, json.dumps(res))
        return res
    rows, info, url, err = [], None, None, None
    chunk = 100 if gtype != 7 else 200
    for i in range(0, len(items), chunk):
        part = ','.join(str(x) for x in items[i:i + chunk])
        g = epht_json(f'{B}/getCoreHolder/{measure}/{strat}/{gtype}/{part}/{YEARS}/0/0')
        if isinstance(g, dict) and g.get('code') == 400:
            err = g.get('message')
            break
        for k, v in g.items():  # the payload sits in tableResult, or cwsTableResult for community-water-system measures, etc.
            if k.endswith('TableResult') or k == 'tableResult':
                rows += [dict(x, _result_key=k) for x in (v or [])]
        info = info or g.get('measureInformationDTO')
        url = url or g.get('fullPublicAPIUrl')
    res = {'measure': measure, 'geoType': gtype, 'geoName': gname, 'strat': strat, 'status': 'error: ' + str(err) if err else ('ok' if rows else 'no Nebraska rows'),
           'n': len(rows), 'rows': rows, 'info': info, 'url': url}
    atomic_write_text(out, json.dumps(res))
    return res


def main():
    os.makedirs(OUTD, exist_ok=True)
    ms = [int(a) for a in sys.argv[1:]] or MEASURES
    for m in ms:
        try:
            gts = epht_json(f'{B}/geographicTypes/{m}')
        except Exception as e:
            print(m, 'geoTypes ERR', str(e)[:100], flush=True)
            continue
        if not isinstance(gts, list):
            print(m, 'geoTypes not a list', str(gts)[:150], flush=True)
            continue
        for g in gts:
            gt, gn = g['geographicTypeId'], g['geographicType']
            if gt not in (1, 2, 7):
                print(m, 'skip geo type', gt, gn, flush=True)
                continue
            try:
                r = fetch(m, gt, gn)
                print(m, gn, r.get('status'), r.get('n'), sorted({x['temporal'] for x in r.get('rows', [])})[:3], flush=True)
            except Exception as e:
                print(m, gn, 'ERR', str(e)[:150], flush=True)


if __name__ == '__main__':
    main()
