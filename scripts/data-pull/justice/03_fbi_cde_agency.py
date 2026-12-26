"""FBI CDE - Nebraska agency-level arrests by race, pooled 5-year windows (2016-2020, 2021-2025), aggregated to county.

Why pooled windows: CDE answers ~10 s/call; per-agency x per-year (286 x 10) is ~8 h. Pooling also stabilises small counties.
Agencies: /agency/byStateAbbr/NE (286 ORIs; each carries a county; 3 tiny multi-county city agencies are excluded from county rows
and counted in the manifest). Output (cache): scripts/data-pull/.cache/justice/fbi_agency.json
Run: python 03_fbi_cde_agency.py
"""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

dk = key('DATA_GOV_API_KEY'); ck = key('CENSUS_API_KEY')
B = 'https://api.usa.gov/crime/fbi/cde'
WINDOWS = {'2016-2020': ('01-2016', '12-2020'), '2021-2025': ('01-2021', '12-2025')}
OUTP = CACHE / 'fbi_agency.json'

agencies = [x for v in get(B + '/agency/byStateAbbr/NE', secret_param=('API_KEY', dk), timeout=120).values() for x in v]
rows = get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'},
           secret_param=('key', ck), timeout=60)
norm = lambda s: re.sub(r'[^A-Z]', '', s.upper().replace(' COUNTY, NEBRASKA', '').replace(', NEBRASKA', ''))
name2fips = {norm(r[0].replace(' County, Nebraska', '')): '31' + r[2] for r in rows[1:]}

def work(job):
    ag, wname = job
    f, t = WINDOWS[wname]
    try:
        d = get(B + f"/arrest/agency/{ag['ori']}/all", params={'type': 'totals', 'from': f, 'to': t},
                secret_param=('API_KEY', dk), timeout=120, retries=5, min_gap=0.2)
        return {'ori': ag['ori'], 'window': wname, 'race': d.get('Arrestee Race'), 'sex': d.get('Arrestee Sex')}
    except Exception as e:
        return {'ori': ag['ori'], 'window': wname, 'err': str(e)[:200]}

if __name__ == '__main__':
    jobs = [(a, w) for a in agencies for w in WINDOWS]
    res = []
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for i, r in enumerate(ex.map(work, jobs)):
            res.append(r)
            if i % 25 == 0: print(i, '/', len(jobs), 'errors so far', sum('err' in x for x in res), flush=True)
    meta = {}
    for a in agencies:
        cs = [c.strip() for c in a['counties'].split(',')]
        meta[a['ori']] = {'name': a['agency_name'], 'type': a['agency_type_name'], 'counties': cs,
                          'fips': name2fips.get(norm(cs[0])) if len(cs) == 1 else None,
                          'is_nibrs': a['is_nibrs'], 'nibrs_start_date': a['nibrs_start_date']}
    # Tribal police agencies carry counties ['NOT SPECIFIED'] in CDE, so they were dropped from every county row (Thurston 31173 lost ~98% of its
    # arrests: served 79 vs 3,862 re-pulled; Knox 31107 likewise). They are assigned to the county of the reservation seat and flagged
    # (stat-apidata 2026-12-23, geography_mapping_error_agency_excluded).
    TRIBAL_SEAT = {'Omaha Tribal': '31173', 'Winnebago Tribal': '31173', 'Santee Tribal': '31107'}
    for m in meta.values():
        if m['type'] == 'Tribal' and not m['fips'] and m['name'] in TRIBAL_SEAT:
            m['fips'] = TRIBAL_SEAT[m['name']]; m['fips_source'] = 'tribal_police_assigned_to_reservation_seat_county'
    unmapped = [m for m in meta.values() if len(m['counties']) == 1 and not m['fips']]
    OUTP.write_text(json.dumps({'pulled_at': now_iso(), 'windows': WINDOWS, 'agencies': meta, 'results': res,
                                'unmapped_county_names': sorted({m['counties'][0] for m in unmapped})}), encoding='utf8')
    print('saved; errors:', sum('err' in x for x in res), 'unmapped:', sorted({m['counties'][0] for m in unmapped}))
