"""Build scripts/data-pull/manifests/vital_births_indicator_metadata.json and vital_births.json from the staged output files.

Reads every public/data/geo_indicators_vital_births_*.json (written by the pull scripts of this folder) and writes the
registry metadata (one entry per indicator id: label, unit, decimals, kind, direction, comparableAcrossRaces, definition,
source, vintage, per/unitLabel, race basis, sub-topic) plus a manifest of files, row counts, years, levels, races.
Does not touch indicator_registry.json (owned by stat-datawriter, who merges these files).
"""
import collections
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_births as acs  # noqa: E402
import pull_chr_natality as chr_  # noqa: E402

UNIT = {'percent': 'percent_0_100', 'rate': 'rate', 'count': 'count'}
ACS_SRC = 'U.S. Census Bureau, American Community Survey 5-Year Estimates (tables B13002 and iterations B,C,D,E,F,G,H,I; B13004, B13008, B13010, B13012, B13014, B13015, B13016)'
ACS_RACE_NOTE = ('ACS race-iteration table: White = iteration H (alone, not Hispanic), Black..Mixed/other = iterations B-G (alone, any ethnicity), '
                 'Hispanic = iteration I; groups overlap, never sum them. Tables without iterations (age, education, poverty, labor force, '
                 'public assistance, partner, nativity) are all-race only.')
CHR_SRC = 'County Health Rankings & Roadmaps (University of Wisconsin Population Health Institute), national analytic files from NCHS natality/mortality files'
CHR_RACE_NOTE = ('CHR race groups: Black, White, Asian, AIAN, NHOPI and two-or-more are non-Hispanic; Hispanic is any race; the 2020-2024 releases '
                 'combine Asian and Pacific Islander. Race-specific cells carry value and 95% interval only (no counts).')

