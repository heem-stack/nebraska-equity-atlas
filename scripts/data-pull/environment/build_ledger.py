"""Coverage ledger for the environment topic: one row per measure x geography level x race group x year range, from the staged files, plus the
documented gaps (not published / withdrawn / not yet pulled / restricted). Writes fix-reports\\coverage-ledger-environment.csv and the rural
race-gap list coverage-ledger-environment-rural-gaps.csv."""
import collections
import csv
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT  # noqa: E402

FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
META = json.load(open(os.path.join(os.path.dirname(__file__), '..', 'manifests', 'environment_indicator_metadata.json'), encoding='utf-8'))
MY = ('fema_', 'cdc_', 'epa_airdata', 'epa_airtox', 'usdm_', 'derived_', 'noaa_', 'doe_')


def ranges(ys):
    ys = sorted(set(ys))
    out, s = [], ys[0]
    for a, b in zip(ys, ys[1:] + [None]):
        if b is None or b != a + 1:
            out.append(f'{s}' if s == a else f'{s}-{a}')
            s = b
    return ','.join(out) if len(out) <= 6 else f'{ys[0]}-{ys[-1]} ({len(ys)} years)'


def main():
    agg = collections.defaultdict(lambda: {'rows': 0, 'val': 0, 'years': set(), 'src': None, 'reasons': collections.Counter()})
    for p in sorted(glob.glob(os.path.join(OUT, 'geo_indicators_environment_*.json'))):
        for r in json.load(open(p, encoding='utf-8')):
            a = agg[(r['indicator_id'], r['geography_level'], r['race_group'])]
            a['rows'] += 1
            a['val'] += r.get('value') is not None
            a['years'].add(r['year'])
            a['src'] = a['src'] or r.get('source')
            if r.get('value') is None:
                a['reasons'][r.get('suppression_reason') or 'suppressed'] += 1
    rows = []
    for (ind, lv, race), a in sorted(agg.items()):
        st = 'loaded' if a['val'] == a['rows'] else ('suppressed' if a['val'] == 0 else 'partially loaded')
        note = ''
        if a['reasons']:
            note = 'null cells: ' + '; '.join(f'{k} {v}' for k, v in a['reasons'].most_common(4))
        m = META.get(ind, {})
        if m.get('derived'):
            note = (note + '; ' if note else '') + 'DERIVED (ACS race counts x published tract values); never an official statistic'
        rows.append([f"{ind}: {m.get('label', '')}", lv, race, ranges(a['years']), st, a['rows'], a['src'] or m.get('source', ''), note])
    gaps = [
        ('EPA EJScreen (all indicators and race fields, block group)', 'block group', 'all', '2015-2024', 'withdrawn by source', 0, 'U.S. EPA (removed 2025-02)', 'Official URLs return 404 (epa.gov/ejscreen, gaftp.epa.gov/EJScreen). Third-party mirrors exist (Zenodo 14767363 by an individual, 5 GB per year; the PEDP site) but cannot be verified against an authoritative API; not loaded. The CDC EJI (successor, tract level) is loaded instead. Decision needed.'),
        ('CEJST disadvantaged-community flags and burden indicators (tract)', 'tract', 'all', '2022-2024', 'withdrawn by source', 0, 'CEQ (removed 2025-01)', 'Only third-party extracts remain (Zenodo 21843288); not loaded for the same reason. Most CEJST burden categories are covered by EJI, NRI, AirToxScreen, LEAD energy burden and the helper facility series.'),
        ('Race-specific exposure published by any source (PM2.5, hazards, EJ indices, energy burden)', 'county, tract', 'black, white, hispanic, asian, aian, nhpi, multiracial', 'all', 'not publicly published', 0, 'FEMA, CDC/ATSDR, EPA, DOE', 'No agency publishes these by race. The derived series (nea_env_*_by_race) are computed from ACS race counts and published tract values and labelled derived.'),
        ('Place (city/village/CDP) level for tract-based sources (NRI, EJI, SVI, PM2.5, energy burden)', 'place', 'all', 'all', 'not published; not derived', 0, 'sources are tract and county only', 'A tract-to-place allocation would be an areal approximation; not applied. Decision needed (stat-datawriter or a decision by the user).'),
        ('ZIP/ZCTA level for tract-based sources', 'zcta', 'all', 'all', 'not published; not derived', 0, 'sources are tract and county only', 'Only FEMA (claims, assistance by ZIP of loss) are native ZIP series. Tract-to-ZCTA allocation not applied.'),
        ('AirToxScreen 2020 tract and block results; non-cancer indices other than respiratory', 'tract, block', 'all', '2020', 'not publicly published at tract', 0, 'U.S. EPA AirToxScreen', 'EPA published tract workbooks for the 2011, 2014, 2017, 2018 and 2019 assessments (staged: total cancer risk and respiratory hazard index, tract and county) but only county workbooks and multi-state block regions (Region 7 cancer risk 144 MB) for 2020; tract-level 2020 cancer risk is in EJI 2024 (E_TOTCR). Other target-organ hazard indices (neurological, liver, kidney, immune) exist in the tract workbooks and were not staged.'),
        ('AirToxScreen assessment years 2012, 2013, 2015, 2016', 'tract, county', 'all', '2012-2016', 'not publicly published', 0, 'U.S. EPA', 'EPA ran no assessment for these years (assessments: 2011, 2014, 2017, 2018, 2019, 2020).'),
        ('LEAD energy burden before 2018 (2016 and 2015 updates), and ZIP/ZCTA level', 'county, tract, place', 'all', '2010-2017', 'not yet pulled', 0, 'U.S. DOE LEAD', 'OEDI hosts the 2018 and 2022 updates with the same layout (staged); earlier updates (2016 and 2015, ACS 2014 and earlier) use other layouts and were not probed.'),
        ('UCMR 1 and 2 (2001-2010)', 'county, ZIP', 'all', '2001-2010', 'not yet pulled', 0, 'U.S. EPA UCMR', 'Published (ucmr1/ucmr2 by-state zips) but predate the 2010 floor; UCMR 3 (2013-2015) and UCMR 4 (2018-2020) are staged.'),
        ('Annual history of the facility inventories (Superfund NPL listing years, brownfield assessment and cleanup years, RCRA/RMP/NPDES permit history)', 'county, tract, place, ZIP', 'all', '2010-2026', 'not publicly published as a series', 0, 'U.S. EPA ECHO / FRS / CIMC', 'The services return the current inventory only; listing and deletion dates exist for NPL in SEMS and cleanup dates in ACRES but no open table API was reachable (SEMS_ACTIVE_SITES not available in Envirofacts). TRI is the only annual facility series (1987-2025).'),
        ('NOAA Storm Events for zone-reported types (winter storm, blizzard, extreme cold, heat, drought, wildfire)', 'county', 'all', '1996-2026', 'not yet pulled', 0, 'NOAA NCEI', 'Reported by NWS forecast zone, not county; 18,664 Nebraska zone records are not assigned to counties (needs the NWS zone-county correlation file). NRI and USDM cover heat and drought by county.'),
        ('EPA Risk-Screening Environmental Indicators (RSEI) toxicity-weighted air releases', 'grid, block group', 'all', '1988-2022', 'not yet pulled', 0, 'U.S. EPA RSEI', 'National microdata files in the multi-GB range; TRI releases (facility series) and EJI proximity measures cover the same facilities. Candidate for a later batch.'),
        ('BTS National Transportation Noise Map', 'tract', 'all', '2016-2020', 'not yet pulled', 0, 'U.S. DOT BTS', 'Not probed in this session.'),
        ('USGS pesticide use estimates by county', 'county', 'all', '1992-2019', 'not yet pulled', 0, 'USGS', 'Not probed in this session (agricultural exposure candidate).'),
        ('FEMA National Risk Index earlier versions (v1.17-v1.19)', 'county, tract', 'all', '2021-2024', 'not yet pulled', 0, 'FEMA', 'Only v1.20 (December 2025) staged; earlier versions use different scoring and are not a trend.'),
        ('CDC SVI 2000', 'county, tract', 'all', '2000', 'not publicly published', 0, 'CDC/ATSDR', 'The 2000 files carry raw counts only, no percentile ranks (SVI 2010 onward staged; CDC published no SVI for 2011-2013, 2015, 2017, 2019, 2021; no SVI after 2022 exists yet).'),
        ('CDC EJI 2022 indicator values and ranks (beyond the module and domain ranks)', 'tract', 'all', '2022', 'not yet pulled', 0, 'CDC/ATSDR EJI', 'Indicator definitions changed in 2024 (for example PM2.5 days vs concentration), so 2022 indicator-level values are not staged under the same ids.'),
        ('DOE LEAD energy burden by race of householder', 'county, tract', 'black, white, hispanic, asian, aian, nhpi, multiracial', '2022', 'not publicly published', 0, 'U.S. DOE LEAD Tool', 'The files carry the race composition of each cost stratum but publish no cost or burden by race; an allocation would assume equal cost across races within a stratum. Not derived.'),
        ('Heat, flood-area, tornado and radon measures of the CDC Tracking API', 'county, tract', 'all', 'various', 'not yet pulled', 0, 'CDC EPHT API', 'The API is throttled for clients without an API token (HTTP 200 with a JSON 429 body); requesting a token is an account action that needs the user. Water, lead and radon were attempted by the water helper (see coverage-ledger-environment-water rows). Heat days and flood-area measures are covered by NRI, EJI (2024 climate module) and FEMA series.'),
    ]
    for g in gaps:
        rows.append(list(g))
    for extra in ('coverage-ledger-environment-facilities.csv', 'coverage-ledger-environment-water.csv'):
        p = os.path.join(FR, extra)
        if os.path.exists(p):
            rd = list(csv.reader(open(p, encoding='utf-8-sig')))
            for r in rd[1:]:
                rows.append(r[:8] + [''] * max(0, 8 - len(r)))
    with open(os.path.join(FR, 'coverage-ledger-environment.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['measure', 'geography_level', 'race_group', 'years', 'status', 'n_cells', 'source', 'note'])
        w.writerows(rows)
    # rural / thin-group race gaps of the derived series: counties where the group population (ACS) is under 100 in every year
    d = json.load(open(os.path.join(OUT, 'geo_indicators_environment_derived_race_exposure_county.json'), encoding='utf-8'))
    byk = collections.defaultdict(lambda: [0, 0, set(), 0])
    for r in d:
        if r['indicator_id'] != 'nea_env_pm25_exposure_by_race':
            continue
        k = (r['geography_id'], r['geography_name'], r['race_group'])
        byk[k][0] += 1
        if r['value'] is None:
            byk[k][1] += 1
            byk[k][2].add(r['year'])
            byk[k][3] = max(byk[k][3], r.get('denominator') or 0)
    with open(os.path.join(FR, 'coverage-ledger-environment-rural-gaps.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['county_fips', 'county', 'race_group', 'years_suppressed', 'years_total', 'max_group_population_in_suppressed_years', 'status', 'reason', 'pooled_alternative'])
        n = 0
        for (g, nm, race), (tot, sup, ys, mx) in sorted(byk.items()):
            if sup:
                w.writerow([g, nm, race, ranges(ys), tot, round(mx), 'suppressed' if sup == tot else 'partially suppressed', 'ACS group population under 100 in the county (derived series needs 100+ residents)',
                            'statewide row of the same series (nea_env_*_by_race, geography Nebraska) and the all-race county value'])
                n += 1
    print('ledger rows', len(rows), 'rural race-gap rows', n)


if __name__ == '__main__':
    main()
