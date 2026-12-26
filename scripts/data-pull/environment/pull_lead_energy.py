"""DOE Low-Income Energy Affordability Data (LEAD Tool, 2022 update; NREL OEDI submission 6219, public CSV zip): household energy cost and energy burden
(energy cost as a percent of household income) for Nebraska counties and census tracts, all households and households below 150% of the poverty level.
Method (reproducible): sum over the published strata of (average electricity + gas + other-fuel cost x households) divided by sum of (average income x households).
The LEAD files carry race composition of each stratum but publish no cost or burden by race, so no race-specific series is staged (see ledger).
CSV inside a zip: parsed only. Output: geo_indicators_environment_doe_lead_energy_{county,tract}.json"""
import csv
import io
import json
import os
import sys
import zipfile
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, county_name, download_cached, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

URL = 'https://data.openei.org/files/6219/NE-2022-LEAD-data.zip'
SRC = 'U.S. DOE Low-Income Energy Affordability Data (LEAD) Tool, 2022 update (NREL OEDI)'


def accumulate(zf, name):
    acc = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0])  # hh, income, cost, hh_low, income_low, cost_low
    with zf.open(name) as f:
        rd = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
        for r in rd:
            gid = r['FIP'].strip()
            u = float(r['UNITS'] or 0)
            inc = float(r['HINCP*UNITS'] or 0)
            cost = float(r['ELEP*UNITS'] or 0) + float(r['GASP*UNITS'] or 0) + float(r['FULP*UNITS'] or 0)
            a = acc[gid]
            a[0] += u
            a[1] += inc
            a[2] += cost
            low = r['FPL150'] in ('0-100%', '100-150%')
            if low:
                a[3] += u
                a[4] += inc
                a[5] += cost
    return acc


U18 = 'https://data.openei.org/files/573/NE-2018-LEAD-data.zip'


def accumulate18(zf, name):
    """LEAD 2018 layout: FIP, FPL15 income bracket, UNITS and the same product columns; the counties file also carries state (2-digit),
    counties (5) and places (7). Streamed."""
    acc = defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
    with zf.open(name) as f:
        rd = csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
        h = next(rd)
        ix = {c: i for i, c in enumerate(h)}
        for r in rd:
            gid = r[ix['FIP']].strip()
            u = float(r[ix['UNITS']] or 0)
            inc = float(r[ix['HINCP*UNITS']] or 0)
            cost = float(r[ix['ELEP*UNITS']] or 0) + float(r[ix['GASP*UNITS']] or 0) + float(r[ix['FULP*UNITS']] or 0)
            a = acc[gid]
            a[0] += u
            a[1] += inc
            a[2] += cost
            if r[ix['FPL15']] in ('0-100%', '100-150%'):
                a[3] += u
                a[4] += inc
                a[5] += cost
    return acc


def build(acc, level, ids, year=2022, vintage='LEAD 2018, 2022', names=None):
    rows = []
    for gid, (hh, inc, cost, hl, il, cl) in sorted(acc.items()):
        if gid not in ids:
            continue
        gname = county_name(gid) if level == 'county' else (tract_name(gid) if level == 'tract' else names[gid][1])
        gid = gid if level != 'place' else names[gid][0]
        base = dict(source=SRC.replace('2022 update', f'{year} update'), estimate_type='modeled (ACS PUMS-based strata)', vintage=vintage, period=str(year), tract_boundaries=('2020' if year >= 2022 else '2010') if level == 'tract' else None)
        for ind, label, num, den, unit, scale, why_n in (
            ('nea_env_energy_burden', 'Household energy burden: energy cost as a percent of income (all households)', cost, inc, 'percent_0_100', 100.0, hh),
            ('nea_env_energy_burden_poverty150', 'Household energy burden: energy cost as a percent of income (households below 150 percent of poverty)', cl, il, 'percent_0_100', 100.0, hl),
            ('nea_env_energy_cost_per_household', 'Average annual household energy cost (dollars, all households)', cost, hh, 'usd', 1.0, hh),
        ):
            if den <= 0 or why_n < 20:  # fewer than 20 modeled households: no stable estimate
                rows.append(row(ind, label, level, gid, gname, None, year, unit, suppression_reason='fewer_than_20_households' if den > 0 else 'no_households', denominator=round(why_n, 2), **base))
                continue
            rows.append(row(ind, label, level, gid, gname, round(scale * num / den, 4), year, unit, numerator=round(num, 2) if unit == 'usd' else None,
                            denominator=round(why_n, 2), households=round(why_n, 1), **base))
    return rows