EXTRA = {
    'nea_births_nchs_teen_birth_rate_county_modeled': dict(kind='rate', unit='rate', decimals=1, direction='lower_better', per='per 1,000 females aged 15-19', sub='births_outcomes',
        definition='Model-based (small-area) estimate of the teen birth rate for females aged 15-19 by county and year, with a 95% interval. NCHS borrows strength across counties and years, so single-year values are smoothed, not raw counts.',
        source='CDC National Center for Health Statistics, teen birth rates by county (data.cdc.gov 3h58-x6cd); public domain', vintage='2003-2020', race='not_applicable', note='All races combined (no race detail published by county).', comparable=True, modeled=True),
    'nea_births_nchs_teen_birth_rate_state_15_19': dict(kind='rate', unit='rate', decimals=1, direction='lower_better', per='per 1,000 females aged 15-19', sub='births_outcomes',
        definition='Births per 1,000 females aged 15-19 in Nebraska, from 100% of birth certificates (final data).', source='CDC National Center for Health Statistics, U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)', vintage='1990-2019', race='not_applicable', note='All races combined.', comparable=True),
    'nea_births_nchs_teen_birth_rate_state_15_17': dict(kind='rate', unit='rate', decimals=1, direction='lower_better', per='per 1,000 females aged 15-17', sub='births_outcomes',
        definition='Births per 1,000 females aged 15-17 in Nebraska (final birth certificate data).', source='CDC National Center for Health Statistics, U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)', vintage='1990-2019', race='not_applicable', note='All races combined.', comparable=True),
    'nea_births_nchs_teen_birth_rate_state_18_19': dict(kind='rate', unit='rate', decimals=1, direction='lower_better', per='per 1,000 females aged 18-19', sub='births_outcomes',
        definition='Births per 1,000 females aged 18-19 in Nebraska (final birth certificate data).', source='CDC National Center for Health Statistics, U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)', vintage='1990-2019', race='not_applicable', note='All races combined.', comparable=True),
    'nea_births_nchs_lbw_pct_state': dict(kind='share', unit='percent', decimals=1, direction='lower_better', per='percent of live births', sub='births_outcomes',
        definition='Percent of Nebraska live births weighing under 2,500 grams (final birth certificate data, all races).', source='CDC National Center for Health Statistics, NVSS birth file via the Data Query System (data.cdc.gov ga7k-kycn)', vintage='2014-2023', race='not_applicable', note='All races combined.', comparable=True),
    'nea_births_nchs_infant_death_rate_state_race': dict(kind='rate', unit='rate', decimals=1, direction='lower_better', per='per 1,000 live births', sub='infant_outcomes',
        definition='Infant deaths per 1,000 live births by race and Hispanic origin of mother, Nebraska, three-year pooled periods (1989-1991, 2003-2005, 2007-2009, 2010-2012, 2013-2015). Archived by NCHS; 2013-2015 is the latest period published.',
        source='CDC National Center for Health Statistics, Health United States / DQS, linked birth-infant death file (data.cdc.gov pjb2-jvdr)', vintage='1989-2015', race='mixed',
        note="NCHS groups: Total; Black and White non-Hispanic; American Indian and Alaska Native and Asian or Pacific Islander (Hispanic origin as published); 'All races, Hispanic origin' = Hispanic. Groups with fewer than 20 deaths are suppressed by NCHS.", comparable=True),
    'nea_births_cdc_breastfeeding_initiation_pct': dict(kind='share', unit='percent', decimals=1, direction='higher_better', per='percent of live births', sub='maternal_infant_care',
        definition='Percent of infants who received any breast milk or colostrum between delivery and discharge, by county of the mother (NVSS birth certificates), two-year periods 2018-2019 and 2023-2024.',
        source='CDC Division of Nutrition, Physical Activity, and Obesity, county breastfeeding initiation rates (data.cdc.gov nqmd-cajs)', vintage='2018-2019, 2023-2024', race='not_applicable', note='All races combined.', comparable=True),
    'nea_births_pep_births_count': dict(kind='count', unit='count', decimals=0, direction='neutral', per='births', sub='births_fertility',
        definition='Births in the July 1 to June 30 period ending in the given year, from the Census Population Estimates Program components of change (built from NCHS birth records). Each period comes from the newest vintage that covers it (vintage 2020 for 2011-2020, vintage 2025 for 2021-2025; births are revised with each vintage). The 4/1-6/30/2010 and 4/1-6/30/2020 partial periods are not staged.',
        source='U.S. Census Bureau, Population Estimates Program, components of change (county totals files co-est2020-alldata and co-est2025-alldata)', vintage='2011-2025', race='not_applicable', note='All races combined (PEP publishes no births by race).', comparable=False),
    'nea_births_pep_crude_birth_rate': dict(kind='rate', unit='rate', decimals=1, direction='neutral', per='per 1,000 residents', sub='births_fertility',
        definition='Births per 1,000 residents in the July 1 to June 30 period (Census Population Estimates Program crude birth rate).',
        source='U.S. Census Bureau, Population Estimates Program, components of change', vintage='2011-2025', race='not_applicable', note='All races combined.', comparable=True),
}
for b, a in (('15_19', '15-19'), ('15_17', '15-17'), ('18_19', '18-19')):
    EXTRA[f'nea_births_nchs_teen_births_state_{b}'] = dict(kind='count', unit='count', decimals=0, direction='lower_better', per='births', sub='births_outcomes',
        definition=f'Number of births to females aged {a} in Nebraska (final birth certificate data).', source='CDC National Center for Health Statistics, U.S. and State Trends on Teen Births (data.cdc.gov y268-sna3)',
        vintage='1990-2019', race='not_applicable', note='All races combined.', comparable=False)
