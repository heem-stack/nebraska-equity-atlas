"""Indicator specifications for the ACS disability tables (topic-disability-dd).

Every indicator is defined by regexes over the ACS variable LABEL (not by hard-coded variable numbers), so a renumbered
vintage cannot silently shift a cell. `num` regexes pick the numerator cells, `den` regexes the denominator cells; both are
summed (MOE by root-sum-of-squares, ACS Handbook ch. 8). All regexes are full matches against the label with the leading
'Estimate!!' removed.
Tables with a race iteration: ONLY B18101 (A-I), already published by the sibling `health_social_infra` pull
(acs5_b18101_disability*_pct); B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131 have NO race
iteration (verified against /groups.json for vintages 2012-2024), so they are published for all persons ('all').
"""
SRC = 'U.S. Census Bureau, American Community Survey 5-Year Estimates'

AGE_SETS = {
    'all': None,
    'under18': ['Under 5 years', '5 to 17 years'],
    'a18_64': ['18 to 34 years', '35 to 64 years'],
    'a65p': ['65 to 74 years', '75 years and over'],
}
AGE_TXT = {'all': '', 'under18': ', children under 18', 'a18_64': ', adults 18 to 64', 'a65p': ', adults 65 and over'}
AGE_ID = {'all': '', 'under18': '_under18', 'a18_64': '_18_64', 'a65p': '_65plus'}

# (table, key, noun phrase for label, definition phrase, universe note, which age sets exist)
TYPES = [
    ('B18102', 'hearing', 'a hearing difficulty', 'deaf or having serious difficulty hearing', 'all ages', ['all', 'under18', 'a18_64', 'a65p']),
    ('B18103', 'vision', 'a vision difficulty', 'blind or having serious difficulty seeing even with glasses', 'all ages', ['all', 'under18', 'a18_64', 'a65p']),
    ('B18104', 'cognitive', 'a cognitive difficulty', 'having serious difficulty concentrating, remembering or making decisions', 'age 5 and over', ['all', 'under18', 'a18_64', 'a65p']),
    ('B18105', 'ambulatory', 'an ambulatory difficulty', 'having serious difficulty walking or climbing stairs', 'age 5 and over', ['all', 'under18', 'a18_64', 'a65p']),
    ('B18106', 'selfcare', 'a self-care difficulty', 'having difficulty dressing or bathing', 'age 5 and over', ['all', 'under18', 'a18_64', 'a65p']),
    ('B18107', 'indepliving', 'an independent living difficulty', 'having difficulty doing errands alone such as visiting a doctor or shopping', 'age 18 and over', ['all', 'a18_64', 'a65p']),
]
# reader label stems (UNIQUE across the registry: the program-specific wording avoids PLACES/BRFSS/CRDC collisions)
TYPE_LABEL = {
    'hearing': 'hearing difficulty', 'vision': 'vision difficulty', 'cognitive': 'cognitive difficulty',
    'ambulatory': 'walking or stair-climbing (ambulatory) difficulty', 'selfcare': 'self-care difficulty',
    'indepliving': 'independent living difficulty',
}
UNIVERSE_WORD = {'B18102': 'population', 'B18103': 'population', 'B18104': 'population age 5 and over', 'B18105': 'population age 5 and over',
                 'B18106': 'population age 5 and over', 'B18107': 'population age 18 and over'}
AGE_WORD = {'all': '', 'under18': ' under 18 (ages 5-17 for the cognitive, walking and self-care tables)', 'a18_64': ' ages 18 to 64', 'a65p': ' age 65 and over'}


def _age_rx(ages):
    return '(?:' + '|'.join(a.replace('.', r'\.') for a in ages) + ')'


