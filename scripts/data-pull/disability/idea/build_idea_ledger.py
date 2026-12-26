"""Coverage-ledger partial for the IDEA 618 part (dd_common.append_ledger('idea', rows)).
One row per measure family x geography level x race group x year range, derived from the staged files, plus one row per
measure that could not be loaded (with the reason and evidence).
Run: python -I scripts/data-pull/disability/idea/build_idea_ledger.py
"""
import collections, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

FILES = ['partb_count', 'partb_env', 'partc', 'partb_exit', 'partb_discipline', 'partc_exit']
SRC = 'U.S. Department of Education OSEP IDEA Section 618 state-level data files (data.ed.gov via catalog.data.gov, CC0)'
FAMILY_LABEL = {
    'dd.idea_b.child_count': 'IDEA Part B child count ages 3-21 by disability category x race',
    'dd.idea_b.category_share': 'IDEA Part B share of children by disability category within race',
    'dd.idea_b.served_rate': 'IDEA Part B percent of resident children ages 3-21 served (Census PEP denominator)',
    'dd.idea_b.env_school_age': 'IDEA Part B school-age educational environment share',
    'dd.idea_b.env_early_childhood': 'IDEA Part B early childhood educational environment share',
    'dd.idea_c.child_count': 'IDEA Part C child count birth-2 by race',
    'dd.idea_c.served_rate': 'IDEA Part C percent of resident infants/toddlers served (Census PEP denominator)',
    'dd.idea_c.setting_share': 'IDEA Part C setting share by race',
    'dd.idea_c.exit_count': 'IDEA Part C children exiting eligible for Part B, by race',
    'dd.idea_b.exit_share': 'IDEA Part B exit reason share of students exiting special education, by race',
    'dd.idea_b.exit_leaver_share': 'IDEA Part B graduation / dropout share of students leaving school, by race',
    'dd.idea_b.exit_count': 'IDEA Part B students exiting special education, by race',
    'dd.idea_b.discipline_count': 'IDEA Part B children with disabilities suspended/expelled, by race',
    'dd.idea_b.discipline_rate': 'IDEA Part B percent of children served who were suspended/expelled, by race',
}


