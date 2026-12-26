"""NHTSA Fatality Analysis Reporting System (FARS): motor vehicle traffic fatalities in Nebraska, state + 93 counties, 2010-2024.

Source: https://static.nhtsa.gov/nhtsa/downloads/FARS/<year>/National/FARS<year>NationalCSV.zip (public NHTSA annual files; accident.csv, one row per fatal crash, FATALS = deaths within 30 days).
The NHTSA CrashAPI host blocks automated clients (HTTP 403 Access Denied), so only the static public downloads are used; no access control is bypassed.
Counts are by COUNTY OF CRASH, not county of residence (they differ from NCHS/CHR motor-vehicle death rates, which are by residence), all races: race of the deceased is only collected from 2022 and
is 'Unknown' for about a third of Nebraska deaths, so it is not loaded (ledger).  Rate = fatalities / Census PEP July-1 population x 100,000 (denominator carried in the row).
Raw NE rows are cached under scripts/data-pull/.cache/vital_deaths/fars_ne_<year>.json (zip files themselves are not kept).
Writes geo_indicators_health_vital_deaths_fars_state_county_2010_2024.json.
"""
import csv, io, json, os, sys, tempfile, urllib.request, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

FILE = 'geo_indicators_health_vital_deaths_fars_state_county_2010_2024.json'
SRC = 'NHTSA Fatality Analysis Reporting System (FARS), annual national files; population: Census PEP'
YEARS = range(2010, 2025)
PEP = [('https://www2.census.gov/programs-surveys/popest/datasets/2010-2019/counties/totals/co-est2019-alldata.csv', range(2010, 2020)),
       ('https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/counties/totals/co-est2024-alldata.csv', range(2020, 2025))]


def ne_accidents(year):
    cp = os.path.join(v.CACHE, f'fars_ne_{year}.json')
    if os.path.exists(cp):
        return json.load(open(cp, encoding='utf-8'))
    url = f'https://static.nhtsa.gov/nhtsa/downloads/FARS/{year}/National/FARS{year}NationalCSV.zip'
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        zp = os.path.join(td, 'f.zip')
        req = urllib.request.Request(url, headers={'User-Agent': v.USER_AGENT})
        with urllib.request.urlopen(req, timeout=600) as r, open(zp, 'wb') as out:
            while True:
                b = r.read(1 << 20)
                if not b: break
                out.write(b)
        with zipfile.ZipFile(zp) as z:
            name = [n for n in z.namelist() if n.lower().endswith('accident.csv')][0]
            with z.open(name) as f:
                rows = [x for x in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='replace')) if x['STATE'] == '31']
    keep = [{k: x.get(k) for k in ('STATE', 'ST_CASE', 'COUNTY', 'COUNTYNAME', 'YEAR', 'FATALS', 'RUR_URBNAME')} for x in rows]
    os.makedirs(v.CACHE, exist_ok=True)
    json.dump(keep, open(cp, 'w', encoding='utf-8'))
    return keep


def pep_pop():
    import csv as _c
    pop = {}
    for url, yrs in PEP:
        for x in _c.DictReader(io.StringIO(v.http_bytes(url).decode('latin-1'))):
            if x['STNAME'] != 'Nebraska':
                continue
            gid = '31' if x['COUNTY'] == '000' else '31' + x['COUNTY']
            for y in yrs:
                if x.get(f'POPESTIMATE{y}'):
                    pop[(gid, y)] = int(x[f'POPESTIMATE{y}'])
    return pop


def main():
    cn = v.counties()
    pop = pep_pop()
    rows = []
    for y in YEARS:
        acc = ne_accidents(y)
        assert all(int(a['YEAR']) == y for a in acc), y
        by = {}
        for a in acc:
            gid = '31' + a['COUNTY'].zfill(3)
            if a['COUNTY'] == '0' or gid not in cn:
                raise SystemExit(f'unexpected county {a["COUNTY"]} in {y}')
            by[gid] = by.get(gid, 0) + int(a['FATALS'])
        total = sum(by.values())
        for gid, nm in [('31', 'Nebraska')] + sorted(cn.items()):
            level = 'state' if gid == '31' else 'county'
            n = total if gid == '31' else by.get(gid, 0)
            p = pop[(gid, y)]
            rows.append(v.make_row('nea_vital_fars_traffic_fatalities', 'Motor vehicle traffic fatalities (county of crash)', gid, level, nm, 'all', y, n, 'count', 'NHTSA-FARS'))
            rows.append(v.make_row('nea_vital_fars_traffic_fatality_rate', 'Motor vehicle traffic fatality rate (county of crash)', gid, level, nm, 'all', y, round(n / p * 100000, 6), 'rate_per_100k', 'NHTSA-FARS+Census-PEP',
                                   numerator=n, denominator=p))
    n = v.write_rows(FILE, rows)
    meta = {
        'nea_vital_fars_traffic_fatalities': {'label': 'Motor vehicle traffic fatalities (county of crash)', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                                              'definition': 'Number of people who died within 30 days of a motor vehicle traffic crash on a public road, by county where the crash happened (NHTSA FARS). All races combined; a county with no fatal crash has a count of 0.',
                                              'source': SRC, 'vintage': '2010-2024', 'subtopic': 'motor_vehicle_deaths', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; race of the deceased is not used.'},
        'nea_vital_fars_traffic_fatality_rate': {'label': 'Motor vehicle traffic fatality rate (county of crash)', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': False,
                                                'definition': 'Traffic fatalities per 100,000 residents: FARS fatalities in the county of crash divided by the Census July-1 population estimate of that county and year. Crude rate; includes visitors and through traffic, so rural counties with major highways can have high rates; small counties have few deaths and unstable rates.',
                                                'source': SRC, 'vintage': '2010-2024', 'subtopic': 'motor_vehicle_deaths', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}}
    v.merge_metadata('health_vital_deaths_fars', meta)
    v.write_manifest('health_vital_deaths_fars', {FILE: {'rows': n, 'suppressed_rows': 0, 'ids': sorted(meta)}}, [{'kind': 'fars', 'id': f'FARS{y}NationalCSV.zip', 'period': str(y)} for y in YEARS],
                     {'race': 'race of deceased only from 2022 and mostly Unknown: not loaded', 'crashapi': 'NHTSA CrashAPI returns HTTP 403 to automated clients: not used'})
    print(FILE, n)


if __name__ == '__main__':
    main()
