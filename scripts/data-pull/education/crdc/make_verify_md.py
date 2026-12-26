"""Write verify_explained.md (section 5.1 of the report) from verify_school_report.json and verify_report.json."""
import json, collections
from pathlib import Path
T = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc')
vs = json.loads((T / 'verify_school_report.json').read_text(encoding='utf8')); tot = vs['total']
both = tot.get('identical', 0) + tot.get('value_differs', 0)
L = []
A = L.append
A('**Path A2 - Urban API, every school cell** (`verify_school.py`): for 40 measures x 6 collections x 7 race groups (and school totals) the staged per-school value is compared with the independently published Urban value; each school cell is classified (the aggregate cells of `verify_crdc.py` are sums of these).\n')
A('| Category | School cells | Meaning |\n|---|---|---|')
A(f"| identical | {tot.get('identical', 0):,} | both sources publish the value and they are equal |")
A(f"| value_differs | {tot.get('value_differs', 0):,} | both publish a value, different (listed below by cause) |")
A(f"| mine_only_zero_fill | {tot.get('mine_only_zero_fill', 0):,} | the CRDC file says no such program/event through a skip pattern (value 0); Urban has no value (not a disagreement; numerators unchanged, denominators include the school) |")
A(f"| mine_only_positive | {tot.get('mine_only_positive', 0):,} | positive CRDC value, no Urban value (schools Urban does not carry: placeholder ids 99997-99999; Urban data gaps) |")
A(f"| urban_only_positive | {tot.get('urban_only_positive', 0):,} | Urban has a positive value, staged has none (staged universe/mapping, listed below) |")
A(f"| urban_only_zero | {tot.get('urban_only_zero', 0):,} | Urban shows 0 where the staged cell is a reserve code (no effect on counts) |")
A(f"\nAmong the {both:,} school cells where both sources publish a value, **{100*tot.get('identical',0)/max(1,both):.2f}% are identical**.\n")
c = collections.Counter((x['mid'], x['year'], x['category']) for x in vs['listing'])
byc = collections.defaultdict(collections.Counter)
for (mid, y, cat), n in c.items():
    byc[cat][(mid, y)] += n
for cat, title in (('value_differs', 'value_differs'), ('mine_only_positive', 'mine_only_positive'), ('urban_only_positive', 'urban_only_positive')):
    A(f'**{title}: largest (measure, collection) groups**\n')
    A('| Measure | Collection | School cells |\n|---|---|---|')
    for (mid, y), n in byc[cat].most_common(14):
        A(f'| {mid} | {y} | {n} |')
    A('')
A('**Causes (each group above falls in one of these; the complete list of school ids is `verify_school_report.json` -> `listing`):**\n')
for t in (
    'Urban re-keys or drops CRDC schools without an NCES school id (SCHID 99997-99999: special programs, freshman academies; for example 2013-14 and 2015-16 Gering Freshman Academy and Gering Junior High both appear under NCESSCH 310009801000, so Urban shows one school value). The staged series keeps every CRDC school (they count at state and district level; they have no county or place).',
    'Urban publishes `teachers_fte_crdc` truncated to whole FTE (17.49 -> 17); the staged value keeps the CRDC decimals. Urban also truncates school finance dollars to whole dollars (63,646.98 -> 63,646). Comparison tolerance for these fields is 0.99.',
    'Urban data gaps: Algebra II 2017-18 is empty in Urban while the CRDC file has values (mine_only_positive for algebra2_enrolled 2018); finance 2011-12 exists in Urban but the 2011-12 finance columns are undefined without the layout PDF and are not staged (urban_only_positive for personnel_spending 2012).',
    'Universe: a high-school measure counts a school with positive counts even when its grade flags say it is not a 9-12 school; the Urban side keeps the CCD grade span. Differences affect denominators of hs measures by under 2%.',
    '2013-14 and 2015-16 small-cell codes (-2): the staged pipeline leaves a school out for a race when either sex cell is -2; Urban sometimes still shows a value (chronic absenteeism 2013-14: 33 school-race cells), which is why those years are lower bounds (finding topic-education-crdc-1).',
):
    A('* ' + t)
A('')
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); _a = sys.argv[:]; sys.argv = ['x']
import verify_crdc as V
sys.argv = _a
lst = collections.defaultdict(list)
for x in vs['listing']:
    lst[(x['mid'], x['year'], x['race'])].append(x)
vr = json.loads((T / 'verify_report.json').read_text(encoding='utf8')) if (T / 'verify_report.json').exists() else None
if vr:
    r = vr['results']
    attributed = unattr = 0; unattr_list = []
    cache_u = {}
    for b in vr['disagreements']:
        iid, lv, gid, race, y = b['key']; mid = b['mid']
        dn = float(b['staged_value']) - b['urban_num']
        if abs(dn) <= (0.99 if b['univ'] == 'sch' else 0.5):
            continue        # numerator agrees: only the denominator differs (zero-fill / universe), see the table above
        if y not in cache_u:
            cache_u[y] = V.ccd(V.CCDY[y])
        tot_ = 0.0
        for x in lst.get((mid, y, race if b['univ'] != 'sch' else 'all'), []):
            if (lv, gid) in V.units(cache_u[y].get(x['school']), x['school']):
                tot_ += (x['mine'] or 0.0) - (x['urban'] or 0.0)
        if abs(dn - tot_) <= (1.5 if b['univ'] == 'sch' else 0.5):
            attributed += 1
        else:
            unattr += 1; unattr_list.append(dict(key=b['key'], staged=b['staged_value'], urban=b['urban_num'], listed_schools_sum=tot_))
    nall = sum(1 for x in unattr_list if x['key'][3] == 'all'); nrace = len(unattr_list) - nall
    A(f"**Numerator disagreements of the aggregated sample (cells where the numerator differs by more than rounding): {attributed + unattr}. {attributed} are explained exactly (aggregate difference = sum of the school-level differences listed above for the unit). {unattr} are not attributed to a listed school: {nall} are race `all` rows (the staged `all` falls back to the CRDC TOT_ column when one race cell is a reserve code, Urban sums the seven races, so schools with one reserve-coded race count in staged `all` and not in Urban) and {nrace} are 2020-21 race rows with a difference of 1-12 students out of 5,000-22,000 (residual, listed in `verify_attributed.json`, cause not isolated).**")
    (T / 'verify_attributed.json').write_text(json.dumps(unattr_list, indent=1), encoding='utf8')
    A('')
    A(f"**Path A1 - Urban API, aggregated sample** (`verify_crdc.py`, seed 20261224): {vr['sample']:,} cells (all {vr['state_cells']:,} state cells + a seeded random sample of county, district, place and ZIP cells of {vr['candidates']:,} candidates). Numerators exactly equal: {r['num_exact']:,} ({100*r['num_exact']/r['n']:.1f}%); denominators exactly equal: {r['den_exact']:,} ({100*r['den_exact']/r['n']:.1f}%). Aggregate differences are sums of the school-level differences above (placeholder-id schools, zero-fill denominators, re-keyed schools, hs universe) except the 49 numerator cells named above. Additivity: state = sum of districts in {vr['additivity']['state_vs_district_ok']:,} of {vr['additivity']['state_vs_district_checked']:,} cells (the 2 exceptions are teachers_certified_share FTE sums for 2016 and 2018 that differ by 0.5-0.7 FTE because district values are rounded to one decimal), sum of counties <= state in {vr['additivity']['county_le_state_ok']:,} of {vr['additivity']['county_le_state_checked']:,}.")
(T / 'verify_explained.md').write_text('\n'.join(L), encoding='utf8')
print('written')
