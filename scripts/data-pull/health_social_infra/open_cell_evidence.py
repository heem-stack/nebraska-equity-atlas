"""Evidence per (indicator, level, table family) for data-integrity's 'open cells' list: what is SERVED (a row exists: published or suppressed with reason) and why suppressed cells are suppressed
(the indicator's own universe < 100), so the coverage allow-list is accurate.  Reads coverage-handoff/data-gap-health.md (their list) + my manifest files.
Usage: python -I open_cell_evidence.py  -> <notes>/coverage-handoff/data-gap-health-evidence.md"""
import collections, json, os, re, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
NOTES = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/coverage-handoff'
lst = []
for line in open(os.path.join(NOTES, 'data-gap-health.md'), encoding='utf-8'):
    m = re.match(r'\|\s*(\S+)\s*\|\s*(state|county|place|zcta|tract)\s*\|\s*(\d+)\s*\|', line)
    if m: lst.append((m.group(1), m.group(2), int(m.group(3))))
want = {(i, l) for i, l, _ in lst}
man = json.load(open(os.path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'health_social_infra.json'), encoding='utf-8'))
ALIAS = {'acs_snap_receipt_rate': 'acs5_snap_receipt_pct'}
st = collections.defaultdict(lambda: collections.Counter())
den = collections.defaultdict(lambda: [10**9, 0, 0])  # min suppressed denominator, max suppressed denominator, n suppressed with den>=100
for fn in man['files']:
    for r in json.load(open(os.path.join(ROOT, 'public', 'data', fn), encoding='utf-8')):
        k = (r['indicator_id'], r['geography_level'])
        if k not in want: continue
        c = st[k]; c['rows'] += 1
        if r['suppressed']:
            c['suppressed:' + str(r.get('suppression_reason'))] += 1
            d = r.get('denominator')
            if d is not None:
                v = den[k]; v[0] = min(v[0], d); v[1] = max(v[1], d); v[2] += d >= 100
        else: c['published'] += 1
FAMILY = {'b18101': 'B18101 disability: universe = the age band (<18 / 18-64 / 65+) of the race table, not the race-table total',
          'b17010': 'B17010 family poverty: universe = families (child poverty = families with related children; single-mother = female-householder families with children)',
          'b11001': 'B11001 household type: universe = households of that race', 'b22003': 'B22003: universe = households (SNAP) / SNAP or poor households; All only',
          'b27002': 'B27002/B27003/C27007: universe = civilian non-institutional persons; All only (no race iteration)', 'b27003': 'same', 'c27007': 'same',
          'b19057': 'B19057 households; All only', 'b09010': 'B09010 children in households; All only', 'b09005': 'B09005 children; All only',
          'c27001': 'C27001/B27001 persons (under-19 / 19-64 age bands)', 'b28009': 'B28009 persons in households', 'b28003': 'B28003 households', 'b28002': 'B28002 households',
          'b25044': 'B25044 occupied housing units (renter/owner subsets)', 'b08201': 'B08201 households', 'b08141': 'B08141 workers', 'b08303': 'B08303 workers not working from home',
          'b25047': 'B25047 ALL housing units (occupied + vacant)', 'b25051': 'B25051 ALL housing units', 'b25040': 'B25040 occupied housing units', 'b10051': 'B10051 grandparents living with grandchildren',
          'commute': 'B08105A-I / B08301 workers 16+', 'snap': 'B22005A-I households / B22003', 'sahie': 'SAHIE modeled'}
def fam(i):
    for k, v in FAMILY.items():
        if k in i: return v
    return ''
out = ['# Evidence for open cells - data-gap-health (generated; served = a row exists)\n',
       'Level place/tract: files carry PUBLISHED estimates only (suppressed place/tract rows are not emitted); the rest of the gap there is vintages not yet assembled/pulled (see status column).\n',
       '| indicator | level | their open cells | rows served | published | suppressed (reason: n) | suppressed rows with denominator>=100 | family / universe |', '|---|---|---|---|---|---|---|---|']
for i, l, n in lst:
    k = (i, l); c = st.get(k)
    if not c: out.append(f'| {i} | {l} | {n} | 0 | 0 | - | - | {fam(i)} |'); continue
    sup = ', '.join(f'{a.split(":")[1]}: {b}' for a, b in c.items() if a.startswith('suppressed:'))
    out.append(f'| {i} | {l} | {n} | {c["rows"]} | {c["published"]} | {sup or "-"} | {den[k][2] if k in den else 0} | {fam(i)} |')
open(os.path.join(NOTES, 'data-gap-health-evidence.md'), 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print(len(lst), 'list rows;', len(out) - 4, 'evidence rows')
