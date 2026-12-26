"""NCHS / CDC / Census PEP natality series for Nebraska (state and county, all births).

Sources (all public, no key except the Census key used in-process for PEP):
  data.cdc.gov 3h58-x6cd   NCHS teen birth rates 15-19 by county, 2003-2020 (model-based small-area estimates, 95% CI)
  data.cdc.gov y268-sna3   NCHS U.S. and State Trends on Teen Births 1990-2019 (state; 100% of birth certificates)
  data.cdc.gov ga7k-kycn   NCHS DQS low birthweight live births by state 2014-2023 (percent of live births)
  data.cdc.gov pjb2-jvdr   NCHS DQS infant mortality by race/Hispanic origin of mother and state, 3-year pooled 1989-2015
                           (archived by NCHS; the latest published pooled period is 2013-2015)
  data.cdc.gov nqmd-cajs   CDC DNPAO county breastfeeding initiation (NVSS birth certificates), periods 2018-2019, 2023-2024
  Census PEP county totals files co-est2020 (2011-2020) and co-est2025 (2021-2025), births and crude birth rate
Output: public/data/geo_indicators_vital_births_nchs_statecounty.json
"""
import collections
import csv
import io
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

SOC = 'https://data.cdc.gov/resource/'


def soc(dataset, where, order=None, limit=50000):
    q = {'$where': where, '$limit': str(limit)}
    if order:
        q['$order'] = order
    return c.http_json(SOC + dataset + '.json?' + urllib.parse.urlencode(q))


def f(v):
    try:
        return None if v in (None, '') else float(v)
    except ValueError:
        return None


def row(ind, label, unit, gid, level, name, year, value, *, race='all', rlab='All', moe=None, lo=None, hi=None, num=None, den=None,
        source, window=None, sup=False, reason=None, extra=None):
    r = {'indicator_id': ind, 'indicator': label, 'domain': 'health', 'geography_id': gid, 'geography_level': level, 'geography_name': name,
         'race_group': race, 'raceth_label': rlab, 'value': None if sup else value, 'unit': unit, 'year': year, 'moe': moe,
         'numerator': None if num is None else int(round(num)), 'denominator': None if den is None else int(round(den)),
         'suppressed': bool(sup), 'source': source}
    if window:
        r['data_window'] = window
    if lo is not None:
        r['ci_low'] = lo
    if hi is not None:
        r['ci_high'] = hi
    if moe is not None:
        r['moe_level'] = 0.95
    if sup:
        r['suppression_reason'] = reason or 'source_suppressed'
    if extra:
        r.update(extra)
    return r


def teen_county(rows, ledger):
    d = soc('3h58-x6cd', "state='Nebraska'", order='year')
    n = 0
    for x in d:
        fips = x['combined_fips_code'].zfill(5)
        v, lo, hi = f(x['birth_rate']), f(x['lower_confidence_limit']), f(x['upper_confidence_limit'])
        if v is None:
            continue
        moe = None if lo is None or hi is None else round((hi - lo) / 2, 3)
        rows.append(row('nea_births_nchs_teen_birth_rate_county_modeled', 'Teen birth rate, females aged 15-19, model-based county estimate (births per 1,000)', 'rate',
                        fips, 'county', c.county_name(fips), int(x['year']), v, moe=moe, lo=lo, hi=hi, source='NCHS teen birth rates by county (data.cdc.gov 3h58-x6cd)',
                        extra={'estimate_type': 'modeled'}))
        n += 1
    ledger.append({'series': 'teen_birth_rate_county_modeled', 'cells': n, 'years': '2003-2020'})


def teen_state(rows, ledger):
    d = soc('y268-sna3', "state='Nebraska'", order='year')
    bands = {'15-19 years': '15_19', '15-17 years': '15_17', '18-19 years': '18_19'}
    n = 0
    for x in d:
        b = bands[x['age_years']]
        yr = int(x['year'])
        rate, births = f(x['state_rate']), f(x['state_births'])
        a = b.replace('_', '-')
        rows.append(row(f'nea_births_nchs_teen_birth_rate_state_{b}', f'Teen birth rate, females aged {a}, Nebraska (births per 1,000)', 'rate', '31', 'state', 'Nebraska',
                        yr, rate, num=births, source='NCHS U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)'))
        rows.append(row(f'nea_births_nchs_teen_births_state_{b}', f'Births to females aged {a}, Nebraska (count)', 'count', '31', 'state', 'Nebraska',
                        yr, births, num=births, source='NCHS U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)'))
        n += 2
    ledger.append({'series': 'teen_births_state', 'cells': n, 'years': '1990-2019'})


