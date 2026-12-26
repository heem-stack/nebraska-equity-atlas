"""Write __tests__/fixtures/disability-idea-sample.json (<= 40 staged rows across measures/races/years incl. suppressed rows and a
hand-checked source value) for the jest test written by the parent session. Deterministic (seeded).
Run: python -I scripts/data-pull/disability/idea/build_fixture.py
"""
import collections, json, os, random
REPO = r'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
FILES = ['partb_count', 'partb_env', 'partc', 'partb_exit', 'partb_discipline', 'partc_exit']
rows = []
for s in FILES:
    rows += json.load(open(os.path.join(REPO, 'public/data/geo_indicators_disability_idea_%s.json' % s), encoding='utf-8'))
rng = random.Random(20261224)
fam = collections.defaultdict(list)
for r in rows:
    if not r['suppressed']:
        fam['.'.join(r['indicator_id'].split('.')[:3])].append(r)
pick = []
for k in sorted(fam):
    cand = sorted(fam[k], key=lambda r: (r['indicator_id'], r['race_group'], r['year']))
    pick += rng.sample(cand, 2)
by = {(r['indicator_id'], r['race_group'], r['year']): r for r in rows}
must = [('dd.idea_b.child_count.all_disabilities', 'black', 2025), ('dd.idea_b.served_rate.all_disabilities', 'black', 2025),
        ('dd.idea_b.category_share.autism', 'black', 2025), ('dd.idea_b.env_school_age.regular_class_80plus.all_disabilities', 'black', 2025)]
supp = [('dd.idea_c.child_count.birth_2', 'white', 2013), ('dd.idea_b.child_count.all_disabilities', 'all', 2017),
        ('dd.idea_b.discipline_count.oss_gt10', 'all', 2007), ('dd.idea_c.child_count.birth_2', 'asian', 2011)]
out, seen = [], set()
for k in must + supp:
    r = by[k]
    out.append(r)
    seen.add(k)
for r in pick:
    k = (r['indicator_id'], r['race_group'], r['year'])
    if k not in seen and len(out) < 40:
        out.append(r)
        seen.add(k)
fixture = {
    '_meta': {'description': 'Sample of staged IDEA Section 618 Nebraska rows (state level) for jest; produced by build_fixture.py (seed 20261224).',
              'source': 'U.S. Department of Education OSEP IDEA 618 state-level data files; Census PEP denominators', 'rows': len(out),
              'race_basis': 'nonhispanic_all (Hispanic any race + non-Hispanic race groups)', 'year_convention': 'year = end of the school year (2024-25 -> 2025)'},
    'hand_checked': [
        {'what': 'Black, Part B child count ages 3-21, school year 2024-25, all disabilities = early childhood band + school-age band',
         'source_file': 'bchildcountandedenvironment2024-25.csv, rows "Total, Early Childhood" and "Total, School Age", category "All Disabilities", Nebraska',
         'source_cells': {'Black or African American - Early Childhood': 315, 'Black or African American - School Age': 4344}, 'expected_value': 4659,
         'indicator_id': 'dd.idea_b.child_count.all_disabilities', 'race_group': 'black', 'year': 2025},
        {'what': 'Black served rate 2024-25: 4,659 / Census PEP July 1 2024 non-Hispanic Black alone ages 3-21 (32,637) x 100',
         'expected_value': 14.275, 'tolerance': 0.001, 'indicator_id': 'dd.idea_b.served_rate.all_disabilities', 'race_group': 'black', 'year': 2025}],
    'rows': out,
}
os.makedirs(os.path.join(REPO, '__tests__', 'fixtures'), exist_ok=True)
json.dump(fixture, open(os.path.join(REPO, '__tests__', 'fixtures', 'disability-idea-sample.json'), 'w', encoding='utf-8'), indent=1)
print('fixture rows', len(out), 'suppressed', sum(1 for r in out if r['suppressed']))
