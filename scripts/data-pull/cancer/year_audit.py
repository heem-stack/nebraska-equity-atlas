"""Year coverage audit (2010 directive): for every cancer series x race at the STATE level, first/last published year, years missing (2010..latest) and why;
for counties the pools available. Writes fix-reports/coverage-ledger-cancer-years.csv. Reasons: 'source-suppressed' (a suppressed row exists for that
year), 'not in source payload' (no row at all: the race group was not tabulated that year / the series does not exist), 'outside series' (before
first or after last year)."""
import collections, csv, json, os, re
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
def load(f): return json.load(open(os.path.join(OUT, f), encoding='utf-8'))
pub, sup = collections.defaultdict(set), collections.defaultdict(set)
pools = collections.defaultdict(set)
for f, store in (('geo_indicators_cancer_uscs_incidence.json', pub), ('geo_indicators_cancer_uscs_mortality.json', pub), ('geo_indicators_cancer_uscs_incidence_suppressed.json', sup), ('geo_indicators_cancer_uscs_mortality_suppressed.json', sup)):
    for r in load(f):
        if r['geography_level'] == 'state' and isinstance(r['year'], int):
            store[(r['indicator_id'], r['race_group'])].add(r['year'])
        elif r['geography_level'] == 'county' and not r['suppressed']:
            pools[(r['indicator_id'], r['race_group'])].add(str(r['year']))
rows = []
for (iid, race) in sorted(set(pub) | set(sup)):
    if not re.match(r'cancer\.(incidence|mortality)_rate\.', iid): continue
    last = 2023 if 'incidence' in iid else 2024
    ys = pub.get((iid, race), set()); ss = sup.get((iid, race), set())
    first = min(ys) if ys else None
    miss = []
    for y in range(2010, last + 1):
        if y in ys: continue
        miss.append(f"{y}:{'source-suppressed' if y in ss else 'not in source payload'}")
    rows.append([iid, race, first or '', max(ys) if ys else '', len([y for y in ys if y >= 2010]), 2010, last, len(miss), '; '.join(miss) if len(miss) < 40 else f'{len(miss)} years: ' + '; '.join(miss[:6]) + ' ...',
                 ','.join(sorted(pools.get((iid.replace('_rate.', '_rate.'), race), [])))])
with open(os.path.join(FR, 'coverage-ledger-cancer-years.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['indicator_id', 'race_group', 'state_first_year_published', 'state_last_year_published', 'n_years_published_2010_on', 'target_first_year', 'target_last_year', 'n_years_missing', 'missing_years_and_reason', 'county_years_published'])
    w.writerows(rows)
full = sum(1 for r in rows if r[7] == 0)
print('series x race', len(rows), 'complete 2010-latest', full)
by = collections.Counter()
for r in rows: by[(r[1], 'complete' if r[7] == 0 else 'gaps')] += 1
print(dict(by))