def lbw_state(rows, ledger):
    d = soc('ga7k-kycn', "state_fips='31'")
    n = 0
    for x in d:
        v = f(x.get('estimate'))
        if v is None:
            continue
        rows.append(row('nea_births_nchs_lbw_pct_state', 'Low birth weight live births, Nebraska (% of live births)', 'percent', '31', 'state', 'Nebraska',
                        int(x['time_period']), v, source='NCHS DQS NVSS low birthweight live births by state (data.cdc.gov ga7k-kycn)'))
        n += 1
    ledger.append({'series': 'lbw_state_allrace', 'cells': n, 'years': '2014-2023'})


def infant_state(rows, ledger):
    d = soc('pjb2-jvdr', "state_fips='31'")
    m = {'Total': ('all', 'All'), 'All races, Hispanic origin': ('hispanic', 'Latino'), 'American Indian and Alaska Native': ('aian', 'Native American'),
         'Asian or Pacific Islander': ('asian', 'Asian American'), 'Black, non-Hispanic': ('black', 'Black'), 'White, non-Hispanic': ('white', 'White')}
    n = s = 0
    for x in d:
        slug, lab = m[x['subtopic']]
        win = x['time_period']
        end = int(win.split('-')[1])
        v = f(x.get('estimate'))
        sup = v is None
        rows.append(row('nea_births_nchs_infant_death_rate_state_race', 'Infant deaths per 1,000 live births by race and Hispanic origin of mother, Nebraska (3-year pooled)', 'rate',
                        '31', 'state', 'Nebraska', end, v, race=slug, rlab=lab, window=win, sup=sup, reason='source_suppressed (NCHS flag *: relative standard error 30% or more or fewer than 20 deaths)',
                        source='NCHS DQS / Health, United States, infant mortality by state (data.cdc.gov pjb2-jvdr, archived)',
                        extra={'race_basis': x['subtopic']}))
        n += 1
        s += sup
    ledger.append({'series': 'infant_mortality_state_race_pooled', 'cells': n, 'suppressed': s, 'years': '1989-1991 .. 2013-2015'})


def lbw_state_race_hus(rows, ledger):
    """Health, United States 2011 trend table: low birth weight by race/Hispanic origin of mother and state, 3-year pooled; only the window that
    reaches 2010 (2008-2010) is staged. The dataset publishes the race footnote markers (re_flag) but not their text, so the race basis is unverified."""
    d = soc('m4es-3af4', "state='Nebraska'")
    m = {'All races': ('all', 'All'), 'American Indian or Alaska Native': ('aian', 'Native American'), 'Hispanic or Latina': ('hispanic', 'Latino'),
         'Black or African American': ('black', 'Black'), 'Asian or Pacific Islander': ('asian', 'Asian American'), 'White': ('white', 'White')}
    n = 0
    for x in d:
        slug, lab = m[x['race_ethnicity']]
        v = f(x.get('_2008_2010'))
        if v is None:
            continue
        rows.append(row('nea_births_nchs_lbw_pct_state_race_pooled', 'Low birth weight live births by race and Hispanic origin of mother, Nebraska (% of live births, 3-year pooled)', 'percent',
                        '31', 'state', 'Nebraska', 2010, v, race=slug, rlab=lab, window='2008-2010', source='NCHS Health, United States 2011 trend table, low birthweight by race and state (data.cdc.gov m4es-3af4)',
                        extra={'race_basis': 'unverified: dataset publishes footnote markers only (re_flag=%s)' % x.get('re_flag', 'none')}))
        n += 1
    ledger.append({'series': 'lbw_state_race_pooled_2008_2010', 'cells': n, 'years': '2008-2010 (other windows end before 2010 and are not staged)'})


