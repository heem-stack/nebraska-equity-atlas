"""HRSA shortage-area designations (HPSA primary care / dental / mental health; MUA/P) by county and state, plus DERIVED race-specific exposure:
the share of each racial group's residents (ACS 5-year race populations) who live in a county that is wholly, or partly, designated.
HPSA/MUA data have no race; the race dimension comes only from the population denominators and is labelled derived."""
import json, os, sys, collections, math
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *

STEM = 'geo_indicators_providers_ems_shortage_areas_2026'
SRC = 'HRSA Data Warehouse, Health Professional Shortage Area and Medically Underserved Area/Population designations (snapshot 2026-12-23)'
DISC = {'pc': ('Primary care', 'hpsa_pc'), 'dh': ('Dental health', 'hpsa_dh'), 'mh': ('Mental health', 'hpsa_mh')}
ACTIVE = ('Designated', 'Proposed For Withdrawal')


def defs():
    for d, (nm, _) in DISC.items():
        define(f'nea_prov_hpsa_{d}_designations_count', f'{nm} shortage area designations in the county (count)', 'count', 'count', 0, 'lower_better',
               f'Active HRSA {nm.lower()} Health Professional Shortage Area (HPSA) designations (status Designated or Proposed for Withdrawal) whose geography, population group or facility is in the county. '
               'A county can hold several designations (a geographic area, a low-income population group, a facility). State totals count each designation once. NOT ADDITIVE: a designation that covers several counties (a mental health catchment area, a regional or facility designation) is counted in every county it covers, so the 93 county values sum to more than the state value.', SRC, '2026-12-23', 'shortage_areas', measure_type='count', estimate_type='administrative designation')
        define(f'nea_prov_hpsa_{d}_whole_county', f'Entire county is a geographic {nm.lower()} shortage area (1 = yes)', 'count', 'count', 0, 'lower_better',
               f'1 when an active geographic {nm.lower()} HPSA designation covers the whole county (HRSA component type single county), otherwise 0. Partial-county and population-group designations do not set this flag.',
               SRC, '2026-12-23', 'shortage_areas', measure_type='descriptive', estimate_type='administrative designation')
        define(f'nea_prov_hpsa_{d}_max_score', f'Highest {nm.lower()} HPSA score in the county', 'index', 'score', 0, 'lower_better',
               f'Highest HRSA HPSA score (0-25 for primary care and mental health, 0-26 for dental; higher means greater priority/need) among the active {nm.lower()} designations in the county. Absent when the county has none.',
               SRC, '2026-12-23', 'shortage_areas', measure_type='index', estimate_type='administrative designation')
        define(f'nea_prov_hpsa_{d}_shortage_fte', f'Additional {nm.lower()} practitioners (FTE) needed to remove the designations (statewide sum)', 'index', 'amount', 1, 'lower_better',
               f'Sum of the HRSA "HPSA Shortage" field (full-time-equivalent practitioners needed) over all active {nm.lower()} designations in Nebraska, the way HRSA summarises shortage; the value is fractional (FTE), and designations can overlap, so this is HRSA-style, not a count of unique practitioners.',
               SRC, '2026-12-23', 'shortage_areas', per='FTE practitioners', measure_type='total', estimate_type='administrative designation')
        for race in RACES:
            r_lab = '' if race[0] == 'all' else ''
        define(f'nea_prov_hpsa_{d}_whole_county_residents_share', f'Share of residents living in a county that is entirely a geographic {nm.lower()} shortage area (derived, by race)', 'percent_0_100', 'share', 1, 'lower_better',
               f'DERIVED. Residents of the racial group who live in a county whose whole area is an active geographic {nm.lower()} HPSA, divided by all residents of the group in Nebraska (ACS 5-year 2020-2024 race populations B01001B-I and B01003, summed over counties). '
               'The designation is a property of the county, not of the group: this measures how many residents of each group live in such counties and is a lower bound (partly designated counties are excluded). Racial groups overlap; never sum them.',
               SRC + '; race populations from the U.S. Census Bureau', '2026-12-23 designations; 2020-2024 population', 'shortage_areas', race_basis='acs_iteration',
               race_note='Group populations from ACS race-iteration tables: White = alone, not Hispanic; Black, Asian, Native American, Pacific Islander, Mixed/other (two or more), Other = alone, any ethnicity; Latino = any race. Groups overlap, never sum them.',
               comparable=True, measure_type='share', estimate_type='derived share with margin of error from aggregated ACS estimates')
        define(f'nea_prov_hpsa_{d}_any_designation_residents_share', f'Share of residents living in a county with any {nm.lower()} shortage area designation (derived, by race)', 'percent_0_100', 'share', 1, 'lower_better',
               f'DERIVED. Residents of the racial group who live in a county with at least one active {nm.lower()} HPSA designation (geographic, population group or facility), divided by all residents of the group in Nebraska. '
               'An upper bound on residents inside a designated area (designations often cover only part of a county).', SRC + '; race populations from the U.S. Census Bureau', '2026-12-23 designations; 2020-2024 population', 'shortage_areas',
               race_basis='acs_iteration', race_note='Group populations from ACS race-iteration tables (see the whole-county measure). Groups overlap, never sum them.', comparable=True, measure_type='share', estimate_type='derived share with margin of error from aggregated ACS estimates')
    define('nea_prov_mua_designations_count', 'Medically underserved area or population designations in the county (count)', 'count', 'count', 0, 'lower_better',
           'Active HRSA Medically Underserved Area/Population (MUA/P) designations (status Designated; MUA, MUP and governor\'s exceptions) whose component geography (county, county subdivision or census tract) is in the county. NOT ADDITIVE: a designation that covers several counties is counted in each of them, while the state value counts each designation once.', SRC, '2026-12-23', 'shortage_areas', measure_type='count', estimate_type='administrative designation')
    define('nea_prov_mua_whole_county', 'Entire county is a medically underserved area (1 = yes)', 'count', 'count', 0, 'lower_better',
           '1 when an active MUA or MUP designation (or governor\'s exception) has the whole county as its component (single county), otherwise 0.', SRC, '2026-12-23', 'shortage_areas', measure_type='descriptive', estimate_type='administrative designation')
    define('nea_prov_mua_lowest_imu_score', 'Lowest Index of Medical Underservice score among the county\'s designations', 'index', 'score', 1, 'lower_better',
           'Lowest HRSA Index of Medical Underservice (IMU, 0-100; 62.0 or below qualifies a place as medically underserved; lower means more underserved) among the county\'s active MUA/P designations. Absent when the county has none or when the designation (for example a governor\'s exception) carries no score.', SRC, '2026-12-23', 'shortage_areas', measure_type='index', estimate_type='administrative designation')


