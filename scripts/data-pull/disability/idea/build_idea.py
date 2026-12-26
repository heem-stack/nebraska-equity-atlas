"""Build the staged IDEA Section 618 Nebraska (state level) rows.

Reads the cached CSVs written by fetch_idea.py, extracts Nebraska cells (extract_idea.py), derives the measures and
writes  public/data/geo_indicators_disability_idea_*.json  +  manifests  scripts/data-pull/manifests/disability_idea*.json.

Run:  python -I scripts/data-pull/disability/idea/build_idea.py
Rules: suppressed/unavailable source cells -> rows with value null, suppressed true and a reason (never 0); derived
shares/rates are only computed when BOTH numerator and denominator are published numbers; nothing is imputed.
"""
import json, os, re, sys, datetime
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from idea_common import *          # noqa: F401,F403
import extract_idea as X
import pep_pop

SRC_B = 'U.S. Department of Education, OSEP, IDEA Section 618 Part B Child Count and Educational Environments (state-level data file)'
SRC_C = 'U.S. Department of Education, OSEP, IDEA Section 618 Part C Child Count and Settings (state-level data file)'
SRC_BX = 'U.S. Department of Education, OSEP, IDEA Section 618 Part B Exiting (state-level data file)'
SRC_BD = 'U.S. Department of Education, OSEP, IDEA Section 618 Part B Discipline (state-level data file)'
SRC_CX = 'U.S. Department of Education, OSEP, IDEA Section 618 Part C Exiting (state-level data file)'
PEP_NOTE = 'Census Bureau Population Estimates Program, state characteristics by age, Hispanic origin and race (July 1 estimate)'
RACE_BASIS = 'nonhispanic_all'
RACE_BASIS_NOTE = ('IDEA 618 race/ethnicity categories are mutually exclusive: Hispanic/Latino of any race, plus the non-Hispanic '
                   'groups American Indian or Alaska Native, Asian, Black or African American, Native Hawaiian or Other Pacific '
                   'Islander, White and Two or more races. Through school year 2009-10 (Part B 2005-2009 files) the source used '
                   'five categories in which Asian and Pacific Islander are one group; that combined group has no site slug and is '
                   'not staged. Race groups are never summed across overlapping groups; the groups here do not overlap.')

DOMAIN_HEALTH, DOMAIN_EDU = 'health', 'education'
SUBTOPIC = 'developmental_disability'
PULLED = datetime.date.today().isoformat()

META = {}          # indicator_id -> metadata
ROWS = {}          # staged file name -> list of rows
STATS = {}         # for the report


def reason_for(flag, what=''):
    base = {'x': 'Suppressed by the source: small cell size (flag x)',
            '*': 'Suppressed by the source: data quality concerns (flag *)',
            '-': 'Not available in the source file (flag -)',
            'blank': 'Blank in the source file',
            'neg8': 'Suppressed by the source (code -8)', 'neg9': 'Not reported by the source (code -9)'}.get(flag, 'Not published by the source (flag %s)' % flag)
    return base + (' ' + what if what else '')


def year_fields(fy):
    return {'year': fy + 1, 'period': sy_text(fy) + ' school year (count taken in fall %d)' % fy}


def meta(iid, label, unit, kind, decimals, domain, measure_type, definition, source, vintage, direction='neutral', extra=None):
    m = {'label': label, 'domain': domain, 'subTopic': SUBTOPIC, 'unit': unit, 'kind': kind, 'decimals': decimals,
         'direction': direction, 'comparableAcrossRaces': kind in ('share', 'rate'), 'measureType': measure_type,
         'definition': definition, 'source': source, 'vintage': vintage, 'pooled': False,
         'race_basis': RACE_BASIS, 'race_basis_note': RACE_BASIS_NOTE}
    if extra:
        m.update(extra)
    META[iid] = m
    return iid


