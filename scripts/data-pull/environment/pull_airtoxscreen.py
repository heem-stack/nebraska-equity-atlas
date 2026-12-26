"""EPA 2020 AirToxScreen county results (public xlsx on epa.gov, no key): lifetime cancer risk per million people from outdoor air
toxics, total (as published, rounded by EPA) and by source group and for the main risk-driving pollutants. County level only: tract and
block results exist only inside multi-state regional workbooks (see the ledger).
Output: geo_indicators_environment_epa_airtoxscreen_county.json"""
import io
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, row, write_rows  # noqa: E402
import openpyxl  # noqa: E402

BASE = 'https://www.epa.gov/system/files/documents/2025-01/'
SRC = 'U.S. EPA 2020 AirToxScreen (released 2024; county files January 2025)'
GROUPS = {  # label -> column prefixes (source group columns end with ' Cancer Risk (per million)')
    'onroad': ('OR-',), 'nonroad': ('NR-',), 'point': ('PT-',), 'nonpoint': ('NP-',), 'background_biogenic': ('BACKGROUND', 'BIOGENICS', 'SECONDARY', 'FIRE')}
GLABEL = {'onroad': 'onroad vehicles', 'nonroad': 'nonroad equipment, rail, ports and aircraft', 'point': 'point (stationary) sources', 'nonpoint': 'nonpoint sources',
          'background_biogenic': 'background, natural, wildfire and secondary sources'}
POLL = {'FORMALDEHYDE': 'formaldehyde', 'BENZENE': 'benzene', '1,3-BUTADIENE': '1,3-butadiene', 'ACETALDEHYDE': 'acetaldehyde', 'ETHYLENE OXIDE': 'ethylene oxide', 'CARBON TETRACHLORIDE': 'carbon tetrachloride'}


def sheet(name):
    wb = openpyxl.load_workbook(io.BytesIO(http_bytes(BASE + name)), read_only=True, data_only=True)
    rows = list(wb.worksheets[0].iter_rows(values_only=True))
    return rows[0], [r for r in rows[1:] if r[1] == 'NE']


def main():
    hs, ne_s = sheet('national_cancerrisk_by_county_srcgrp.xlsx')
    hp, ne_p = sheet('national_cancerrisk_by_county_poll.xlsx')
    rows = []
    common = dict(source=SRC, estimate_type='modeled', quality_flag='modeled', vintage='2020 AirToxScreen', period='2020 emissions year')
    pidx = {h.upper().replace(' CANCER RISK (PER MILLION)', ''): i for i, h in enumerate(hp) if isinstance(h, str)}
    for r in ne_s:
        gid = str(int(r[0]))
        pop = r[4]
        total = r[5]
        rows.append(row('nea_env_airtox_cancer_risk_total', 'Lifetime cancer risk from outdoor air toxics (cases per million people, EPA AirToxScreen)', 'county', gid, county_name(gid), float(total), 2020, 'rate',
                        per='per million people', population=pop, rounding='EPA publishes the county total rounded', **common))
        for g, pref in GROUPS.items():
            idxs = [i for i, h in enumerate(hs) if isinstance(h, str) and h.endswith('Cancer Risk (per million)') and any(h.startswith(p) for p in pref)]
            v = sum(float(r[i] or 0) for i in idxs)
            rows.append(row(f'nea_env_airtox_cancer_risk_{g}', f'Cancer risk from outdoor air toxics: {GLABEL[g]} (cases per million people, EPA AirToxScreen)', 'county', gid, county_name(gid), round(v, 4), 2020, 'rate',
                            per='per million people', population=pop, source_columns=len(idxs), **common))
    for r in ne_p:
        gid = str(int(r[0]))
        for k, nm in POLL.items():
            i = pidx.get(k)
            if i is None:
                continue
            rows.append(row(f'nea_env_airtox_cancer_risk_{nm.replace(",", "").replace(" ", "_").replace("-", "_")}', f'Cancer risk from outdoor air toxics: {nm} (cases per million people, EPA AirToxScreen)', 'county', gid, county_name(gid),
                            round(float(r[i] or 0), 5), 2020, 'rate', per='per million people', population=r[4], **common))
    fn = 'geo_indicators_environment_epa_airtoxscreen_county.json'
    n = write_rows(fn, rows, {'source': SRC, 'geo_levels': ['county'], 'years': [2020], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_airtoxscreen.py'})
    print(fn, n, 'rows', len(ne_s), 'counties')
    add_meta('nea_env_airtox_cancer_risk_total', label='Lifetime cancer risk from outdoor air toxics (cases per million people, EPA AirToxScreen)', subtopic='air_toxics', unit='rate', per='per million people', kind='rate', decimals=0,
             direction='lower_better', comparableAcrossRaces=True, measureType='rate',
             definition='Estimated additional lifetime cancer risk (cases per million people exposed for 70 years) from breathing outdoor air toxics, county population-weighted average, 2020 emissions (AirToxScreen). EPA publishes the county total rounded; the source-group components below are unrounded and do not sum exactly to it. Model estimate: not a measure of cancers that occurred.',
             source=SRC, vintage='2020', race_basis='not_applicable', race_basis_note='Area estimate; no race detail at county level in the published county files.', estimate_type='modeled (EPA dispersion and exposure model; no margin of error)')
    for g in GROUPS:
        add_meta(f'nea_env_airtox_cancer_risk_{g}', label=f'Cancer risk from outdoor air toxics: {GLABEL[g]} (cases per million people, EPA AirToxScreen)', subtopic='air_toxics', unit='rate', per='per million people', kind='rate', decimals=2,
                 direction='lower_better', comparableAcrossRaces=True, measureType='rate', definition=f'Part of the county cancer risk from outdoor air toxics attributed to {GLABEL[g]} (sum of the AirToxScreen source-group columns).',
                 source=SRC, vintage='2020', race_basis='not_applicable', race_basis_note='Area estimate.', estimate_type='modeled')
    for nm in POLL.values():
        add_meta(f'nea_env_airtox_cancer_risk_{nm.replace(",", "").replace(" ", "_").replace("-", "_")}', label=f'Cancer risk from outdoor air toxics: {nm} (cases per million people, EPA AirToxScreen)', subtopic='air_toxics', unit='rate', per='per million people', kind='rate',
                 decimals=2, direction='lower_better', comparableAcrossRaces=True, measureType='rate', definition=f'Part of the county cancer risk from outdoor air toxics attributable to {nm} (AirToxScreen by-pollutant county file).',
                 source=SRC, vintage='2020', race_basis='not_applicable', race_basis_note='Area estimate.', estimate_type='modeled')


if __name__ == '__main__':
    main()
