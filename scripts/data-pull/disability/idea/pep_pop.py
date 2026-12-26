"""Census Population Estimates Program (PEP) state population by single year of age, Hispanic origin and race for
Nebraska (FIPS 31): the denominators for the IDEA 'percent of resident children served' rates.

Files (public, no key, https://www2.census.gov/programs-surveys/popest/):
  vintage 2020 (2010-2019):  datasets/2010-2020/state/asrh/SC-EST2020-ALLDATA6.csv   (POPESTIMATE2010..2019 used)
  vintage 2024 (2020-2024):  datasets/2020-2024/state/asrh/sc-est2024-alldata6.csv    (POPESTIMATE2020..2024 used)
Columns: SEX (0 = both), ORIGIN (0 total, 1 not Hispanic, 2 Hispanic), RACE (1 White alone, 2 Black alone, 3 AIAN alone,
4 Asian alone, 5 NHPI alone, 6 Two or more), AGE (0..85, 999 = all ages).
IDEA 618 race groups = Hispanic any race + the six NON-Hispanic race groups, so the exact PEP match is ORIGIN 2 (any race)
and ORIGIN 1 by RACE; 'all' = ORIGIN 0 summed over RACE 1..6.
Estimates are for July 1 of the year; the IDEA child count is taken in the fall of that same year.
"""
import csv, io, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

PEP_FILES = {
    'v2020': ('https://www2.census.gov/programs-surveys/popest/datasets/2010-2020/state/asrh/SC-EST2020-ALLDATA6.csv', range(2010, 2020)),
    'v2024': ('https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/state/asrh/sc-est2024-alldata6.csv', range(2020, 2025)),
}
RACE_CODE = {1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi', 6: 'multiracial'}


def load():
    """-> {(year, race): {age: population}} for Nebraska, all sexes."""
    pop = {}
    for key, (url, years) in PEP_FILES.items():
        b = dd.get_bytes(url, cache_name='pep_' + key + '_alldata6.csv')
        rd = csv.DictReader(io.StringIO(b.decode('utf-8-sig', errors='replace')))
        for r in rd:
            if r['STATE'].zfill(2) != '31' or r['SEX'] != '0':
                continue
            age = int(r['AGE'])
            if age == 999 or age > 21:
                continue
            origin, rc = int(r['ORIGIN']), int(r['RACE'])
            for y in years:
                v = int(r['POPESTIMATE%d' % y])
                if origin == 0:
                    pop.setdefault((y, 'all'), {})
                    pop[(y, 'all')][age] = pop[(y, 'all')].get(age, 0) + v
                elif origin == 2:
                    pop.setdefault((y, 'hispanic'), {})
                    pop[(y, 'hispanic')][age] = pop[(y, 'hispanic')].get(age, 0) + v
                elif origin == 1:
                    slug = RACE_CODE[rc]
                    pop.setdefault((y, slug), {})
                    pop[(y, slug)][age] = pop[(y, slug)].get(age, 0) + v
    return pop


def total(pop, year, race, lo, hi):
    d = pop.get((year, race))
    if not d:
        return None
    return sum(d[a] for a in range(lo, hi + 1))


if __name__ == '__main__':
    p = load()
    for y in (2010, 2019, 2020, 2024):
        print(y, {r: total(p, y, r, 3, 21) for r in ('all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial')},
              'sum races', sum(total(p, y, r, 3, 21) for r in ('white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial')))