def main():
    xw = crosswalk()
    ids = {lv: {x['geography_id'] for x in xw if x['geography_type'] == lv} for lv in ('county', 'tract')}
    bridge = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    pl = {b['place_fips']: (b['city_id'], b['name']) for b in bridge}
    z = zipfile.ZipFile(io.BytesIO(http_bytes(URL)))
    z18 = zipfile.ZipFile(download_cached(U18, 'doe-lead', '2018'))
    for lv, nm in (('county', 'NE FPL Counties 2022.csv'), ('tract', 'NE FPL Census Tracts 2022.csv')):
        acc = accumulate(z, nm)
        rows = build(acc, lv, ids[lv])
        # 2018 vintage (ACS 2016 strata, 2010 tracts); the counties file also holds places
        if lv == 'county':
            a18 = accumulate18(z18, 'NE FPL State, Counties, Cities 2018.csv')
            rows += build(a18, 'county', ids['county'], 2018, 'LEAD 2018')
            prow = build(a18, 'place', set(pl), 2018, 'LEAD 2018', names=pl)
            fp = 'geo_indicators_environment_doe_lead_energy_place.json'
            print(fp, write_rows(fp, prow, {'source': SRC, 'geo_levels': ['place'], 'years': [2018], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_lead_energy.py'}))
        else:
            rows += build(accumulate18(z18, 'NE FPL Census Tracts 2018.csv'), 'tract', ids['tract'], 2018, 'LEAD 2018')
        fn = f'geo_indicators_environment_doe_lead_energy_{lv}.json'
        n = write_rows(fn, rows, {'source': SRC, 'geo_levels': [lv], 'years': [2018, 2022], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_lead_energy.py'})
        print(fn, n, 'rows;', len(acc), 'areas in the 2022 source')
    d = ('Sum over the LEAD strata of (average electricity + gas + other-fuel cost x households) divided by sum of (average household income x households). Modeled from ACS PUMS by the U.S. DOE; '
         'households below 150 percent of the federal poverty level are the 0-100% and 100-150% strata. A burden above 6 percent is commonly called a high burden.')
    add_meta('nea_env_energy_burden', label='Household energy burden: energy cost as a percent of income (all households)', subtopic='energy_burden', unit='percent_0_100', kind='share', decimals=1, direction='lower_better',
             comparableAcrossRaces=True, measureType='share', definition=d, source=SRC, vintage='LEAD 2018, 2022', race_basis='not_applicable', race_basis_note='All households; the source gives the race composition of strata but no race-specific cost or burden.', estimate_type='modeled')
    add_meta('nea_env_energy_burden_poverty150', label='Household energy burden: energy cost as a percent of income (households below 150 percent of poverty)', subtopic='energy_burden', unit='percent_0_100', kind='share', decimals=1, direction='lower_better',
             comparableAcrossRaces=True, measureType='share', definition=d, source=SRC, vintage='LEAD 2018, 2022', race_basis='not_applicable', race_basis_note='Low-income households (income below 150 percent of poverty); no race detail.', estimate_type='modeled')
    add_meta('nea_env_energy_cost_per_household', label='Average annual household energy cost (dollars, all households)', subtopic='energy_burden', unit='usd', kind='amount', decimals=0, direction='lower_better', comparableAcrossRaces=True,
             measureType='mean', definition='Average annual electricity, gas and other-fuel cost per household (LEAD 2022 strata, household-weighted).', source=SRC, vintage='LEAD 2018, 2022', race_basis='not_applicable', race_basis_note='All households.', estimate_type='modeled')


if __name__ == '__main__':
    main()