WONDER_DEF = {
    'nea_births_wonder_lbw_pct': ('Low birth weight (under 2,500 g)', 'weight'),
    'nea_births_wonder_vlbw_pct': ('Very low birth weight (under 1,500 g)', 'weight'),
    'nea_births_wonder_preterm_pct': ('Preterm birth (under 37 weeks of gestation)', 'gestation'),
    'nea_births_wonder_very_preterm_pct': ('Very preterm birth (under 32 weeks of gestation)', 'gestation'),
}
for k, (nm, kind) in WONDER_DEF.items():
    for suf, win in (('', 'single years 2016-2024'), ('_pooled', 'pooled 2016-2024')):
        EXTRA[k + suf] = dict(kind='share', unit='percent', decimals=1, direction='lower_better', per='percent of births with stated ' + ('weight' if kind == 'weight' else 'gestation'), sub='births_outcomes',
            definition=f"{nm}, percent of Nebraska resident births with a stated {'birth weight' if kind == 'weight' else 'obstetric-estimate gestational age'}, by the mother's single race, {win}. "
                       'Computed from a CDC WONDER Natality export in which cells of 1-9 births are hidden; a value is published only when the exact bounds implied by the hidden cells agree to one decimal (see bounds_low/bounds_high), otherwise the cell is suppressed.',
            source='CDC WONDER Natality 2007-2024 (NVSS birth records), manual web export; National Center for Health Statistics', vintage='2016-2024',
            race='alone_any_origin', note="Mother's single race alone; Hispanic origin is NOT excluded (a Hispanic mother is counted in her race group); groups are mutually exclusive.", comparable=True)

EXTRA['nea_births_nchs_lbw_pct_state_race_pooled'] = dict(kind='share', unit='percent', decimals=1, direction='lower_better', per='percent of live births', sub='births_outcomes',
    definition='Low birth weight live births (under 2,500 g) by race and Hispanic origin of mother, Nebraska, 3-year pooled 2008-2010 (Health, United States 2011 trend table). The only window of that table that reaches 2010.',
    source='CDC National Center for Health Statistics, Health United States 2011 trend table (data.cdc.gov m4es-3af4)', vintage='2008-2010', race='unverified',
    note='The dataset publishes footnote markers for the race groups but not their text, so whether White/Black are non-Hispanic is unverified; shown as published.', comparable=False)
PRAMS_META = {
    'late_or_no_prenatal_care_pct': ('lower_better', 'Mothers who began prenatal care after the first trimester or not at all, percent of mothers with a recent live birth.'),
    'no_prenatal_care_pct': ('lower_better', 'Mothers who received no prenatal care, percent of mothers with a recent live birth.'),
    'inadequate_prenatal_care_pct': ('lower_better', 'Mothers whose prenatal care was inadequate by the Kessner index.'),
    'adequate_prenatal_care_pct': ('higher_better', 'Mothers whose prenatal care was adequate by the Kessner index.'),
    'lbw_pct': ('lower_better', 'Infants born weighing 2,500 grams or less, from the PRAMS survey of mothers (survey estimate, not the vital-records count).'),
    'ever_breastfed_pct': ('higher_better', 'Mothers who ever breastfed or pumped breast milk for the new baby.'),
    'breastfeeding_4_weeks_pct': ('higher_better', 'Mothers still breastfeeding 4 weeks after delivery.'),
}
for k, (dr, d) in PRAMS_META.items():
    EXTRA['nea_births_prams_' + k] = dict(kind='share', unit='percent', decimals=1, direction=dr, per='percent of mothers with a recent live birth (weighted)', sub='maternal_infant_care',
        definition=d + ' Nebraska PRAMS survey, weighted percentage with 95% confidence limits, survey years 2010 and 2011 (the last years CDC published through PRAMStat on data.cdc.gov).',
        source='CDC Pregnancy Risk Assessment Monitoring System (PRAMS), PRAMStat 2010 and 2011 (data.cdc.gov xvu4-xjdb, ese6-rqpq)', vintage='2010-2011', race='nonhispanic_all',
        note="PRAMStat groups: White non-Hispanic, Black non-Hispanic, Hispanic (any race), 'Other non-Hispanic' (all other non-Hispanic races combined; stored as race_group other, label Other, row field race_basis = 'Other non-Hispanic': not the ACS some-other-race-alone group). numerator/denominator are unweighted respondent counts, not the inputs of the weighted value.",
        comparable=True, modeled=False)