def mkrow(file, iid, race, fy, value, unit, measure, numerator=None, denominator=None, suppressed=False, reason=None,
          source_flag=None, quality=None, label_year=None):
    m = META[iid]
    r = {'indicator_id': iid, 'indicator': m['label'], 'domain': m['domain'], 'subTopic': SUBTOPIC,
         'geography_id': '31', 'geography_level': 'state', 'geography_name': 'Nebraska',
         'race_group': race, 'raceth_label': RACE_LABEL[race], 'measure': measure, 'unit': unit,
         **year_fields(fy), 'value': value, 'suppressed': bool(suppressed)}
    if numerator is not None:
        r['numerator'] = numerator
    if denominator is not None:
        r['denominator'] = denominator
    if suppressed:
        r['suppression_reason'] = reason
    if source_flag:
        r['source_flag'] = source_flag
    q = []
    if measure == 'percent' and not suppressed:
        if denominator is not None and denominator < 100:
            q.append('denominator_below_100')
        if numerator is not None and 0 < numerator < 20:
            q.append('numerator_below_20')
    if q:
        r['quality_flag'] = ';'.join(q)
    r['source'] = m['source']
    ROWS.setdefault(file, []).append(r)
    return r


def combine_flags(cells):
    """cells: list of (v, f). returns (None, flagstring) if any missing else (sum, None)."""
    if all(v is not None for v, _ in cells):
        return sum(v for v, _ in cells), None
    fl = [f for v, f in cells if v is None]
    pri = ['*', 'x', '-', 'blank']
    best = next((p for p in pri if p in fl), fl[0])
    return None, best


def small_den(den):
    return 'denominator_below_100' if (den is not None and den < 100) else None


