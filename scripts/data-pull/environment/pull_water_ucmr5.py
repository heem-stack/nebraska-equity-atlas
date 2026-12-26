"""EPA Fifth Unregulated Contaminant Monitoring Rule (UCMR 5, 2023-2025): PFAS (29 analytes) and lithium results for Nebraska public
water systems, from EPA's public occurrence data (ucmr5-occurrence-data-by-state.zip: UCMR5_All_MA_WY.txt + UCMR5_ZIPCodes.txt;
https://www.epa.gov/dwucmr/occurrence-data-unregulated-contaminant-monitoring-rule, parsed only, never executed).
Only large systems (>10,000 people) and a national sample of small systems are required to test, so a county with no tested system is
'not monitored', not 'clean'. Systems are placed in counties with the SDWIS county-served table and in ZIP codes with UCMR5_ZIPCodes.
Concentrations in the file are micrograms per liter; they are converted to ng/L (x1000).
EPA 2024 PFAS drinking water MCLs (ng/L): PFOA 4.0, PFOS 4.0, PFHxS 10, PFNA 10, HFPO-DA (GenX) 10 (plus a hazard index).
'Over MCL (single sample)' = a sample result above the MCL; 'over MCL (point mean)' = the mean of a sampling point's results (non-detects as 0)
above the MCL, a screening version of the running annual average used for compliance. Neither is a compliance determination.
Output: geo_indicators_environment_water_ucmr5_county.json, geo_indicators_environment_water_ucmr5_zcta.json
"""
import collections
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, county_name, pulled_at  # noqa: E402
from pull_water_sdwa import load_counties, load_systems  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

U = os.path.join(SCRATCH, 'water', 'ucmr5')
ZIP = os.path.join(U, 'ucmr5-by-state.zip')
SRC = 'EPA UCMR 5 occurrence data'
VINT = 'UCMR 5 (2023-2025), data summary July 2026'
MCL = {'PFOA': 4.0, 'PFOS': 4.0, 'PFHxS': 10.0, 'PFNA': 10.0, 'HFPO-DA': 10.0}
YEAR = 2025
PER = '2023-2025 (UCMR 5 cycle)'


def extract():
    z = zipfile.ZipFile(ZIP)
    for n, out in (('UCMR5_All_MA_WY.txt', 'ne_all.csv'), ('UCMR5_ZIPCodes.txt', 'ne_zip.csv')):
        p = os.path.join(U, out)
        if os.path.exists(p):
            continue
        with z.open(n) as f, open(p, 'w', encoding='utf-8', newline='') as g:
            rd = csv.reader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE)
            w = csv.writer(g, lineterminator='\n')
            w.writerow(next(rd))
            for r in rd:
                if r[0].startswith('NE'):
                    w.writerow(r)


def load():
    extract()
    res = list(csv.DictReader(open(os.path.join(U, 'ne_all.csv'), encoding='utf-8')))
    zips = list(csv.DictReader(open(os.path.join(U, 'ne_zip.csv'), encoding='utf-8')))
    return res, zips


def system_stats(res):
    """pwsid -> flags/maxima. Values converted to ng/L; non-detects ('<') are not detections."""
    S = collections.defaultdict(lambda: {'any_pfas': False, 'pfoa_pfos_single': False, 'pfoa_pfos_mean': False, 'other_single': False,
                                         'max': {}, 'li_max': None, 'tested': True, 'pts': collections.defaultdict(lambda: collections.defaultdict(list))})
    for r in res:
        s = S[r['PWSID']]
        det = r['AnalyticalResultsSign'] == '='
        v = float(r['AnalyticalResultValue']) * 1000.0 if det and r['AnalyticalResultValue'] else 0.0  # ug/L -> ng/L; non-detect = 0 for averaging
        c = r['Contaminant']
        if c == 'lithium':
            if det:
                lv = float(r['AnalyticalResultValue'])  # lithium stays in ug/L
                s['li_max'] = lv if s['li_max'] is None else max(s['li_max'], lv)
            continue
        if det:
            s['any_pfas'] = True
            s['max'][c] = max(s['max'].get(c, 0.0), v)
        if c in MCL:
            s['pts'][(r['FacilityID'], r['SamplePointID'])][c].append(v)
            if det and v > MCL[c]:
                if c in ('PFOA', 'PFOS'):
                    s['pfoa_pfos_single'] = True
                else:
                    s['other_single'] = True
    for pw, s in S.items():
        for pt, d in s['pts'].items():
            for c in ('PFOA', 'PFOS'):
                vals = d.get(c)
                if vals and sum(vals) / len(vals) > MCL[c]:
                    s['pfoa_pfos_mean'] = True
    return S


