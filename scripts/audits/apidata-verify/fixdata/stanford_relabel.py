"""Package 4: Stanford Open Policing Project, Nebraska statewide file (ne_statewide_2020_04_01.csv; stacks.stanford.edu / openpolicing.stanford.edu).
Served stop_count / search_rate race 'other' is actually Stanford's 'asian/pacific islander' bucket. Re-aggregates the source file and writes
relabel_map.json, rows.json (relabeled rows, race 'asian'), rows_optional_other_and_aian.json (the Stanford 'other' bucket split by raw_Race).
Usage: python -I stanford_relabel.py <out_dir>   (about 2 minutes: streams 9.03M rows)"""
import csv, collections, json, os, sys
OUT = sys.argv[1]
P = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/stanford_dl/x/ne_statewide_2020_04_01.csv'
rd = csv.reader(open(P, encoding='utf-8', newline='')); h = next(rd)
ir, iw, isc, idt = h.index('subject_race'), h.index('raw_Race'), h.index('search_conducted'), h.index('date')
A = collections.defaultdict(lambda: [0, 0, 0])  # n, searched, search_known
RAW2SLUG = {'Native American - Alaskan': 'aian', 'NatAmerican': 'aian', 'Other': 'other'}
tot = 0; years = collections.Counter()
for r in rd:
    if len(r) <= iw: continue
    tot += 1; y = r[idt][:4]; years[y] += 1
    sr = r[ir]; groups = [sr]
    if sr == 'other': groups.append('raw:' + RAW2SLUG[r[iw]])
    for g in groups:
        for per in ('all', y):
            a = A[(per, g)]; a[0] += 1
            if r[isc] == 'TRUE': a[1] += 1; a[2] += 1
            elif r[isc] == 'FALSE': a[2] += 1
SRC = 'Stanford Open Policing Project, Nebraska statewide traffic stops (ne_statewide_2020_04_01.csv)'
VINT = 'Stanford Open Policing Project data release 2020-04-01; stops 2002-2016 (first stop year %s, last %s); %d stop records' % (min(k for k in years if k), max(k for k in years if k), tot)
def mk(iid, label, race, rl, year, val, unit, num=None, den=None):
    return {'indicator_id': iid, 'indicator': label, 'domain': 'criminal_justice', 'geography_level': 'state', 'geography_id': '31', 'geography_name': 'Nebraska', 'race_group': race, 'raceth_label': rl,
            'year': year, 'period': str(year), 'value': val, 'unit': unit, 'numerator': num, 'denominator': den, 'moe': None, 'suppressed': False, 'suppression_reason': None, 'quality_flag': None, 'source': SRC, 'vintage': VINT, 'pulled_by': 'stat-apidata-fixdata'}
def pair(g, race, rl):
    n, s, sn = A[('all', g)]
    return [mk('stop_count', 'Traffic stops', race, rl, '2002-2016', n, 'count'),
            mk('search_rate', 'Search rate among traffic stops', race, rl, '2002-2016', round(s / sn * 100, 3), 'percent_0_100', s, sn)]
asian = pair('asian/pacific islander', 'asian', 'Asian / Pacific Islander (Stanford A/PI bucket)')
other_all = pair('other', 'other', 'Other incl. Native American (Stanford "other" bucket)')
aian = pair('raw:aian', 'aian', 'Native American / Alaska Native (Stanford raw_Race)')
oth = pair('raw:other', 'other', 'Other (Stanford raw_Race "Other")')
os.makedirs(OUT, exist_ok=True)
json.dump(asian, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
json.dump(other_all + aian + oth, open(os.path.join(OUT, 'rows_optional_other_and_aian.json'), 'w'), indent=1)
# served values for the map
served = {('stop_count', 'other'): 89704, ('search_rate', 'other'): 2.058}
relabel = [{'indicator_id': 'stop_count', 'geography_level': 'state', 'geography_id': '31', 'year': '2002-2016', 'old_race_group': 'other', 'new_race_group': 'asian', 'new_raceth_label': 'Asian / Pacific Islander (Stanford A/PI bucket)', 'served_value': 89704, 'source_value_asian_pi': A[('all', 'asian/pacific islander')][0], 'source_value_stanford_other': A[('all', 'other')][0]},
           {'indicator_id': 'search_rate', 'geography_level': 'state', 'geography_id': '31', 'year': '2002-2016', 'old_race_group': 'other', 'new_race_group': 'asian', 'new_raceth_label': 'Asian / Pacific Islander (Stanford A/PI bucket)', 'served_value': 2.058, 'source_value_asian_pi': round(A[('all', 'asian/pacific islander')][1] / A[('all', 'asian/pacific islander')][2] * 100, 3), 'source_value_stanford_other': round(A[('all', 'other')][1] / A[('all', 'other')][2] * 100, 3)}]
json.dump(relabel, open(os.path.join(OUT, 'relabel_map.json'), 'w'), indent=1)
chk = {'total_rows': tot, 'by_group_all': {g: A[('all', g)] for (p, g) in A if p == 'all'}, 'y2016_black': A[('2016', 'black')], 'y2016_white': A[('2016', 'white')], 'years': sorted(years.items())[:2] + sorted(years.items())[-2:]}
chk['search_rate_2016_black'] = round(A[('2016', 'black')][1] / A[('2016', 'black')][2] * 100, 3); chk['search_rate_2016_white'] = round(A[('2016', 'white')][1] / A[('2016', 'white')][2] * 100, 3)
print(json.dumps(chk, indent=1)); print(json.dumps(relabel, indent=1))