def main():
    rows = []
    for s in FILES:
        rows += json.load(open(os.path.join(dd.OUT, 'geo_indicators_disability_idea_%s.json' % s), encoding='utf-8'))
    g = collections.defaultdict(lambda: {'n': 0, 'sup': 0, 'years': set(), 'ids': set()})
    for r in rows:
        fam = '.'.join(r['indicator_id'].split('.')[:3])
        k = (fam, r['race_group'])
        g[k]['n'] += 1
        g[k]['sup'] += int(r['suppressed'])
        g[k]['years'].add(r['year'])
        g[k]['ids'].add(r['indicator_id'])
    led = []
    for (fam, race), v in sorted(g.items()):
        got = v['n'] - v['sup']
        status = 'loaded' if v['sup'] == 0 else ('suppressed' if got == 0 else 'partially loaded')
        yrs = sorted(v['years'])
        led.append({'topic': 'disability_idea', 'measure': FAMILY_LABEL.get(fam, fam), 'geography_level': 'state', 'race_group': race,
                    'year_range': '%s-%s' % (yrs[0], yrs[-1]), 'status': status, 'n_cells': got, 'source': SRC,
                    'note': '%d series row(s), %d suppressed/unavailable by the source or not computable; year = end of school year; ids: %d' % (v['n'], v['sup'], len(v['ids']))})

    def add(measure, level, race, yrs, status, n, note):
        led.append({'topic': 'disability_idea', 'measure': measure, 'geography_level': level, 'race_group': race, 'year_range': yrs,
                    'status': status, 'n_cells': n, 'source': SRC, 'note': note})
    for lvl in ('county', 'place', 'zcta', 'tract'):
        add('All IDEA Part B / Part C measures', lvl, 'all', '2005-2025', 'not publicly published', 0,
            'IDEA Section 618 SEA files are state totals only; no county, place, ZIP or tract geography exists in any 618 product (evidence: file layouts, 61 state/territory rows per file, no sub-state key)')
    add('IDEA Part B child count by disability category and environment, by school district (LEA)', 'district (LEA; not a site level)', 'all', '2020-2025', 'not yet pulled', 0,
        'Published (bchildcountandedenvironmentlea2020-21/2021-22, bchildcountdisabilitycategorylea 2022-23..2024-25, beducationalenvironmentslea 2022-23..2024-25; 249-252 Nebraska LEAs, NCES LEA ID) and cached raw, but (a) no race dimension in any LEA file, (b) small cells coded -8/-9, (c) districts cross county lines and the site has no district level, so a county/place assignment would be invented; not staged')
    add('IDEA Part B exiting by LEA (2022-23)', 'district (LEA; not a site level)', 'all', '2022-2023', 'restricted', 0,
        'HTTP 403 from the data.ed.gov download URL for bexitinglea2022-23.csv (not bypassed); the 2023-24 LEA exiting file downloaded but has the same no-race/no-site-level limitation')
    add('IDEA Part B dispute resolution 2024-25 (bdispres2024-25-1.csv)', 'state', 'all', '2025', 'restricted', 0, 'HTTP 403 from the data.ed.gov download URL (not bypassed)')
    add('IDEA Part C dispute resolution 2024-25 (cdispres2024-25.csv)', 'state', 'all', '2025', 'restricted', 0, 'HTTP 403 from the data.ed.gov download URL (not bypassed)')
    for m, f in (('IDEA Part B personnel (FTE staff, certified/not)', 'bpersonnel2005..2023-24 (19 files)'),
                 ('IDEA Part B state assessment participation and performance of children with IEPs', 'bassessment2007-08..2023-24 (16 files)'),
                 ('IDEA Part B dispute resolution (complaints, mediation, due process)', 'bdispres2006-07..2023-24 (18 files)'),
                 ('IDEA Part C dispute resolution', 'cdispres2006-07..2023-24 (18 files)'),
                 ('IDEA Part B maintenance of effort reduction and coordinated early intervening services', 'bmaintenancedistrict2009-10..2023-24 (district level; 15 files)')):
        add(m, 'state' if 'maintenance' not in m else 'district (LEA; not a site level)', 'all', '2006-2024', 'not yet pulled', 0,
            'Published and cached raw (%s). No race dimension, so it is outside the race-equity series; no staged rows (state-shard budget). Available for a later all-race staging' % f)
    add('IDEA Part B / Part C counts by sex and English-learner status', 'state', 'all', '2005-2025', 'not yet pulled', 0,
        'Published in the same files (Female/Male, LEP/EL Yes/No columns) and cached; not a race measure, not staged')
    add('IDEA Part B child count by single year of age x race', 'state', 'all', '2005-2025', 'not publicly published', 0,
        'Single-year-of-age counts are published for all races combined only; race detail exists only for the age 3-5 and school-age bands')
    add('IDEA Part B race x disability category x educational environment (cross-tab)', 'state', 'all', '2012-2025', 'not publicly published', 0,
        'Race columns of the environment rows are filled only for all disabilities (category rows carry race only on the band-total rows); verified in every year 2012-2024')
    add('IDEA Part B 2024-25 exiting, discipline, personnel, assessment', 'state', 'all', '2025', 'not publicly published', 0,
        'Not in the catalog as of 2026-12-24 (latest exiting/discipline/personnel/assessment file is 2023-24); the 2024-25 child count and Part C counts are loaded')
    add('IDEA Part B 5-category race years (Asian and Pacific Islander as one group)', 'state', 'asian', '2005-2009', 'not publicly published', 0,
        'School years 2005-06..2009-10 publish Asian and Pacific Islander as ONE group (no site slug); neither asian nor nhpi is staged for those years (multiracial was not collected)')
    add('IDEA Part B early childhood 2016-17 (all race and category cells)', 'state', 'all', '2017', 'suppressed', 0,
        'Nebraska 2016 early-childhood (ages 3-5) child count rows are all flagged * (data quality concerns), so the ages 3-21 total cannot be formed for 2016-17')
    add('IDEA Part C 2012-13 White and Two or more races counts', 'state', 'white;multiracial', '2013', 'suppressed', 0,
        'The 2012 Part C file labels interchange White and Two or more races (White 43 / Two or more 1,165 vs 1,131/45 in 2011); withheld rather than reassigned')
    add('IDEA Part B discipline 2006-07', 'state', 'all', '2007', 'suppressed', 0,
        'All Nebraska discipline cells are 0 in the 2006-07 file, inconsistent with 2007-08; withheld')
    add('Nebraska Department of Education special education child count by district, race and disability', 'district (LEA; not a site level)', 'all', 'n/a', 'not publicly published', 0,
        'NDE public reporting (education.ne.gov/sped/public-reporting) offers SPP/APR and NE Counts district determination PDFs and the Nebraska Education Profile (nep.education.ne.gov, interactive); no bulk, race-by-disability, reusable download and no licence/terms text for reuse was found; not scraped')
    add('Urban Institute Education Data Portal CRDC IDEA enrollment and discipline (school level, 2011-2021)', 'school (roll up to county)', 'all', '2011-2021', 'not yet pulled', 0,
        'Endpoints reachable without a key: schools/crdc/enrollment/{year}/disability/sex/ and schools/crdc/discipline/{year}/disability/race/sex/ (fips=31, disability=1 = IDEA); probe responses 200 (1,053 and 2,106 rows). Owned by topic-education (CRDC ids already in the registry: education.specialed_oss_suspension, 2021-22 IDEA enrollment); not duplicated here')
    path = dd.append_ledger('idea', led)
    print(path, len(led), 'ledger rows')


if __name__ == '__main__':
    main()