def aggregate(S, geo_of):
    G = collections.defaultdict(lambda: collections.defaultdict(float))
    mx = collections.defaultdict(dict)
    for pw, s in S.items():
        for g in geo_of.get(pw, []):
            G[g]['tested'] += 1
            G[g]['any'] += s['any_pfas']
            G[g]['single'] += s['pfoa_pfos_single']
            G[g]['mean'] += s['pfoa_pfos_mean']
            G[g]['other'] += s['other_single']
            for c in ('PFOA', 'PFOS'):
                if c in s['max']:
                    mx[g][c] = max(mx[g].get(c, 0.0), s['max'][c])
            if s['li_max'] is not None:
                mx[g]['li'] = max(mx[g].get('li', 0.0), s['li_max'])
    return G, mx


IDS = [('tested', 'nea_env_water_ucmr5_systems_tested', 'Water systems tested for PFAS under UCMR 5 (count)', 'neutral'),
       ('any', 'nea_env_water_ucmr5_pfas_detect_systems', 'Water systems with any PFAS detected in UCMR 5 testing (count)', 'lower_better'),
       ('single', 'nea_env_water_ucmr5_pfoa_pfos_single_over', 'Water systems with a PFOA or PFOS result above 4 nanograms per liter (count, single sample)', 'lower_better'),
       ('mean', 'nea_env_water_ucmr5_pfoa_pfos_mean_over', 'Water systems with a PFOA or PFOS sampling-point mean above 4 nanograms per liter (count)', 'lower_better'),
       ('other', 'nea_env_water_ucmr5_other_pfas_over', 'Water systems with a PFHxS, PFNA or GenX result above 10 nanograms per liter (count)', 'lower_better')]


def mk_rows(level, geos, G, mx, nameof):
    out = []
    for g in sorted(geos):
        n = G[g]['tested']
        for key, ind, label, _ in IDS:
            out.append(row(ind, label, level, g, nameof(g), float(G[g][key]), YEAR, 'count', source=SRC, vintage=VINT, estimate_type='administrative_count', quality_flag='administrative',
                           period=PER, denominator=None if key == 'tested' else float(n)))
        out.append(row('nea_env_water_ucmr5_pfas_detect_share', 'Share of tested water systems with any PFAS detected (UCMR 5)', level, g, nameof(g), round(100.0 * G[g]['any'] / n, 3), YEAR, 'percent_0_100',
                       numerator=float(G[g]['any']), denominator=float(n), source=SRC, vintage=VINT, estimate_type='administrative_count', period=PER,
                       quality_flag='small_denominator' if n < 5 else 'administrative'))
        for c, ind, nm in (('PFOA', 'nea_env_water_ucmr5_pfoa_max', 'PFOA'), ('PFOS', 'nea_env_water_ucmr5_pfos_max', 'PFOS')):
            if c in mx[g]:
                out.append(row(ind, f'Highest {nm} result among tested water systems (nanograms per liter)', level, g, nameof(g), round(mx[g][c], 3), YEAR, 'rate', per='nanograms per liter',
                               denominator=float(n), source=SRC, vintage=VINT, estimate_type='administrative_measure', period=PER))
        if 'li' in mx[g]:
            out.append(row('nea_env_water_ucmr5_lithium_max', 'Highest lithium result among tested water systems (micrograms per liter)', level, g, nameof(g), round(mx[g]['li'], 3), YEAR, 'rate',
                           per='micrograms per liter', denominator=float(n), source=SRC, vintage=VINT, estimate_type='administrative_measure', period=PER))
    return out