# ============================ PART B: child counts, category shares, served rate ==================================
def build_part_b():
    F = 'geo_indicators_disability_idea_partb_count.json'
    pop = pep_pop.load()
    FY = list(range(2005, 2025))
    counts = {fy: X.extract_b_counts(fy)[0] for fy in FY}
    unmapped = {fy: X.extract_b_counts(fy)[1]['unmapped'] for fy in FY}
    defn_count = ('Unduplicated number of children with disabilities (IDEA) ages 3 through 21 receiving special education and related '
                  'services under an IEP or service plan on the child count date, by primary disability category. Sum of the published '
                  'early childhood band (ages 3-5; before school year 2020-21 this includes all 5-year-olds, from 2020-21 only 5-year-olds '
                  'not in kindergarten) and school-age band (ages 6-21; from 2020-21 ages 5 in kindergarten through 21), which together are '
                  'ages 3-21 in every year. A cell is suppressed when either band is suppressed by the source.')
    for slug, cl in CATS:
        iid = meta(f'dd.idea_b.child_count.{slug}', f'Children ages 3-21 receiving special education, {cl} (IDEA Part B)', 'count', 'count', 0,
                   DOMAIN_HEALTH, 'count', defn_count + (' Category: %s.' % cl), SRC_B, '2005-06 to 2024-25')
        for fy in FY:
            for race in RACES:
                cell = counts[fy].get((slug, race))
                if cell is None:
                    continue
                tot, fl = combine_flags([cell.get('ec', (None, 'blank')), cell.get('sa', (None, 'blank'))])
                if tot is not None:
                    mkrow(F, iid, race, fy, tot, 'count', 'count')
                else:
                    sf = 'ec:%s;sa:%s' % (cell.get('ec', (None, 'blank'))[1] or 'num', cell.get('sa', (None, 'blank'))[1] or 'num')
                    mkrow(F, iid, race, fy, None, 'count', 'count', suppressed=True,
                          reason=reason_for(fl, '(age-3-5 or age-6-21 band; cannot compute the ages 3-21 total)'), source_flag=sf)
    # category shares within race
    for slug, cl in CATS:
        if slug == 'all_disabilities':
            continue
        iid = meta(f'dd.idea_b.category_share.{slug}',
                   f'Share of children in special education with a primary disability of {cl} (IDEA Part B)', 'percent_0_100', 'share', 1,
                   DOMAIN_HEALTH, 'share',
                   'Children ages 3-21 receiving special education whose primary disability category is %s, as a percent of all children of the same race '
                   'group receiving special education (all disabilities) in the same school year. Denominator = the race group\'s all-disabilities child count. '
                   'Categories of one race group partition its total; the groups are mutually exclusive.' % cl,
                   SRC_B, '2005-06 to 2024-25')
        for fy in FY:
            for race in RACES:
                a = counts[fy].get((slug, race)); d = counts[fy].get(('all_disabilities', race))
                if a is None or d is None:
                    continue
                n, fn = combine_flags([a.get('ec', (None, 'blank')), a.get('sa', (None, 'blank'))])
                den, fd = combine_flags([d.get('ec', (None, 'blank')), d.get('sa', (None, 'blank'))])
                if n is not None and den not in (None, 0):
                    mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=small_den(den))
                else:
                    fl = fn if n is None else fd
                    mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                          reason=reason_for(fl or 'x', '(category or all-disabilities count not published; share cannot be computed)') if den != 0 else 'Denominator is zero',
                          source_flag='cat:%s;all:%s' % (fn or 'num', fd or 'num'))
    # served rate (percent of resident children 3-21)
    iid = meta('dd.idea_b.served_rate.all_disabilities',
               'Percent of resident children ages 3-21 receiving special education (IDEA Part B)', 'percent_0_100', 'rate', 2, DOMAIN_HEALTH, 'rate',
               'Children ages 3-21 receiving special education under IDEA Part B (all disabilities, ages 3-21 child count of the fall) divided by the Census Bureau '
               'Population Estimates Program resident population ages 3-21 of the same race/ethnicity group (July 1 of the same calendar year) x 100. The IDEA group '
               '"Hispanic/Latino" is any race and the other groups are non-Hispanic, which matches the PEP Hispanic-origin by race cells exactly. The numerator and '
               'denominator come from different collections (a school-based count and a residence-based estimate taken a few months apart), so the rate is an '
               'approximate prevalence; a value above 100 would signal a mismatch (none occurs). Not computed before 2010 (no exact single-year-of-age by origin and race '
               'population estimate for ages 3-21), nor for the Asian/Pacific Islander combined group.',
               SRC_B + '; ' + PEP_NOTE, '2010-11 to 2024-25')
    for fy in range(2010, 2025):
        for race in RACES:
            d = counts[fy].get(('all_disabilities', race))
            if d is None:
                continue
            n, fl = combine_flags([d.get('ec', (None, 'blank')), d.get('sa', (None, 'blank'))])
            den = pep_pop.total(pop, fy, race, 3, 21)
            if n is not None and den:
                mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=small_den(den))
            else:
                mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                      reason=reason_for(fl or 'x', '(child count not published; rate cannot be computed)'), source_flag='count:%s' % (fl or 'num'))
    STATS['partb_unmapped_asianpi_years'] = sorted(fy for fy in FY if unmapped[fy])
    return counts


