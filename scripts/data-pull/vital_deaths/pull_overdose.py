"""Drug overdose / drug poisoning deaths, Nebraska: state by drug type, county counts, county model-based rates, state final age-adjusted rates.

Sources (all data.cdc.gov, NCHS/NVSS, public domain U.S. government work, no race detail for Nebraska):
  xkb8-kh2a  VSRR Provisional Drug Overdose Death Counts (state, 12-month-ending counts by drug class).  Loaded: the DECEMBER 12-month-ending value = calendar-year count,
             for every year 2015-latest.  Cells with too few deaths or low data quality are suppressed by the source (null here).  quality_flag 'provisional_incomplete' when the source
             percent_complete < 100 or the reported value differs from its predicted (reporting-delay adjusted) value, else 'reported_complete' (all counts are NCHS provisional counts); the predicted value is carried as `predicted_value`.
  gb4e-yj24  VSRR Provisional County-Level Drug Overdose Death Counts (12-month-ending by county of residence).  December rows = calendar-year counts 2020-latest.
             0 is a true count of zero; 1-9 is suppressed by the NCHS rule (null, reason low_n).
  rpvx-m2md  NCHS Drug Poisoning Mortality by County 2003-2021: MODEL-BASED age-adjusted rate per 100,000 (all drug poisoning, unintentional + suicide + homicide + undetermined)
             with 95% interval; quality_flag 'modeled'.
  jx6g-fdh6 / xbxb-epbu  NCHS Drug Poisoning Mortality by State (final, age-adjusted): all races only for Nebraska (the state-by-race tables carry no Nebraska race cells).
Race: all races (the open sources publish no overdose death race detail for Nebraska; CDC WONDER by race is a manual export: see wonder/).
Writes geo_indicators_health_vital_deaths_overdose_2003_2026.json.
"""
import collections, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

SRC_VSRR = 'CDC NCHS VSRR Provisional Drug Overdose Death Counts (NVSS) via data.cdc.gov'
SRC_COUNTY = 'CDC NCHS VSRR Provisional County-Level Drug Overdose Death Counts (NVSS) via data.cdc.gov'
SRC_MODEL = 'CDC NCHS Drug Poisoning Mortality by County (model-based, NVSS) via data.cdc.gov'
SRC_STATE = 'CDC NCHS Drug Poisoning Mortality by State (NVSS) via data.cdc.gov'
FILE = 'geo_indicators_health_vital_deaths_overdose_2003_2026.json'

DRUG = {
    'Number of Drug Overdose Deaths': ('all_drugs', 'All drugs'),
    'Opioids (T40.0-T40.4,T40.6)': ('opioids', 'Opioid'),
    'Synthetic opioids, excl. methadone (T40.4)': ('synthetic_opioids', 'Synthetic opioid (mostly fentanyl)'),
    'Natural & semi-synthetic opioids (T40.2)': ('natural_semisynthetic_opioids', 'Natural and semi-synthetic opioid'),
    'Natural, semi-synthetic, & synthetic opioids, incl. methadone (T40.2-T40.4)': ('prescription_and_synthetic_opioids', 'Natural, semi-synthetic, synthetic opioid or methadone'),
    'Natural & semi-synthetic opioids, incl. methadone (T40.2, T40.3)': ('natural_semisynthetic_methadone', 'Natural, semi-synthetic opioid or methadone'),
    'Heroin (T40.1)': ('heroin', 'Heroin'),
    'Methadone (T40.3)': ('methadone', 'Methadone'),
    'Cocaine (T40.5)': ('cocaine', 'Cocaine'),
    'Psychostimulants with abuse potential (T43.6)': ('psychostimulants', 'Psychostimulant (methamphetamine and similar)'),
}
MONTH = {m: i for i, m in enumerate(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], 1)}


