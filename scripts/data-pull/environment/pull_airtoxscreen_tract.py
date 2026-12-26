"""EPA National Air Toxics Assessment 2011 and 2014 and AirToxScreen 2017, 2018, 2019 national tract workbooks (public xlsx; the files also hold county and state
rows, which are used for the county series): total lifetime cancer risk and respiratory hazard index for every Nebraska tract and county.
EPA publishes tract results for these five assessment years only; 2020 is published as county workbooks (pull_airtoxscreen.py) and block regions.
Large xlsx are streamed (openpyxl read-only) from the shared source cache. Phases: `download` (light) then `parse` (CPU heavy: take heavy.lock).
Output: geo_indicators_environment_epa_airtoxscreen_{tract,county_hist}.json"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import openpyxl  # noqa: E402
from common import OUT, county_name, download_cached, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

D = 'https://www.epa.gov/system/files/'
FILES = {  # year -> (cancer workbook, hazard-index workbook, assessment label)
    2011: (D + '../sites/default/files/2015-12/2011nata_national_cancerrisk_by_tract_source.xlsx', D + '../sites/default/files/2015-12/2011nata_national_resp_by_tract_source.xlsx', '2011 NATA'),
    2014: (D + '../sites/default/files/2018-08/nata2014v2_national_cancerrisk_by_tract_srcgrp.xlsx', D + '../sites/default/files/2018-08/nata2014v2_national_allhi.xlsx', '2014 NATA v2'),
    2017: (D + 'other-files/2022-03/national_cancerrisk_by_tract_srcgrp.xlsx', D + 'other-files/2022-03/national_allhi_by_tract.xlsx', '2017 AirToxScreen'),
    2018: (D + 'documents/2022-12/2018_National_CancerRisk_by_tract_srcgrp.xlsx', D + 'documents/2022-08/2018_National_AllHI_by_tract.xlsx', '2018 AirToxScreen'),
    2019: (D + 'documents/2022-12/2019_National_CancerRisk_by_tract_srcgrp.xlsx', D + 'documents/2022-12/2019_National_RespHI_by_tract_poll.xlsx', '2019 AirToxScreen'),
}
FILES[2011] = tuple(u.replace('system/files/../sites/default/files', 'sites/default/files') if isinstance(u, str) and 'system/files/../' in u else u for u in FILES[2011])
FILES[2014] = tuple(u.replace('system/files/../sites/default/files', 'sites/default/files') if 'system/files/../' in u else u for u in FILES[2014])


def find(header, pat):
    pat = pat.lower()
    for i, h in enumerate(header):
        if isinstance(h, str) and pat in h.lower():
            return i
    raise KeyError(pat)


def parse(path, year, want):
    """Yield (geoid11, population, {want_key: value}) for Nebraska rows (state 31000000000, counties, tracts)."""
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    it = ws.iter_rows(values_only=True)
    header = next(it)
    idx = {k: find(header, pat) for k, pat in want.items()}
    names = [str(h).strip().lower() if h is not None else '' for h in header]
    ti, pi = names.index('tract'), names.index('population')
    fi = names.index('fips') if 'fips' in names else None  # the layout differs by year (Tract is column 0 in some files, column 4 in others)
    for r in it:
        t = r[ti]
        if t is None:
            continue
        t = str(t).strip().zfill(11)
        if t == '00000000000' and fi is not None and r[fi]:  # 2011 layout: state and county rows carry the 5-digit FIPS and an all-zero tract
            t = str(r[fi]).strip().zfill(5) + '000000'
        if not t.startswith('31'):
            continue
        yield t, r[pi], {k: r[i] for k, i in idx.items()}
    wb.close()


def main(phase, only=None):
    paths = {}
    for y, (c, h, lab) in FILES.items():
        paths[y] = (download_cached(c, 'epa-airtoxscreen', str(y)), download_cached(h, 'epa-airtoxscreen', str(y)))
    if phase == 'download':
        print({y: [os.path.getsize(p) // 1048576 for p in v] for y, v in paths.items()})
        return
    xw = crosswalk()
    tracts = {x['geography_id'] for x in xw if x['geography_type'] == 'tract'}
    counties = {x['geography_id'] for x in xw if x['geography_type'] == 'county'}
    out = {'tract': [], 'county': []}
    miss = {}
    if only:  # re-parse only these years and keep the other years of the staged files
        for lv, fn in (('tract', 'geo_indicators_environment_epa_airtoxscreen_tract.json'), ('county', 'geo_indicators_environment_epa_airtoxscreen_county_hist.json')):
            out[lv] = [r for r in json.load(open(os.path.join(OUT, fn), encoding='utf-8')) if r['year'] not in only]
    for y, (cp, hp) in paths.items():
        if only and y not in only:
            continue
        lab = FILES[y][2]
        vals = {}
        for t, pop, d in parse(cp, y, {'cancer': 'total cancer risk'}):
            vals.setdefault(t, {})['cancer'] = d['cancer']
            vals[t]['pop'] = pop
        for t, pop, d in parse(hp, y, {'resp': 'respiratory'}):
            vals.setdefault(t, {})['resp'] = d['resp']
            vals[t].setdefault('pop', pop)
        for t, d in vals.items():
            if t.endswith('000000') and t[2:5] != '000':
                lv, gid = 'county', t[:5]
                if gid not in counties:
                    continue
                gname = county_name(gid)
            elif t.endswith('000000000'):
                continue  # state row: not staged (shard budget)
            else:
                lv, gid = 'tract', t
                if gid not in tracts:
                    miss[(y, 'tract')] = miss.get((y, 'tract'), 0) + 1
                    continue
                gname = tract_name(gid)
            base = dict(source=f'U.S. EPA {lab}', estimate_type='modeled', quality_flag='modeled', vintage=lab, period=f'{y} assessment (emissions year {y})', population=d.get('pop'),
                        tract_boundaries='2010' if lv == 'tract' else None)
            if d.get('cancer') is not None:
                out[lv].append(row('nea_env_airtox_cancer_risk_total', 'Lifetime cancer risk from outdoor air toxics (cases per million people, EPA AirToxScreen)', lv, gid, gname, float(d['cancer']), y, 'rate', per='per million people', **base))
            if d.get('resp') is not None:
                out[lv].append(row('nea_env_airtox_resp_hazard_index', 'Respiratory hazard index from outdoor air toxics (EPA AirToxScreen; above 1 is a level of concern)', lv, gid, gname, float(d['resp']), y, 'ratio', **base))
    for lv, fn in (('tract', 'geo_indicators_environment_epa_airtoxscreen_tract.json'), ('county', 'geo_indicators_environment_epa_airtoxscreen_county_hist.json')):
        n = write_rows(fn, out[lv], {'source': 'U.S. EPA NATA/AirToxScreen', 'geo_levels': [lv], 'years': sorted(FILES), 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_airtoxscreen_tract.py'})
        print(fn, n)
    print('tract ids not in crosswalk', miss)
    add_meta('nea_env_airtox_resp_hazard_index', label='Respiratory hazard index from outdoor air toxics (EPA AirToxScreen; above 1 is a level of concern)', subtopic='air_toxics', unit='ratio', kind='ratio', decimals=2,
             direction='lower_better', comparableAcrossRaces=False, measureType='ratio', definition='Sum over air toxics of exposure divided by the reference concentration for respiratory effects, tract and county population-weighted. A hazard index above 1 means exposure exceeds the level EPA considers safe for a lifetime. Modeled; assessment years 2011, 2014, 2017, 2018 and 2019 (the 2020 assessment is published for counties and blocks only).',
             source='U.S. EPA NATA/AirToxScreen', vintage='2011, 2014, 2017, 2018, 2019', race_basis='not_applicable', race_basis_note='Area estimate.', estimate_type='modeled')
    add_meta('nea_env_airtox_cancer_risk_total', label='Lifetime cancer risk from outdoor air toxics (cases per million people, EPA AirToxScreen)', subtopic='air_toxics', unit='rate', per='per million people', kind='rate', decimals=0,
             direction='lower_better', comparableAcrossRaces=True, measureType='rate',
             definition='Estimated additional lifetime cancer risk (cases per million people exposed for 70 years) from breathing outdoor air toxics, population-weighted for counties, 2011-2020 assessments (2011 NATA, 2014 NATA v2, 2017-2019 AirToxScreen at tract and county; 2020 at county). EPA publishes totals rounded; assessments differ in methods and are not a strict trend. Model estimate, not a count of cancers.',
             source='U.S. EPA NATA/AirToxScreen', vintage='2011-2020', race_basis='not_applicable', race_basis_note='Area estimate; no race detail.', estimate_type='modeled (no margin of error)')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'download', {int(a) for a in sys.argv[2:]} or None)