# ============================ PART B: educational environments ====================================================
SA_LABEL = {
    'sa_regular_class_80plus': ('regular class 80% or more of the day', 'Inside regular class 80% or more of the day'),
    'sa_regular_class_40_79': ('regular class 40% through 79% of the day', 'Inside regular class 40% through 79% of the day'),
    'sa_regular_class_lt40': ('regular class less than 40% of the day', 'Inside regular class less than 40% of the day'),
    'sa_separate_school': ('separate school', 'Separate school'),
    'sa_residential_facility': ('residential facility', 'Residential facility'),
    'sa_homebound_hospital': ('homebound or hospital', 'Homebound/hospital'),
    'sa_correctional_facilities': ('correctional facility', 'Correctional facilities'),
    'sa_parentally_placed_private': ('private school, parentally placed', 'Parentally placed in private schools'),
}
EC_LABEL = {
    'ec_regular_10plus_services_in_program': ('regular early childhood program 10+ hours a week, services in that program', 'Services in regular early childhood program (attend at least 10 hours)'),
    'ec_regular_10plus_services_elsewhere': ('regular early childhood program 10+ hours a week, services elsewhere', 'Services in other location than regular early childhood program (attend at least 10 hours)'),
    'ec_regular_lt10_services_in_program': ('regular early childhood program under 10 hours a week, services in that program', 'Services in regular early childhood program (attend less than 10 hours)'),
    'ec_regular_lt10_services_elsewhere': ('regular early childhood program under 10 hours a week, services elsewhere', 'Services in other location than regular early childhood program (attend less than 10 hours)'),
    'ec_separate_class': ('separate special education class', 'Separate class'),
    'ec_separate_school': ('separate school', 'Separate school'),
    'ec_residential_facility': ('residential facility', 'Residential facility'),
    'ec_home': ('home', 'Home'),
    'ec_service_provider_location': ('service provider location', 'Service provider location'),
}


def build_part_b_env():
    F = 'geo_indicators_disability_idea_partb_env.json'
    for fy in range(2012, 2025):
        pass
    env = {}
    unknown_all = set()
    for fy in range(2012, 2025):
        env[fy], unk = X.extract_b_env(fy)
        unknown_all |= unk
    STATS['env_unknown_labels'] = sorted(unknown_all)
    # school-age
    for key, (short, srclabel) in SA_LABEL.items():
        cats = CATS if key == 'sa_regular_class_80plus' else [c for c in CATS if c[0] == 'all_disabilities']
        for slug, cl in cats:
            suffix = key[3:]
            iid = meta(f'dd.idea_b.env_school_age.{suffix}.{slug}',
                       (f'Share of school-age children in special education spending 80% or more of the day in a regular class (IDEA Part B)' if key == 'sa_regular_class_80plus' and slug == 'all_disabilities'
                        else f'Share of school-age children in special education in {short} (IDEA Part B)' if slug == 'all_disabilities'
                        else f'Share of school-age children in special education with {cl} in a regular class 80% or more of the day (IDEA Part B)'),
                       'percent_0_100', 'share', 1, DOMAIN_HEALTH, 'share',
                       'School-age children receiving special education (ages 6-21 through school year 2019-20; ages 5 in kindergarten through 21 from 2020-21), %s, whose '
                       'educational environment is "%s", as a percent of the school-age children of the same race group%s. Numerator and denominator are published counts of '
                       'the 618 Part B educational-environment table (SEA level); environments of one race group partition its school-age total.%s'
                       % ('all disabilities' if slug == 'all_disabilities' else cl, srclabel, '' if slug == 'all_disabilities' else ' and category',
                          '' if slug == 'all_disabilities' else ' The source publishes race by environment only for all disabilities, so this category series exists for the all-race group only.'),
                       SRC_B, '2012-13 to 2024-25')
            for fy in range(2012, 2025):
                for race in (RACES if slug == 'all_disabilities' else ['all']):    # race x category x environment is not published
                    a = env[fy].get((key, slug, race)); d = env[fy].get(('sa_total', slug, race))
                    if a is None or d is None:
                        continue
                    n, fa = a
                    den, fd = d
                    if n is not None and den not in (None, 0):
                        mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=small_den(den))
                    else:
                        fl = fa if n is None else fd
                        mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                              reason=reason_for(fl or 'x', '(environment or school-age total not published)') if den != 0 else 'Denominator is zero',
                              source_flag='env:%s;total:%s' % (fa or 'num', fd or 'num'))
    # early childhood (all disabilities only)
    for key, (short, srclabel) in EC_LABEL.items():
        iid = meta(f'dd.idea_b.env_early_childhood.{key[3:]}.all_disabilities',
                   f'Share of preschool-age children in special education: {short} (IDEA Part B)', 'percent_0_100', 'share', 1, DOMAIN_HEALTH, 'share',
                   'Early childhood children receiving special education (ages 3-5; from school year 2020-21 only 5-year-olds not in kindergarten), all disabilities, '
                   'whose environment is "%s" as a percent of the early childhood children of the same race group. Published 618 Part B early childhood environment '
                   'categories partition the total.' % srclabel, SRC_B, '2012-13 to 2024-25')
        for fy in range(2012, 2025):
            for race in RACES:
                a = env[fy].get((key, 'all_disabilities', race)); d = env[fy].get(('ec_total', 'all_disabilities', race))
                if a is None or d is None:
                    continue
                n, fa = a
                den, fd = d
                if n is not None and den not in (None, 0):
                    mkrow(F, iid, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=small_den(den))
                else:
                    fl = fa if n is None else fd
                    mkrow(F, iid, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                          reason=reason_for(fl or 'x', '(environment or early childhood total not published)') if den != 0 else 'Denominator is zero',
                          source_flag='env:%s;total:%s' % (fa or 'num', fd or 'num'))
    return env


