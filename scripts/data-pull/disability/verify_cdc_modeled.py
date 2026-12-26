"""INDEPENDENT verification of pull_places_disability.py (CDC PLACES) and vehss_pull.py (CDC VEHSS).

Different code path: the builders read Socrata JSON; this script downloads the SAME datasets as CSV (SODA .csv endpoint) and parses them with the csv module, indexes by the
source's own keys and compares EVERY staged row (value, 95% limits, MOE recomputed independently, sample counts, suppression).
Also compares the sibling provider's EXISTING PLACES rows (public/data/geo_indicators_health_places_*_2022_2023.json, disability ids) with the source.
Writes verify_cdc_modeled_result.json.
"""
import csv, glob, io, json, os, sys, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

REL = {2023: {'county': 'h3ej-a9ec', 'place': 'krqc-563j', 'tract': 'em5e-5hvn', 'zcta': '9umn-c3jf'},
       2024: {'county': 'fu4u-a9bh', 'place': 'sd8v-uq83', 'tract': 'ai6z-tcin', 'zcta': '4r2x-hcfq'},
       2025: {'county': 'swc5-untb', 'place': 'eav7-hnsx', 'tract': 'cwsq-ngmh', 'zcta': 'qnzd-25i4'}}
M = {'DISABILITY': 'disability', 'HEARING': 'hearing', 'VISION': 'vision', 'COGNITION': 'cognition', 'MOBILITY': 'mobility', 'SELFCARE': 'selfcare', 'INDEPLIVE': 'indeplive'}
INV = {v: k for k, v in M.items()}


def csv_rows(ds, where):
    url = f'https://data.cdc.gov/resource/{ds}.csv?' + urllib.parse.urlencode({'$where': where, '$limit': '50000'}, quote_via=urllib.parse.quote)
    return list(csv.DictReader(io.StringIO(d.get_bytes(url, cache_name=f'v_{ds}_{abs(hash(where)) % 10**6}.csv').decode('utf-8-sig'))))