def build(G):
    defs()
    h = json.load(open(os.path.join(c.STAGE, 'hrsa_ne.json'), encoding='utf-8'))
    S = G.S
    out = {}
    summary = {}
    for d, (nm, key) in DISC.items():
        act = [r for r in h[key] if r['HPSA Status'] in ACTIVE]
        by_cty = collections.defaultdict(set); whole = set(); score = {}
        ids = set()
        for r in act:
            cty = r['Common State County FIPS Code']
            if cty not in S['county']:
                continue
            by_cty[cty].add(r['HPSA ID']); ids.add(r['HPSA ID'])
            if r['HPSA Type Code'] == 'Hpsa Geo' and r['HPSA Component Type Code'] == 'SCTY':
                whole.add(cty)
            try:
                sc = int(r['HPSA Score'])
                score[cty] = max(score.get(cty, -1), sc)
            except ValueError:
                pass
        # state totals: unique designations
        uniq = {}
        for r in act:
            uniq[r['HPSA ID']] = r
        shortage = sum(float(r['HPSA Shortage'] or 0) for r in uniq.values())
        for cty in G.ids['county']:
            emit(STEM, f'nea_prov_hpsa_{d}_designations_count', cty, 'county', G.name['county'][cty], len(by_cty.get(cty, ())))
            emit(STEM, f'nea_prov_hpsa_{d}_whole_county', cty, 'county', G.name['county'][cty], 1 if cty in whole else 0)
            if cty in score:
                emit(STEM, f'nea_prov_hpsa_{d}_max_score', cty, 'county', G.name['county'][cty], score[cty])
        emit(STEM, f'nea_prov_hpsa_{d}_designations_count', '31', 'state', 'Nebraska', len(uniq))
        emit(STEM, f'nea_prov_hpsa_{d}_shortage_fte', '31', 'state', 'Nebraska', round(shortage, 4))
        # derived exposure by race (state)
        for slug, lab in RACES:
            tot = [G.pop_of('county', c3, slug) for c3 in G.ids['county']]
            den = sum(e for e, m in tot if e is not None)
            den_m = math.sqrt(sum((m or 0) ** 2 for e, m in tot if e is not None))
            for kind, sel in (('whole_county', whole), ('any_designation', set(by_cty))):
                num = sum(G.pop_of('county', c3, slug)[0] or 0 for c3 in sel)
                num_m = math.sqrt(sum((G.pop_of('county', c3, slug)[1] or 0) ** 2 for c3 in sel))
                iid = f'nea_prov_hpsa_{d}_{kind}_residents_share'
                if kind == 'whole_county':
                    iid = f'nea_prov_hpsa_{d}_whole_county_residents_share'
                else:
                    iid = f'nea_prov_hpsa_{d}_any_designation_residents_share'
                if den < 100:
                    emit(STEM, iid, '31', 'state', 'Nebraska', None, race=(slug, lab), suppressed=True, reason='Fewer than 100 residents of this group (ACS estimate)')
                    continue
                p, pm = c_prop_moe(num, num_m, den, den_m)
                emit(STEM, iid, '31', 'state', 'Nebraska', p * 100, race=(slug, lab), numerator=num, denominator=den, moe=None if pm is None else pm * 100, moe_level=0.90,
                     quality_flag='derived_from_acs_county_estimates')
        summary[d] = {'active_designations': len(uniq), 'counties_any': len(by_cty), 'counties_whole': len(whole), 'shortage_fte': round(shortage, 2)}
    # MUA/P
    act = [r for r in h['mua'] if r['MUA/P Status Description'] == 'Designated']
    by = collections.defaultdict(set); whole = set(); imu = {}
    for r in act:
        cty = r['State and County Federal Information Processing Standard Code']
        if cty not in S['county']:
            continue
        by[cty].add(r['MUA/P ID'])
        if r['Medically Underserved Area/Population (MUA/P) Component Geographic Type Code'] == 'SCTY':
            whole.add(cty)
        try:
            v = float(r['IMU Score'])
            if v > 0:
                imu[cty] = min(imu.get(cty, 1e9), v)
        except ValueError:
            pass
    for cty in G.ids['county']:
        emit(STEM, 'nea_prov_mua_designations_count', cty, 'county', G.name['county'][cty], len(by.get(cty, ())))
        emit(STEM, 'nea_prov_mua_whole_county', cty, 'county', G.name['county'][cty], 1 if cty in whole else 0)
        if cty in imu:
            emit(STEM, 'nea_prov_mua_lowest_imu_score', cty, 'county', G.name['county'][cty], imu[cty])
    emit(STEM, 'nea_prov_mua_designations_count', '31', 'state', 'Nebraska', len({r['MUA/P ID'] for r in act}))
    summary['mua'] = {'active_designations': len({r['MUA/P ID'] for r in act}), 'counties_any': len(by), 'counties_whole': len(whole)}
    return summary


def c_prop_moe(num, num_m, den, den_m):
    """ACS Handbook ch. 8: proportion MOE; ratio formula if the radicand is negative. Returns (p, moe) as fractions."""
    p = num / den
    rad = num_m ** 2 - (p ** 2) * (den_m ** 2)
    if rad < 0:
        rad = num_m ** 2 + (p ** 2) * (den_m ** 2)
    return p, math.sqrt(rad) / den