# ============================ PART C ==============================================================================
def build_part_c():
    F = 'geo_indicators_disability_idea_partc.json'
    pop = pep_pop.load()
    FY = list(range(2005, 2025))
    SWAP_YEAR = 2012      # source column labels for White and Two-or-more-races are interchanged in the 2012 Part C file
    cc = {fy: X.extract_c_counts(fy) for fy in FY}
    sett = {fy: X.extract_c_settings(fy) for fy in range(2009, 2025)}

    def withheld(fy, race):
        return fy == SWAP_YEAR and race in ('white', 'multiracial')

    SWAP_REASON = ('Withheld: in the 2012 Part C file the columns labelled White and Two or more races carry values that are plainly interchanged '
                   '(White 43 and Two or more races 1,165 against 1,131/45 in 2011 and 1,109/45 in 2013); the correct assignment cannot be verified from the source')
    iid = meta('dd.idea_c.child_count.birth_2', 'Infants and toddlers (birth to age 3) receiving early intervention (IDEA Part C)', 'count', 'count', 0,
               DOMAIN_HEALTH, 'count',
               'Unduplicated number of infants and toddlers birth through age 2 receiving early intervention services under an IFSP on the Part C child count date '
               '(the fall of the first calendar year of the school year), by race/ethnicity. At-risk infants and toddlers are not included.',
               SRC_C, '2005-06 to 2024-25')
    for fy in FY:
        for race in RACES:
            cell = cc[fy].get(race)
            if cell is None:
                continue
            if withheld(fy, race):
                mkrow(F, iid, race, fy, None, 'count', 'count', suppressed=True, reason=SWAP_REASON, source_flag='label_swap_2012')
                continue
            v, f = cell
            if v is not None:
                mkrow(F, iid, race, fy, v, 'count', 'count')
            else:
                mkrow(F, iid, race, fy, None, 'count', 'count', suppressed=True, reason=reason_for(f), source_flag=f)
    iid2 = meta('dd.idea_c.served_rate.birth_2',
                'Percent of resident infants and toddlers (birth to age 3) receiving early intervention (IDEA Part C)', 'percent_0_100', 'rate', 2, DOMAIN_HEALTH, 'rate',
                'Part C child count (birth through age 2) divided by the Census Bureau Population Estimates Program resident population ages 0-2 of the same race/ethnicity '
                'group (July 1 of the same calendar year) x 100. IDEA "Hispanic/Latino" is any race and the other groups are non-Hispanic, which matches PEP exactly. '
                'Numerator and denominator come from different collections, so this is an approximate prevalence. Not computed before 2010.',
                SRC_C + '; ' + PEP_NOTE, '2010-11 to 2024-25')
    for fy in range(2010, 2025):
        for race in RACES:
            cell = cc[fy].get(race)
            if cell is None:
                continue
            den = pep_pop.total(pop, fy, race, 0, 2)
            if withheld(fy, race):
                mkrow(F, iid2, race, fy, None, 'percent_0_100', 'percent', denominator=den, suppressed=True, reason=SWAP_REASON, source_flag='label_swap_2012')
                continue
            v, f = cell
            if v is not None and den:
                mkrow(F, iid2, race, fy, 100.0 * v / den, 'percent_0_100', 'percent', numerator=v, denominator=den, quality=small_den(den))
            else:
                mkrow(F, iid2, race, fy, None, 'percent_0_100', 'percent', denominator=den, suppressed=True, reason=reason_for(f or 'x', '(Part C count not published)'), source_flag=f)
    # settings shares 2009+
    SET = {'home': ('Home', 'home'), 'community': ('Community-based setting', 'a community-based setting'), 'other': ('Other setting', 'another setting')}
    for key, (lab, phrase) in SET.items():
        iid3 = meta(f'dd.idea_c.setting_share.{key}', f'Share of infants and toddlers receiving early intervention primarily in {phrase} (IDEA Part C)', 'percent_0_100', 'share', 1,
                    DOMAIN_HEALTH, 'share',
                    'Infants and toddlers (birth through age 2) receiving Part C early intervention whose primary service setting is "%s" as a percent of all Part C '
                    'infants and toddlers of the same race group (child count of the same year). Settings of one race group partition its total.' % lab,
                    SRC_C, '2009-10 to 2024-25')
        for fy in range(2009, 2025):
            for race in RACES:
                a = sett[fy].get((key, race))
                if a is None:
                    continue
                # denominator: the 'Total' setting row (2012+); for 2009-2011 the race total of the Part C child count
                if fy >= 2012:
                    d = sett[fy].get(('total', race))
                else:
                    d = cc[fy].get(race)
                if d is None:
                    continue
                if withheld(fy, race):
                    mkrow(F, iid3, race, fy, None, 'percent_0_100', 'percent', suppressed=True, reason=SWAP_REASON, source_flag='label_swap_2012')
                    continue
                n, fa = a
                den, fd = d
                if n is not None and den not in (None, 0):
                    mkrow(F, iid3, race, fy, 100.0 * n / den, 'percent_0_100', 'percent', numerator=n, denominator=den, quality=small_den(den))
                else:
                    fl = fa if n is None else fd
                    mkrow(F, iid3, race, fy, None, 'percent_0_100', 'percent', numerator=n, denominator=den, suppressed=True,
                          reason=reason_for(fl or 'x', '(setting count or total not published)') if den != 0 else 'Denominator is zero', source_flag='setting:%s;total:%s' % (fa or 'num', fd or 'num'))
    return cc, sett