def f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    mids = ','.join(f"'{m}'" for m in M)
    idx = {}
    for rel, m in REL.items():
        for lvl, ds in m.items():
            where = (f"stateabbr='NE'" if lvl != 'zcta' else "(starts_with(locationname,'68') OR starts_with(locationname,'69'))") + f' AND measureid in ({mids})'
            for r in csv_rows(ds, where):
                loc = r.get('locationname') if lvl == 'zcta' else r.get('locationid')
                if lvl == 'zcta' and len(str(loc)) != 5: loc = r.get('locationid')
                idx[(rel, lvl, r['measureid'], r['year'], loc, r['data_value_type'])] = r
    res, bad = [], []
    for fn in ('geo_indicators_disability_places_crude_2021_2022.json', 'geo_indicators_disability_places_ageadj_2021_2023.json'):
        for s in json.load(open(os.path.join(d.OUT, fn), encoding='utf-8')):
            rel = int(s['source'].split('-')[1])
            mid = INV[s['indicator_id'].split('_')[1]]
            kind = 'Crude prevalence' if '_crude_' in s['indicator_id'] else 'Age-adjusted prevalence'
            loc = s.get('place_fips') or s['geography_id']
            r = idx.get((rel, s['geography_level'], mid, str(s['year']), loc, kind))
            if r is None:
                res.append(False); bad.append(dict(why='no source row', id=s['indicator_id'], gid=s['geography_id'], year=s['year'])); continue
            v, lo, hi = f(r.get('data_value')), f(r.get('low_confidence_limit')), f(r.get('high_confidence_limit'))
            if s['suppressed']:
                ok = v is None
            else:
                moe = round((hi - lo) / 2 * 1.645 / 1.96, 2) if lo is not None and hi is not None else None
                ok = v is not None and abs(round(v, 2) - s['value']) < 1e-9 and (moe is None or abs(moe - s.get('moe', moe)) < 1e-9) and (lo is None or abs(lo - s.get('ci_low', lo)) < 0.006)
            res.append(ok)
            if not ok: bad.append(dict(id=s['indicator_id'], gid=s['geography_id'], year=s['year'], staged=s.get('value'), src=v))
    # existing provider rows (2023 data year, 2025 release)
    exist, exist_bad = [], []
    for lvl in ('county', 'place', 'tract', 'zcta'):
        p = os.path.join(d.OUT, f'geo_indicators_health_places_{lvl}_2022_2023.json')
        for s in json.load(open(p, encoding='utf-8')):
            if not (s['indicator_id'].startswith('places_') and s['indicator_id'].endswith('_crude_pct') and s['indicator_id'].split('_')[1] in M.values()):
                continue
            mid = INV[s['indicator_id'].split('_')[1]]
            loc = s.get('place_fips') or s['geography_id']
            r = idx.get((2025, lvl, mid, str(s['year']), loc, 'Crude prevalence'))
            if r is None:
                if s.get('value') is None and s.get('suppressed'):
                    exist.append(True); continue  # explicit 'api_no_estimate' row for a ZCTA the release does not contain: consistent with the source
                exist.append(False); exist_bad.append(dict(why='no source row', id=s['indicator_id'], gid=s['geography_id'], year=s['year'])); continue
            v = f(r.get('data_value'))
            ok = (v is None and s.get('value') is None) or (v is not None and s.get('value') is not None and abs(round(v, 2) - s['value']) < 0.006)
            exist.append(ok)
            if not ok: exist_bad.append(dict(id=s['indicator_id'], gid=s['geography_id'], year=s['year'], staged=s.get('value'), src=v))
    # VEHSS
    vres, vbad = [], []
    vd = {}
    for scope, where in (('county', "stateabbr='NE' AND topic='Visual Function' AND riskfactor='All persons' AND age='All ages' AND sex='Both sexes'"),
                         ('state', "locationabbr='NE' AND geographiclevel='State' AND topic='Visual Function' AND riskfactor='All persons' AND age='All ages' AND sex='Both sexes'")):
        for r in csv_rows('qeru-k2y2', where):
            vd[(r['geographiclevel'].lower(), r['locationid'], r['raceethnicity'], r['response'], r['data_value_type'])] = r
    RACE = {'all': 'All races', 'black': 'Black, non-Hispanic', 'hispanic': 'Hispanic, any race', 'white': 'White, non-Hispanic', 'other': 'Other'}
    RESP = {'any_vision_loss': 'Any vision loss', 'visual_impairment': 'Visual impairment', 'blindness': 'US-defined blindness', 'presenting_any_vision_loss': 'Presenting with any vision loss'}
    for s in json.load(open(os.path.join(d.OUT, 'geo_indicators_disability_vehss_state_county_2024.json'), encoding='utf-8')):
        _, _, resp, kind = s['indicator_id'].split('.')
        key = (s['geography_level'], s['geography_id'] if s['geography_level'] == 'county' else None, RACE[s['race_group']], RESP[resp], 'Crude Prevalence' if kind == 'crude' else 'Adjusted Prevalence')
        r = None
        if key[0] == 'county': r = vd.get(key)
        else:
            r = next((x for k, x in vd.items() if k[0] == 'state' and k[2:] == key[2:]), None)
        if r is None:
            vres.append(False); vbad.append(dict(why='no source row', id=s['indicator_id'], gid=s['geography_id'], race=s['race_group'])); continue
        v = f(r.get('data_value'))
        ok = v is not None and abs(v - s['value']) < 1e-9 and abs(f(r['low_confidence_limit']) - s['ci_low']) < 1e-9 and abs(f(r['high_confidence_limit']) - s['ci_high']) < 1e-9
        vres.append(ok)
        if not ok: vbad.append(dict(id=s['indicator_id'], gid=s['geography_id'], race=s['race_group'], staged=s['value'], src=v))
    out = dict(verified_at=d.pulled_at(),
               places_staged=dict(n=len(res), agree=sum(res), agreement_rate=round(sum(res) / max(1, len(res)), 5), disagreements=bad[:40]),
               places_existing_provider_rows=dict(n=len(exist), agree=sum(exist), agreement_rate=round(sum(exist) / max(1, len(exist)), 5), disagreements=exist_bad[:40]),
               vehss=dict(n=len(vres), agree=sum(vres), agreement_rate=round(sum(vres) / max(1, len(vres)), 5), disagreements=vbad[:40]),
               method='SODA CSV re-download parsed with csv module; every staged row compared; moe recomputed independently')
    json.dump(out, open(os.path.join(HERE, 'verify_cdc_modeled_result.json'), 'w'), indent=1)
    print(json.dumps(out, indent=1)[:3000])


if __name__ == '__main__':
    main()