def main():
    rows, meta, notes = [], {}, collections.Counter()
    # ---- state by drug (VSRR provisional)
    raw = v.socrata('xkb8-kh2a', where="state='NE'")
    latest = max((int(x['year']), MONTH[x['month']]) for x in raw if x['indicator'] == 'Number of Drug Overdose Deaths' and x.get('data_value'))
    for x in raw:
        if x['indicator'] not in DRUG:
            continue
        y, m = int(x['year']), MONTH[x['month']]
        if m != 12:
            continue
        slug, dlabel = DRUG[x['indicator']]
        iid = f'nea_vital_vsrr_overdose_deaths_{slug}'
        dv = v.num(x.get('data_value')); pv = v.num(x.get('predicted_value'))
        comp = v.num(x.get('percent_complete'))
        prov = (comp is not None and comp < 100) or (dv is not None and pv is not None and abs(dv - pv) > 0.5)
        foot = x.get('footnote') or ''
        reason = 'low_data_quality' if 'low data quality' in foot else 'low_n'
        r = v.make_row(iid, f'{dlabel} overdose deaths, all intents (NCHS provisional counts)' if slug != 'all_drugs' else 'Drug overdose deaths, all intents (NCHS provisional counts)', '31', 'state', 'Nebraska', 'all', y, int(dv) if dv is not None else None, 'count',
                       'CDC-VSRR-provisional', reason=reason, footnote=foot or None, quality_flag='provisional_incomplete' if prov else 'reported_complete',
                       extra={k: val for k, val in (('predicted_value', pv), ('percent_complete', comp), ('percent_pending_investigation', v.num(x.get('percent_pending_investigation')))) if val is not None})
        rows.append(r)
        if iid not in meta:
            meta[iid] = {'label': r['indicator'], 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                         'definition': ('Number of drug overdose deaths of Nebraska residents in the calendar year (12 months ending December), ' +
                                        ('all drugs' if slug == 'all_drugs' else f'involving {dlabel.lower()} drugs (a death can involve several drugs, so drug counts overlap and do not sum to the total)') +
                                        '. CDC NCHS provisional counts: the most recent year may be incomplete and is adjusted by the predicted_value field. Cells with too few deaths are suppressed.'),
                         'source': SRC_VSRR, 'vintage': '2015-%d' % latest[0], 'subtopic': 'drug_overdose', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; no race detail is published for Nebraska.'}
    notes['state_latest_month_with_value'] = '%d-%02d' % latest

    # ---- county provisional counts (December 12-month-ending)
    cn = v.counties()
    for x in v.socrata('gb4e-yj24', where="st_abbrev='NE' AND month='12'"):
        gid = x['fips'].zfill(5)
        if gid not in cn:
            notes['county_not_in_crosswalk'] += 1; continue
        dv = v.num(x.get('provisional_drug_overdose'))
        iid = 'nea_vital_vsrr_overdose_deaths_county'
        sup = dv is None
        r = v.make_row(iid, 'Drug overdose deaths, all intents (provisional county count)', gid, 'county', cn[gid], 'all', int(x['year']), int(dv) if dv is not None else None, 'count', 'CDC-VSRR-county-provisional',
                       reason='low_n', footnote='1-9 deaths: suppressed by NCHS confidentiality standards' if sup else None, quality_flag='provisional',
                       extra={'percent_pending_investigation': v.num(x.get('percentage_of_records_pending'))} if x.get('percentage_of_records_pending') else None)
        rows.append(r)
    meta['nea_vital_vsrr_overdose_deaths_county'] = {
        'label': 'Drug overdose deaths, all intents (provisional county count)', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
        'definition': 'Provisional number of drug overdose deaths in the calendar year (12 months ending December) by county of residence, all drugs, all races. 0 is a count of zero deaths; counts of 1 to 9 are suppressed by NCHS.',
        'source': SRC_COUNTY, 'vintage': '2020-latest', 'subtopic': 'drug_overdose', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; no race detail is published.'}

    # ---- county model-based age-adjusted rates 2003-2021
    for x in v.socrata('rpvx-m2md', where="fipsstate='31'"):
        gid = x['fips']
        if gid not in cn:
            continue
        rate = v.num(x.get('model_based_death_rate'))
        pop = v.num(x.get('population'))
        r = v.make_row('nea_vital_nchs_drug_poisoning_death_rate_county', 'Drug poisoning death rate, age-adjusted (modeled)', gid, 'county', cn[gid], 'all', int(x['year']),
                       round(rate, 6) if rate is not None else None, 'rate_per_100k', 'CDC-NCHS-drug-poisoning-county-model', denominator=int(pop) if pop else None,
                       ci_low=v.num(x.get('lower95ci')), ci_high=v.num(x.get('upper95ci')), se=v.num(x.get('standard_deviation')), quality_flag='modeled')
        rows.append(r)
    meta['nea_vital_nchs_drug_poisoning_death_rate_county'] = {
        'label': 'Drug poisoning death rate, age-adjusted (modeled)', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': False,
        'definition': 'Model-based age-adjusted drug poisoning death rate per 100,000 (deaths with underlying cause X40-X44, X60-X64, X85 or Y10-Y14: unintentional, suicide, homicide and undetermined intent), by county, '
                      'with a 95% interval. Estimated with a Bayesian model that borrows strength across counties and years, so it is a modeled estimate, not a direct count. All races combined.',
        'source': SRC_MODEL, 'vintage': '2003-2021', 'subtopic': 'drug_overdose', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}

    # ---- state final age-adjusted rates (all races)
    got = {}
    for ds in ('jx6g-fdh6', 'xbxb-epbu'):
        for x in v.socrata(ds, where="state='Nebraska'"):
            sex = x.get('sex'); age = x.get('age') or x.get('age_group'); race = x.get('race_hispanic_origin') or x.get('race_and_hispanic_origin')
            if sex != 'Both Sexes' or age != 'All Ages' or race != 'All Races-All Origins':
                continue
            y = int(x['year'])
            got[y] = (x, ds)
    for y, (x, ds) in sorted(got.items()):
        aa = v.num(x.get('age_adjusted_rate')); dths = v.num(x.get('deaths')); pop = v.num(x.get('population'))
        rows.append(v.make_row('nea_vital_nchs_drug_poisoning_death_rate_state', 'Drug poisoning death rate, age-adjusted (final)', '31', 'state', 'Nebraska', 'all', y, aa, 'rate_per_100k',
                               'CDC-NCHS-drug-poisoning-state', numerator=int(dths) if dths is not None else None, denominator=int(pop) if pop else None,
                               ci_low=v.num(x.get('lower_confidence_limit_for_age_adjusted_rate')), ci_high=v.num(x.get('upper_confidence_limit_for_age_adjusted_rate')),
                               se=v.num(x.get('standard_error_age_adjusted_rate') or x.get('standard_error_for_age_adjusted_rate')), reason='api_no_estimate', quality_flag='final'))
    for y, (x, ds) in sorted(got.items()):
        dths = v.num(x.get('deaths'))
        rows.append(v.make_row('nea_vital_nchs_drug_poisoning_deaths_state', 'Drug poisoning deaths (final NCHS count)', '31', 'state', 'Nebraska', 'all', y, int(dths) if dths is not None else None, 'count', 'CDC-NCHS-drug-poisoning-state',
                               reason='api_no_estimate', quality_flag='final'))
    meta['nea_vital_nchs_drug_poisoning_deaths_state'] = {'label': 'Drug poisoning deaths (final NCHS count)', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
        'definition': 'Number of drug poisoning deaths of Nebraska residents in the calendar year (underlying cause X40-X44, X60-X64, X85, Y10-Y14: unintentional, suicide, homicide and undetermined intent), final NCHS count, all races. Fills 1999-2016, before the provisional drug-type counts begin in 2015.',
        'source': SRC_STATE, 'vintage': '1999-2016', 'subtopic': 'drug_overdose', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}
    notes['state_rate_years'] = '%s-%s' % (min(got), max(got))
    meta['nea_vital_nchs_drug_poisoning_death_rate_state'] = {
        'label': 'Drug poisoning death rate, age-adjusted (final)', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': False,
        'definition': 'Age-adjusted drug poisoning death rate per 100,000 U.S. standard population (2000), Nebraska residents, all races, with a 95% interval (deaths with underlying cause X40-X44, X60-X64, X85, Y10-Y14).',
        'source': SRC_STATE, 'vintage': '%s-%s' % (min(got), max(got)), 'subtopic': 'drug_overdose', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; the NCHS state tables carry no Nebraska race cells.'}

    n = v.write_rows(FILE, rows)
    v.merge_metadata('health_vital_deaths_overdose', meta)
    v.write_manifest('health_vital_deaths_overdose', {FILE: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': 'overdose', 'id': i, 'period': 'see notes'} for i in ('xkb8-kh2a', 'gb4e-yj24', 'rpvx-m2md', 'jx6g-fdh6', 'xbxb-epbu')], dict(notes))
    print(FILE, n, 'suppressed', sum(1 for r in rows if r['suppressed']), dict(notes), 'state rate years', min(got), max(got))


if __name__ == '__main__':
    main()
