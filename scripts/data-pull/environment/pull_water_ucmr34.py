"""EPA UCMR 3 (2013-2015) and UCMR 4 (2018-2020) occurrence data for Nebraska public water systems (EPA public by-state zips, parsed only, shared source
cache): systems tested, systems with any detection at or above the reporting limit, and the screening series that matter locally (UCMR 3: PFAS and
hexavalent chromium; both: manganese; UCMR 4: cyanotoxins). Systems are placed in counties with the SDWIS county-served table and in ZIP codes with the
UCMR ZIP lists, as for UCMR 5. Only large systems and a sample of small systems tested (Nebraska: 25 and 23 systems), so an untested area is 'not
monitored', not clean. A non-detect means below the reporting limit (UCMR 3 PFAS limits: PFOA 20, PFOS 40, PFHxS 30, PFNA 20, PFHpA 10, PFBS 90 ng/L,
higher than the 2024 EPA limits of 4 ng/L), so UCMR 3 cannot show compliance with the current limits.
Output: geo_indicators_environment_water_ucmr34_{county,zcta}.json"""
import collections
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import SOURCE_CACHE, county_name, download_cached, pulled_at  # noqa: E402
from pull_water_sdwa import load_counties, load_systems  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

CYC = {3: dict(year=2015, period='2013-2015 (UCMR 3 cycle)', pfas=('PFOA', 'PFOS', 'PFNA', 'PFHxS', 'PFHpA', 'PFBS'), special={'cr6': ('chromium-6',), 'mn': ('manganese',)}),
       4: dict(year=2020, period='2018-2020 (UCMR 4 cycle)', pfas=(), special={'cyano': ('cylindrospermopsin', 'total microcystins', 'anatoxin-a'), 'mn': ('manganese',)})}
SPEC_LABEL = {'cr6': 'hexavalent chromium', 'mn': 'manganese', 'cyano': 'cyanotoxins (microcystins, anatoxin-a, cylindrospermopsin)', 'pfas': 'PFAS'}


def load(c):
    p = download_cached(f'https://www.epa.gov/system/files/other-files/2024-04/ucmr{c}-occurrence-data-by-state.zip', 'epa-ucmr', f'ucmr{c}')
    z = zipfile.ZipFile(p)
    res, zips = [], []
    with z.open(f'UCMR{c}_All_MA_WY.txt') as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE):
            if r['PWSID'].startswith('NE'):
                res.append(r)
    with z.open(f'UCMR{c}_ZIPCodes.txt') as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE):
            if r['PWSID'].startswith('NE'):
                zips.append(r)
    return res, zips


def stats(res, c):
    cfg = CYC[c]
    S = collections.defaultdict(lambda: collections.defaultdict(bool))
    for r in res:
        s = S[r['PWSID']]
        s['tested'] = True
        if r['AnalyticalResultsSign'] != '=':
            continue
        s['any'] = True
        con = r['Contaminant']
        if con in cfg['pfas']:
            s['pfas'] = True
        for k, names in cfg['special'].items():
            if con in names:
                s[k] = True
    return S


def aggregate(S, geo_of, keys):
    G = collections.defaultdict(lambda: collections.defaultdict(float))
    for pw, s in S.items():
        for g in geo_of.get(pw, []):
            for k in keys:
                G[g][k] += bool(s.get(k))
    return G


def main():
    systems = load_systems()
    counties, _ = load_counties(systems)
    zc = {x['geography_id']: x['name'] for x in crosswalk() if x['geography_type'] == 'zcta'}
    rows = {'county': [], 'zcta': []}
    for c, cfg in CYC.items():
        res, zips = load(c)
        S = stats(res, c)
        keys = ['tested', 'any'] + (['pfas'] if cfg['pfas'] else []) + list(cfg['special'])
        zmap = collections.defaultdict(set)
        for r in zips:
            if r['ZIPCODE'].strip() in zc:
                zmap[r['PWSID']].add(r['ZIPCODE'].strip())
        for lv, geo_of, nameof in (('county', counties, county_name), ('zcta', {k: sorted(v) for k, v in zmap.items()}, lambda z: zc[z])):
            G = aggregate(S, geo_of, keys)
            for g in sorted(G):
                n = G[g]['tested']
                for k in keys:
                    ind = f'nea_env_water_ucmr{c}_{"systems_tested" if k == "tested" else k + "_detect_systems"}'
                    lab = (f'Water systems tested under UCMR {c} (count)' if k == 'tested' else
                           f'Water systems with any unregulated contaminant detected in UCMR {c} testing (count)' if k == 'any' else
                           f'Water systems with {SPEC_LABEL[k]} detected in UCMR {c} testing (count)')
                    rows[lv].append(row(ind, lab, lv, g, nameof(g), float(G[g][k]), cfg['year'], 'count', denominator=None if k == 'tested' else float(n), source=f'EPA UCMR {c}', vintage=f'UCMR {c}',
                                        estimate_type='administrative_count', quality_flag='administrative', period=cfg['period']))
                    add_meta(ind, label=lab, subtopic='drinking_water', unit='count', kind='count', decimals=0, direction='neutral' if k == 'tested' else 'lower_better', measureType='count', comparableAcrossRaces=False,
                             definition=lab + f'. {cfg["period"]}; only large systems and a sample of small systems tested; a detection is a result at or above the UCMR reporting limit, which for UCMR 3 PFAS (20-90 ng/L) is above the 2024 EPA limits (4-10 ng/L). Systems count in every county or ZIP they serve.',
                             source=f'EPA Unregulated Contaminant Monitoring Rule {c} occurrence data', vintage=f'UCMR {c} ({cfg["period"][:9]})', race_basis='not_applicable', race_basis_note='Water-system data carry no race of person.',
                             pooled=True, pool_definition=f'All UCMR {c} samples of the three-year cycle.', estimate_type='administrative count (no margin of error)')
    files = []
    for lv, fn in (('county', 'geo_indicators_environment_water_ucmr34_county.json'), ('zcta', 'geo_indicators_environment_water_ucmr34_zcta.json')):
        print(write_rows(fn, rows[lv], {'source': 'EPA UCMR 3 and 4', 'geo_levels': [lv], 'years': [2015, 2020], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_water_ucmr34.py'}), fn)


if __name__ == '__main__':
    main()