def inventory():
    inv = collections.OrderedDict()
    per_file = {}
    global FILE_STATS
    FILE_STATS = {}
    files = sorted(f for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_vital_births_*.json')) if not f.endswith('_suppressed.json'))
    for f in files:
        rows = c.load_rows(os.path.basename(f))  # published file + its _suppressed.json companion
        fn = os.path.basename(f)
        per_file[fn] = len(rows)
        fs_ = FILE_STATS.setdefault(fn, {'rows': 0, 'valued': 0, 'suppressed': 0, 'reasons': collections.Counter(), 'bytes': os.path.getsize(f) + (os.path.getsize(f[:-5] + '_suppressed.json') if os.path.exists(f[:-5] + '_suppressed.json') else 0), 'by_indicator': {}})
        for r in rows:
            e = inv.setdefault(r['indicator_id'], {'label': r['indicator'], 'files': set(), 'rows': 0, 'valued': 0, 'years': set(), 'levels': set(), 'races': set()})
            e['files'].add(fn)
            e['rows'] += 1
            is_sup = bool(r.get('suppressed') or r.get('value') is None)
            e['valued'] += 0 if is_sup else 1
            fs_['rows'] += 1
            fs_['suppressed' if is_sup else 'valued'] += 1
            if is_sup:
                fs_['reasons'][str(r.get('suppression_reason', 'no value'))[:70]] += 1
            e['years'].add(r['year'])
            e['levels'].add(r['geography_level'])
            e['races'].add(r['race_group'])
    return inv, per_file


def main():
    inv, per_file = inventory()
    files = sorted(per_file)
    meta = collections.OrderedDict()
    acs_specs = {s['id']: s for s in acs.fix_direction(acs.build_specs())}
    chr_defs = {m[1]: m for m in chr_.MEASURES}
    for ind, e in inv.items():
        yrs = sorted(e['years'])
        base = {'label': e['label'], 'domain': 'health', 'subtopic': None}
        one_year = ind.startswith('nea_births_acs1_')
        if one_year:
            s = acs_specs['nea_births_acs_' + ind[len('nea_births_acs1_'):]]
        if ind in acs_specs or one_year:
            if not one_year:
                s = acs_specs[ind]
            base.update({'unit': UNIT[s['unit']], 'kind': s['kind'], 'decimals': s['decimals'], 'direction': s['direction'], 'comparableAcrossRaces': bool(s['comparable']),
                         'definition': s['definition'] + (' ACS 1-year estimate (single survey year; only the state, counties and places with 65,000 or more residents are published; no 2020 release).' if one_year else ''), 'source': ACS_SRC.replace('5-Year', '1-Year') if one_year else ACS_SRC, 'vintage': f'{yrs[0]}-{yrs[-1]} (ACS ' + ('1-year' if one_year else '5-year') + ')', 'per': s['per'], 'unitLabel': s['per'],
                         'race_basis': 'acs_iteration' if s['races'] == 'iter' else 'not_applicable',
                         'race_basis_note': ACS_RACE_NOTE if s['races'] == 'iter' else 'All races combined (the Census publishes no race iteration for this table).',
                         'subtopic': 'births_fertility', 'estimate_type': 'survey estimate with margin of error (90%)'})
        elif ind in chr_defs:
            m = chr_defs[ind]
            base.update({'unit': UNIT[m[3]], 'kind': m[4], 'decimals': 1, 'direction': m[7], 'comparableAcrossRaces': True,
                         'definition': m[2] + '. Pooled multi-year county estimate (window per release in the row field data_window; consecutive releases overlap by 5-6 years). '
                                       + "Comparability: the publisher's change log (Measure Changes 2023-2024) lists new 'two or more races' and NHOPI categories and Census population estimates as the denominator for teen births; treat releases before and after that change as a series break, and overlapping 7-year windows as non-independent.",
                         'source': CHR_SRC, 'vintage': f'releases 2010-2025 + 2026 supplement; data years {yrs[0]}-{yrs[-1]} (end of window)', 'per': m[6], 'unitLabel': m[6],
                         'race_basis': 'nonhispanic_all', 'race_basis_note': CHR_RACE_NOTE, 'subtopic': 'infant_outcomes' if 'infant' in ind else 'births_outcomes',
                         'estimate_type': 'pooled estimate with 95% interval'})
        elif ind in EXTRA:
            x = EXTRA[ind]
            base.update({'unit': UNIT[x['unit']], 'kind': x['kind'], 'decimals': x['decimals'], 'direction': x['direction'], 'comparableAcrossRaces': bool(x['comparable']),
                         'definition': x['definition'], 'source': x['source'], 'vintage': x['vintage'], 'per': x['per'], 'unitLabel': x['per'], 'race_basis': x['race'],
                         'race_basis_note': x['note'], 'subtopic': x['sub'], 'estimate_type': 'modeled estimate' if x.get('modeled') else 'reported value'})
        else:
            raise SystemExit(f'no metadata for {ind}')
        base['measureType'] = base['kind']
        base['files'] = sorted(e['files'])
        base['coverage'] = {'rows': e['rows'], 'valued_rows': e['valued'], 'years': [yrs[0], yrs[-1]], 'geography_levels': sorted(e['levels']), 'race_groups': sorted(e['races'])}
        meta[ind] = base
    md = os.path.join(c.MANIFEST_DIR, 'vital_births_indicator_metadata.json')
    c.atomic_write_text(md, json.dumps(meta, indent=1, ensure_ascii=False))
    man = {'domain': 'vital_births', 'pulled_at': c.pulled_at(), 'topic': 'Vital statistics: births, fertility, maternal and infant measures',
           'files': {f: {'rows': per_file[f]} for f in files}, 'total_rows': sum(per_file.values()), 'indicator_ids': len(meta),
           'sources': sorted({m['source'] for m in meta.values()}),
           'rerun': 'python scripts/data-pull/vital_births/pull_acs_births.py; pull_chr_natality.py; pull_nchs_births.py; ingest_wonder_natality.py (see README.md)'}
    c.atomic_write_text(os.path.join(c.MANIFEST_DIR, 'vital_births.json'), json.dumps(man, indent=1, ensure_ascii=False))
    summ = {'format': 'suppression-summary/1', 'generated': c.pulled_at(), 'standard': 'fix-reports/reliability-standard.md section 4',
            'rule': 'rows with suppressed=true have value null and suppression_reason; they are for downloads only (decided option 3) and must not be sharded; valued rows keep moe/ci/numerator/denominator when the source publishes them',
            'fields_per_file': ['rows', 'valued (shard candidates)', 'suppressed (downloads only)', 'reasons {reason: count}', 'bytes', 'bytes_if_suppressed_rows_dropped (estimate: bytes x valued/rows)'],
            'files': {fn: {'rows': v['rows'], 'valued': v['valued'], 'suppressed': v['suppressed'], 'reasons': dict(v['reasons'].most_common()), 'bytes': v['bytes'],
                           'bytes_if_suppressed_rows_dropped': int(v['bytes'] * v['valued'] / v['rows']) if v['rows'] else 0} for fn, v in sorted(FILE_STATS.items())}}
    summ['totals'] = {k: sum(v[k] for v in summ['files'].values()) for k in ('rows', 'valued', 'suppressed', 'bytes', 'bytes_if_suppressed_rows_dropped')}
    c.atomic_write_text(os.path.join(c.MANIFEST_DIR, 'vital_births_suppression_summary.json'), json.dumps(summ, indent=1, ensure_ascii=False))
    print(len(meta), 'indicators;', len(files), 'files; totals', summ['totals'])


if __name__ == '__main__':
    main()