def breastfeeding(rows, ledger):
    d = soc('nqmd-cajs', "stateabbr='NE'")
    n = s = top = 0
    for x in d:
        fips = x['locationid'].zfill(5)
        raw = (x.get('data_value') or '').strip()
        win = f"{x['yearstart']}-{x['yearend']}"
        extra = None
        if raw.startswith('>='):  # source top-codes the value to protect privacy ('Prevalence shown as >=90%')
            v, extra, top = None, {'value_floor': float(raw[2:])}, top + 1
            reason = 'top-coded by source: ' + x.get('data_value_footnote', 'shown as ' + raw)
        else:
            v = f(raw)
            reason = ('source_suppressed: ' + x.get('data_value_footnote', 'small numbers')) if v is None else None
        sup = v is None
        rows.append(row('nea_births_cdc_breastfeeding_initiation_pct', 'Infants who initiated breastfeeding, by county of mother (% of live births)', 'percent', fips, 'county',
                        c.county_name(fips), int(x['yearend']), v, den=f(x.get('totalpopulation')), window=win, sup=sup, reason=reason, extra=extra,
                        source='CDC DNPAO county breastfeeding initiation, NVSS birth certificates (data.cdc.gov nqmd-cajs)'))
        n += 1
        s += sup
    ledger.append({'series': 'breastfeeding_initiation_county', 'cells': n, 'suppressed': s, 'top_coded_ge90': top, 'years': '2018-2019, 2023-2024'})


PEP_FILES = [  # (url, years taken from it, vintage label): the LATEST vintage that covers each July-1-to-June-30 period
    ('https://www2.census.gov/programs-surveys/popest/datasets/2010-2020/counties/totals/co-est2020-alldata.csv', range(2011, 2021), 'vintage 2020'),
    ('https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv', range(2021, 2026), 'vintage 2025'),
]


def pep(rows, ledger):
    """Births (count) and crude birth rate, state and 93 counties. PEP births are revised with every vintage (85 of 93 counties differ
    between the 2019 and 2020 vintages), so each period comes from the newest vintage that covers it. BIRTHS2010 (vintage 2020) and BIRTHS2020
    (vintage 2025) cover 4/1-6/30 only and are not staged."""
    nb = 0
    for url, years, vint in PEP_FILES:
        rd = list(csv.DictReader(io.StringIO(c.http_bytes(url).decode('latin-1'))))
        for r in rd:
            if r['STATE'] != '31':
                continue
            level = 'state' if r['COUNTY'] == '000' else 'county'
            gid = '31' if level == 'state' else '31' + r['COUNTY']
            name = c.county_name(gid)
            for yr in years:
                b, rb = f(r.get(f'BIRTHS{yr}')), f(r.get(f'RBIRTH{yr}'))
                win = f'7/1/{yr - 1} to 6/30/{yr}'
                src = f'Census Population Estimates Program, components of change ({vint})'
                rows.append(row('nea_births_pep_births_count', 'Births (Census Population Estimates, July 1 to June 30 period)', 'count', gid, level, name, yr, b, num=b,
                                window=win, source=src, extra={'pep_vintage': vint}))
                rows.append(row('nea_births_pep_crude_birth_rate', 'Crude birth rate (births per 1,000 residents, Census Population Estimates)', 'rate', gid, level, name, yr, rb,
                                window=win, source=src, extra={'pep_vintage': vint}))
                nb += 2
    ledger.append({'series': 'pep_births_and_crude_birth_rate', 'cells': nb, 'years': '2011-2025',
                   'note': 'July 1-June 30 periods ending 2011..2025, newest vintage per period; the 4/1-6/30/2010 and 4/1-6/30/2020 partial periods are not staged'})


def main():
    rows, ledger = [], []
    for fn in (teen_county, teen_state, lbw_state, lbw_state_race_hus, infant_state, breastfeeding, pep):
        fn(rows, ledger)
        print(fn.__name__, len(rows), flush=True)
    rows = [r for r in rows if r['value'] is not None or r['suppressed']]
    out = os.path.join(c.OUT, 'geo_indicators_vital_births_nchs_statecounty.json')
    c.atomic_write_text(out, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'nchs_summary.json'), {'pulled_at': c.pulled_at(), 'rows': len(rows), 'ledger': ledger})
    print('wrote', out, len(rows))


if __name__ == '__main__':
    main()