def build():
    """Return list of indicator specs: dicts with id, label, table, num[], den[], unit, kind, direction, ... ."""
    out = []
    for tbl, key, noun, defin, uni, agesets in TYPES:
        for ag in agesets:
            ages = AGE_SETS[ag]
            for sex in (None, 'Male', 'Female'):
                if sex and ag != 'all':
                    continue
                arx = '[^!]+' if ages is None else _age_rx(ages)
                srx = sex or '(?:Male|Female)'
                # numerator label: 'With a hearing difficulty' / 'With an independent living difficulty'
                num = [rf'Total:!!{srx}:!!{arx}:!!With {noun}']
                den = [rf'Total:!!{srx}:!!{arx}:']
                sid = {None: '', 'Male': '_male', 'Female': '_female'}[sex]
                iid = f'acs5_{tbl.lower()}_{key}{AGE_ID[ag] if not sex else ""}{sid}_pct'
                who = {None: '', 'Male': ', men and boys', 'Female': ', women and girls'}[sex]
                if ag == 'all' and not sex:
                    label = f'People with a {TYPE_LABEL[key]} (ACS, share of {UNIVERSE_WORD[tbl]})'
                else:
                    label = f'People with a {TYPE_LABEL[key]} (ACS, share of {UNIVERSE_WORD[tbl]}{AGE_TXT[ag]}{who})'
                    # keep label readable: e.g. 'People with a hearing difficulty (ACS, share of population, adults 65 and over)'
                out.append(dict(id=iid, table=tbl, label=label, num=num, den=den, unit='percent', domain='health',
                                direction='lower_better', kind='share', measureType='share', decimals=1, sub='disability_type',
                                universe=uni, age=ag, sex=sex,
                                definition=(f'Percent of the {UNIVERSE_WORD[tbl]}{AGE_WORD[ag]}{(" (" + sex.lower() + "s only)") if sex else ""} in the civilian noninstitutionalized population who report {defin} '
                                            f'(ACS table {tbl}, all races combined; the ACS publishes no race breakdown of this table). Universe: {uni}.')))
    # number of disabilities C18108 (age sets are the table's own three bands)
    for ag, seg in (('under18', 'Under 18 years'), ('a18_64', '18 to 64 years'), ('a65p', '65 years and over')):
        for k, phr, lab in (('one', 'With one type of disability', 'exactly one type of disability'),
                            ('two_plus', 'With two or more types of disability', 'two or more types of disability')):
            out.append(dict(id=f'acs5_c18108_{k}_disabilities{AGE_ID[ag]}_pct', table='C18108',
                            label=f'People with {lab} (ACS, share of population{AGE_TXT[ag]})',
                            num=[rf'Total:!!{seg}:!!{phr}'], den=[rf'Total:!!{seg}:'], unit='percent', domain='health', direction='lower_better',
                            kind='share', measureType='share', decimals=1, sub='disability_type', universe='civilian noninstitutionalized population',
                            age=ag, sex=None,
                            definition=f'Percent of the {seg.lower().replace("under 18 years", "population under 18")} in the civilian noninstitutionalized population with {lab} among the six ACS disability types (ACS table C18108, all races combined).'))
    out.append(dict(id='acs5_c18108_two_plus_disabilities_pct', table='C18108',
                    label='People with two or more types of disability (ACS, share of population, all ages)',
                    num=[r'Total:!!(?:Under 18 years|18 to 64 years|65 years and over):!!With two or more types of disability'],
                    den=[r'Total:!!(?:Under 18 years|18 to 64 years|65 years and over):'], unit='percent', domain='health', direction='lower_better',
                    kind='share', measureType='share', decimals=1, sub='disability_type', universe='civilian noninstitutionalized population', age='all', sex=None,
                    definition='Percent of the civilian noninstitutionalized population (all ages) with two or more of the six ACS disability types (ACS table C18108, all races combined).'))
    out.append(dict(id='acs5_c18108_one_disability_pct', table='C18108',
                    label='People with exactly one type of disability (ACS, share of population, all ages)',
                    num=[r'Total:!!(?:Under 18 years|18 to 64 years|65 years and over):!!With one type of disability'],
                    den=[r'Total:!!(?:Under 18 years|18 to 64 years|65 years and over):'], unit='percent', domain='health', direction='lower_better',
                    kind='share', measureType='share', decimals=1, sub='disability_type', universe='civilian noninstitutionalized population', age='all', sex=None,
                    definition='Percent of the civilian noninstitutionalized population (all ages) with exactly one of the six ACS disability types (ACS table C18108, all races combined).'))
    # employment C18120 (civilian noninstitutionalized population age 16 and over)
    L = 'Total:!!'
    emp_w, une_w = L + 'In the labor force:!!Employed:!!With a disability', L + 'In the labor force:!!Unemployed:!!With a disability'
    emp_n, une_n = L + 'In the labor force:!!Employed:!!No disability', L + 'In the labor force:!!Unemployed:!!No disability'
    nil_w, nil_n = L + 'Not in labor force:!!With a disability', L + 'Not in labor force:!!No disability'
    for grp, E, U, N, gl in (('with', emp_w, une_w, nil_w, 'with a disability'), ('without', emp_n, une_n, nil_n, 'without a disability')):
        out.append(dict(id=f'acs5_c18120_employment_ratio_{grp}_disability_pct', table='C18120',
                        label=f'Employment-population ratio, people {gl} (ACS, age 16 and over)',
                        num=[E], den=[E, U, N], unit='percent', domain='economics', direction='higher_better', kind='share', measureType='share',
                        decimals=1, sub='disability_employment', universe='civilian noninstitutionalized population age 16 and over', age='all', sex=None,
                        definition=f'Percent of civilian noninstitutionalized people age 16 and over {gl} who are employed (ACS table C18120, all races combined).'))
        out.append(dict(id=f'acs5_c18120_unemployment_rate_{grp}_disability_pct', table='C18120',
                        label=f'Unemployment rate, people {gl} (ACS, age 16 and over)',
                        num=[U], den=[E, U], unit='percent', domain='economics', direction='lower_better', kind='rate', measureType='rate',
                        decimals=1, sub='disability_employment', universe='civilian labor force age 16 and over', age='all', sex=None,
                        definition=f'Percent of the civilian labor force age 16 and over {gl} who are unemployed (ACS table C18120, all races combined).'))
        out.append(dict(id=f'acs5_c18120_labor_force_participation_{grp}_disability_pct', table='C18120',
                        label=f'Labor force participation rate, people {gl} (ACS, age 16 and over)',
                        num=[E, U], den=[E, U, N], unit='percent', domain='economics', direction='higher_better', kind='share', measureType='share',
                        decimals=1, sub='disability_employment', universe='civilian noninstitutionalized population age 16 and over', age='all', sex=None,
                        definition=f'Percent of civilian noninstitutionalized people age 16 and over {gl} who are in the labor force (employed or unemployed) (ACS table C18120, all races combined).'))
    # work experience C18121 (age 16 and over)
    for grp, gl, suffix in (('with', 'with a disability', 'With a disability'), ('without', 'without a disability', 'No disability')):
        out.append(dict(id=f'acs5_c18121_worked_full_time_year_round_{grp}_disability_pct', table='C18121',
                        label=f'Worked full time, year round in the past 12 months, people {gl} (ACS, age 16 and over)',
                        num=[L + 'Worked full-time, year round:!!' + suffix],
                        den=[L + 'Worked full-time, year round:!!' + suffix, L + 'Worked less than full-time, year round:!!' + suffix, L + 'Did not work:!!' + suffix],
                        unit='percent', domain='economics', direction='higher_better', kind='share', measureType='share', decimals=1, sub='disability_employment',
                        universe='civilian noninstitutionalized population age 16 and over', age='all', sex=None,
                        definition=f'Percent of civilian noninstitutionalized people age 16 and over {gl} who worked full time, year round in the past 12 months (ACS table C18121, all races combined).'))
        out.append(dict(id=f'acs5_c18121_did_not_work_{grp}_disability_pct', table='C18121',
                        label=f'Did not work in the past 12 months, people {gl} (ACS, age 16 and over)',
                        num=[L + 'Did not work:!!' + suffix],
                        den=[L + 'Worked full-time, year round:!!' + suffix, L + 'Worked less than full-time, year round:!!' + suffix, L + 'Did not work:!!' + suffix],
                        unit='percent', domain='economics', direction='lower_better', kind='share', measureType='share', decimals=1, sub='disability_employment',
                        universe='civilian noninstitutionalized population age 16 and over', age='all', sex=None,
                        definition=f'Percent of civilian noninstitutionalized people age 16 and over {gl} who did not work at all in the past 12 months (ACS table C18121, all races combined).'))
    # poverty C18130
    for ag, seg in (('under18', 'Under 18 years'), ('a18_64', '18 to 64 years'), ('a65p', '65 years and over'), ('all', None)):
        for grp, gl, wd in (('with', 'with a disability', 'With a disability:'), ('without', 'without a disability', 'No disability:')):
            sgx = '(?:Under 18 years|18 to 64 years|65 years and over)' if seg is None else seg
            out.append(dict(id=f'acs5_c18130_poverty_{grp}_disability{AGE_ID[ag]}_pct', table='C18130',
                            label=f'Poverty rate, people {gl} (ACS{(", " + AGE_TXT[ag][2:]) if ag != "all" else ", all ages"})',
                            num=[rf'Total:!!{sgx}:!!{wd}!!Income in the past 12-months below poverty level'],
                            den=[rf'Total:!!{sgx}:!!{wd}'], unit='percent', domain='economics', direction='lower_better', kind='share', measureType='share',
                            decimals=1, sub='disability_poverty', universe='population for whom poverty status is determined', age=ag, sex=None,
                            definition=f'Percent of people for whom poverty status is determined{AGE_WORD[ag] if ag != "under18" else " under 18"}, {gl}, whose income in the past 12 months was below the federal poverty level (ACS table C18130, all races combined).'))
    # income-to-poverty ratio C18131
    bands_lt2 = ['Under .50', '.50 to .99', '1.00 to 1.49', '1.50 to 1.99']
    allb = bands_lt2 + ['2.00 and over']
    for grp, gl, suf in (('with', 'with a disability', 'With a disability'), ('without', 'without a disability', 'No disability')):
        out.append(dict(id=f'acs5_c18131_below_200pct_poverty_{grp}_disability_pct', table='C18131',
                        label=f'Income below 200 percent of the poverty level, people {gl} (ACS)',
                        num=[f'Total:!!{b}:!!{suf}' for b in bands_lt2], den=[f'Total:!!{b}:!!{suf}' for b in allb], unit='percent', domain='economics',
                        direction='lower_better', kind='share', measureType='share', decimals=1, sub='disability_poverty',
                        universe='population for whom poverty status is determined', age='all', sex=None,
                        definition=f'Percent of people for whom poverty status is determined, {gl}, with family income below twice the federal poverty level (ratio of income to poverty under 2.00) (ACS table C18131, all races combined).'))
        out.append(dict(id=f'acs5_c18131_deep_poverty_{grp}_disability_pct', table='C18131',
                        label=f'Income below 50 percent of the poverty level (deep poverty), people {gl} (ACS)',
                        num=[f'Total:!!Under .50:!!{suf}'], den=[f'Total:!!{b}:!!{suf}' for b in allb], unit='percent', domain='economics',
                        direction='lower_better', kind='share', measureType='share', decimals=1, sub='disability_poverty',
                        universe='population for whom poverty status is determined', age='all', sex=None,
                        definition=f'Percent of people for whom poverty status is determined, {gl}, with family income below half the federal poverty level (ratio under 0.50) (ACS table C18131, all races combined).'))
    # health insurance B18135
    for ag, seg, aw in (('under18', 'Under 19 years', 'under 19'), ('a18_64', '19 to 64 years', 'ages 19 to 64'), ('a65p', '65 years and over', 'age 65 and over')):
        for grp, gl, wd in (('with', 'with a disability', 'With a disability:'), ('without', 'without a disability', 'No disability:')):
            base = rf'Total:!!{seg}:!!{wd}'
            for key, lab, num, direction in (
                ('uninsured', 'Uninsured', [base + '!!No health insurance coverage'], 'lower_better'),
                ('public_coverage', 'Covered by public health coverage', [base + '!!With health insurance coverage:!!With public health coverage'], 'neutral'),
                ('private_coverage', 'Covered by private health insurance', [base + '!!With health insurance coverage:!!With private health insurance coverage'], 'neutral'),
            ):
                idsuf = {'under18': '_under19', 'a18_64': '_19_64', 'a65p': '_65plus'}[ag]
                out.append(dict(id=f'acs5_b18135_{key}_{grp}_disability{idsuf}_pct', table='B18135',
                                label=f'{lab}, people {gl} (ACS, {aw})', num=num, den=[base], unit='percent', domain='health_insurance', direction=direction,
                                kind='share', measureType='share' if direction != 'neutral' else 'descriptive', decimals=1, sub='disability_insurance',
                                universe='civilian noninstitutionalized population', age=ag, sex=None,
                                definition=f'Percent of civilian noninstitutionalized people {aw}, {gl}, who are {lab.lower().replace("covered by ", "covered by ")} (ACS table B18135, all races combined). Private and public coverage overlap for people with both, so the two shares can add to more than the insured share.' if key != 'uninsured' else
                                           f'Percent of civilian noninstitutionalized people {aw}, {gl}, with no health insurance coverage (ACS table B18135, all races combined).'))
    # median earnings B18140 (no denominator: a median)
    for key, lab, rx, sx in (('with_disability', 'with a disability', 'Total:!!With a disability:', 'With a disability'),
                             ('without_disability', 'without a disability', 'Total:!!No disability:', 'No disability')):
        for sex, sl, srx in (('all', 'all workers', rx), ('male', 'men', rx + '!!Male'), ('female', 'women', rx + '!!Female')):
            out.append(dict(id=f'acs5_b18140_median_earnings_{key}' + ('' if sex == 'all' else f'_{sex}'), table='B18140',
                            label=f'Median earnings in the past 12 months, people {lab}' + ('' if sex == 'all' else f', {sl}') + ' (ACS, 16 and over with earnings)',
                            num=[srx], den=None, median=True, unit='usd', domain='economics', direction='higher_better', kind='amount', measureType='median',
                            decimals=0, sub='disability_employment', universe='civilian noninstitutionalized population age 16 and over with earnings', age='all',
                            sex=None if sex == 'all' else sex,
                            definition=f'Median earnings in the past 12 months (inflation-adjusted dollars of the survey year) of civilian noninstitutionalized people age 16 and over with earnings, {lab}' + ('' if sex == 'all' else f', {sl} only') + ' (ACS table B18140, all races combined).'))
    return out


if __name__ == '__main__':
    s = build()
    print(len(s))
    labs = [x['label'].lower() for x in s]
    ids = [x['id'] for x in s]
    assert len(set(labs)) == len(labs), [l for l in labs if labs.count(l) > 1][:5]
    assert len(set(ids)) == len(ids)
    for x in s[:8] + s[-8:]:
        print(x['id'], '|', x['label'])