def meta(files):
    c = dict(subtopic='drinking_water', source='EPA Fifth Unregulated Contaminant Monitoring Rule (UCMR 5) occurrence data', vintage=VINT, race_basis='not_applicable', pooled=True,
             pool_definition='All UCMR 5 samples collected 2023-2025 (each system is sampled over 12 months within the cycle, so a single year is not published).',
             race_basis_note='Water-system data carry no race of person. Only large systems and a national sample of small systems were required to test.', comparableAcrossRaces=False, files=files,
             estimate_type='administrative count (no margin of error)')
    note = ' Systems are assigned to every county (SDWIS county served) or ZIP code (UCMR 5 ZIP list) they serve. A place with no tested system is not monitored, not clean.'
    for key, ind, label, d in IDS:
        add_meta(ind, label=label, unit='count', kind='count', decimals=0, direction=d, measureType='count',
                 definition=label + '. Screening measure from UCMR 5 results versus the 2024 EPA PFAS drinking water limits (PFOA and PFOS 4.0, PFHxS, PFNA and GenX 10 nanograms per liter); not a compliance determination, which uses running annual averages from 2027.' + note, **c)
    add_meta('nea_env_water_ucmr5_pfas_detect_share', label='Share of tested water systems with any PFAS detected (UCMR 5)', unit='percent_0_100', kind='share', decimals=1, direction='lower_better', measureType='share',
             definition='Systems with at least one of 29 PFAS detected at or above the reporting limit divided by systems tested.' + note, **c)
    for ind, nm in (('nea_env_water_ucmr5_pfos_max', 'PFOS'),):  # PFOA was not detected in any Nebraska UCMR 5 sample, so there is no PFOA maximum series
        add_meta(ind, label=f'Highest {nm} result among tested water systems (nanograms per liter)', unit='rate', per='nanograms per liter', kind='amount', decimals=1, direction='lower_better', measureType='descriptive',
                 definition=f'Highest {nm} result (detections only) at any sampling point of a system serving the area, converted from micrograms per liter. Areas where it was not detected or not tested have no value.' + note, **c)
    add_meta('nea_env_water_ucmr5_lithium_max', label='Highest lithium result among tested water systems (micrograms per liter)', unit='rate', per='micrograms per liter', kind='amount', decimals=1, direction='neutral', measureType='descriptive',
             definition='Highest lithium detection at any sampling point of a system serving the area (no federal limit exists).' + note, **c)


def main():
    res, zips = load()
    S = system_stats(res)
    systems = load_systems()
    counties, _ = load_counties(systems)
    G, mx = aggregate(S, counties)
    rows_c = mk_rows('county', list(G), G, mx, county_name)
    zc = {x['geography_id']: x['name'] for x in crosswalk() if x['geography_type'] == 'zcta'}
    zmap = collections.defaultdict(set)
    dropped = set()
    for r in zips:
        z = r['ZIPCODE'].strip()
        if z in zc:
            zmap[r['PWSID']].add(z)
        else:
            dropped.add(z)
    Gz, mz = aggregate(S, {k: sorted(v) for k, v in zmap.items()})
    rows_z = mk_rows('zcta', list(Gz), Gz, mz, lambda z: zc[z])
    ent = {'source': SRC, 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_water_ucmr5.py'}
    print('systems tested', len(S), 'counties', len(G), 'zips', len(Gz), 'zip codes not in crosswalk', sorted(dropped))
    print(write_rows('geo_indicators_environment_water_ucmr5_county.json', rows_c, dict(ent, geo_levels=['county'])),
          write_rows('geo_indicators_environment_water_ucmr5_zcta.json', rows_z, dict(ent, geo_levels=['zcta'])))
    meta(['geo_indicators_environment_water_ucmr5_county.json', 'geo_indicators_environment_water_ucmr5_zcta.json'])


if __name__ == '__main__':
    main()