def main():
    import build_idea_more
    build_part_b()
    build_part_b_env()
    build_part_c()
    build_idea_more.build(sys.modules[__name__])
    return finish()


def finish():
    out = {}
    for fname, rows in ROWS.items():
        path, nbytes = dd.write_staged(fname, rows)
        out[fname] = {'rows': len(rows), 'bytes': nbytes, 'ids': len({r['indicator_id'] for r in rows}),
                      'races': sorted({r['race_group'] for r in rows}), 'years': sorted({r['year'] for r in rows}),
                      'suppressed': sum(1 for r in rows if r['suppressed'])}
        print(fname, out[fname]['rows'], 'rows', round(nbytes / 1e6, 2), 'MB', out[fname]['ids'], 'ids', out[fname]['suppressed'], 'suppressed')
    mdir = dd.MANIFEST_DIR
    json.dump(META, open(os.path.join(mdir, 'disability_idea_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    TABLES = {
        'geo_indicators_disability_idea_partb_count.json': ['bchildcount2005..2011 (Part B child count by disability category, age band, race)',
                                                           'bchildcountandedenvironments2012..2024-25 (SEA child count and educational environments)',
                                                           'Census PEP SC-EST2020-ALLDATA6 / sc-est2024-alldata6 (denominators)'],
        'geo_indicators_disability_idea_partb_env.json': ['bchildcountandedenvironments2012..2024-25 (SEA educational environments by race, all disabilities; by category, all race)'],
        'geo_indicators_disability_idea_partc.json': ['cchildcount2005..2011, cchildcountandsettings2012..2024-25, csettings2009..2011 (Part C child count and settings)',
                                                      'Census PEP SC-EST2020-ALLDATA6 / sc-est2024-alldata6 (denominators, ages 0-2)'],
        'geo_indicators_disability_idea_partb_exit.json': ['bexiting2005-06..2023-24 (Part B exiting, all disabilities, by race)'],
        'geo_indicators_disability_idea_partb_discipline.json': ['bdiscipline2006-07..2023-24 (Part B discipline by race)', 'Part B child count (denominators)'],
        'geo_indicators_disability_idea_partc_exit.json': ['cexiting2010-11..2023-24 (Part C exiting by race)'],
    }
    VINT = {'geo_indicators_disability_idea_partb_count.json': '2005-06 to 2024-25', 'geo_indicators_disability_idea_partb_env.json': '2012-13 to 2024-25',
            'geo_indicators_disability_idea_partc.json': '2005-06 to 2024-25', 'geo_indicators_disability_idea_partb_exit.json': '2005-06 to 2023-24',
            'geo_indicators_disability_idea_partb_discipline.json': '2006-07 to 2023-24', 'geo_indicators_disability_idea_partc_exit.json': '2010-11 to 2023-24'}
    files = json.load(open(os.path.join(dd.CACHE, 'idea', 'files.json'))) if os.path.exists(os.path.join(dd.CACHE, 'idea', 'files.json')) else {}
    man = {'domain': 'disability_idea', 'source': 'U.S. Department of Education OSEP IDEA Section 618 state-level data files (data.ed.gov Open Data Platform, discovered via catalog.data.gov), license CC0 (opendefinition.org/licenses/cc-zero); Census Bureau PEP for denominators',
           'endpoint': 'https://catalog.data.gov/search (JSON) -> https://data.ed.gov/dataset/<id>/resource/<id>/download/<file>.csv', 'pulled_at': PULLED,
           'script': 'scripts/data-pull/disability/idea/build_idea.py', 'files': {}, 'source_files': {k: {'url': v.get('url'), 'bytes': v.get('bytes'), 'license': v.get('license'), 'modified': v.get('modified')} for k, v in sorted(files.items()) if v.get('bytes')}}
    for fname, o in out.items():
        ids = sorted({r['indicator_id'] for r in ROWS[fname]})
        man['files'][fname] = {'output_file': fname, 'source': 'IDEA Section 618 (OSEP) state-level data files', 'tables': TABLES[fname], 'vintages': VINT[fname],
                               'geo_levels': ['state'], 'rows': o['rows'], 'indicator_ids': o['ids'], 'indicators': ids, 'races': o['races'], 'years': o['years'],
                               'suppressed_rows': o['suppressed'], 'script': 'scripts/data-pull/disability/idea/build_idea.py', 'pulled_at': PULLED,
                               'note': 'State (SEA) level only: IDEA 618 publishes no county/place/ZIP/tract geography. Year = end of the school year (period gives the school year and fall count date). Suppressed cells are rows with value null.'}
    json.dump(man, open(os.path.join(mdir, 'disability_idea.json'), 'w', encoding='utf-8'), indent=1)
    json.dump(STATS, open(os.path.join(HERE, 'build_stats.json'), 'w', encoding='utf-8'), indent=1, default=list)
    return out


if __name__ == '__main__':
    main()
