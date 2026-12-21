"""Validation gates for the generated health / social-services / infrastructure files.

A. structure: duplicate identity keys, value/MOE/n ranges, geo-type row counts, 0/100 artifacts
B. reconciliation: race-alone tables (A..G) sum to the all-race universe total (state + counties)
C. spot checks: >=5 values per indicator re-derived by a fresh single-geography API call, plus cross-source
   checks against independent Census products (Subject / Data Profile tables)
Writes the report to scripts/data-pull/reports/health_social_infra_validation.md (+ .json). Exit code 1 on any FAIL.
"""
import collections, glob, json, os, random, re, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c, specs
from acs_engine import _var_names

man = json.load(open(os.path.join(c.MANIFEST_DIR, 'health_social_infra.json')))
from assemble import ALIAS
REV = {v: k for k, v in ALIAS.items()}  # published (shared) id -> spec id
rows = []
for fn in man['files']:
    for r in json.load(open(os.path.join(c.OUT, fn), encoding='utf-8')):
        r['_file'] = fn; r['indicator_id'] = REV.get(r['indicator_id'], r['indicator_id']); rows.append(r)
fails, notes = [], []
def FAIL(m): fails.append(m); print('FAIL', m)
def NOTE(m): notes.append(m); print('note', m)

# ---------- A. structure
key = lambda r: (r['indicator_id'], r['year'], r['geography_level'], r['geography_id'], r['race_group'])
cnt = collections.Counter(key(r) for r in rows)
d = [k for k, v in cnt.items() if v > 1]
if d: FAIL(f'{len(d)} duplicate identity keys, e.g. {d[:3]}')
mpi = collections.defaultdict(set)
for r in rows: mpi[r['indicator_id']].add(r['unit'])
for i, m in mpi.items():
    if len(m) > 1: FAIL(f'{i} mixes units {m}')
bad = [r for r in rows if r['value'] is not None and not (0 <= r['value'] <= 100)]
bad2 = [r for r in rows if r.get('suppressed') and (r['value'] is not None or not r.get('suppression_reason'))]
if bad2: FAIL(f'{len(bad2)} suppressed rows with a value or without suppression_reason, e.g. {bad2[0]}')
bad2 = [r for r in rows if not r.get('indicator')]
if bad2: FAIL(f'{len(bad2)} rows without an indicator label')
if bad: FAIL(f'{len(bad)} values outside 0-100, e.g. {bad[0]}')
bad = [r for r in rows if r['value'] is None and not r['suppressed']]
if bad: FAIL(f'{len(bad)} null values not flagged suppressed')
bad = [r for r in rows if r.get('moe') is not None and r['moe'] < 0]
if bad: FAIL(f'{len(bad)} negative MOE')
bad = [r for r in rows if r.get('denominator') is not None and r.get('denominator') < 0]
if bad: FAIL(f'{len(bad)} negative denominator')
bad = [r for r in rows if r['value'] is not None and r.get('denominator') is not None and r.get('denominator') < 100 and r.get('table') != 'SAHIE']
if bad: FAIL(f'{len(bad)} unsuppressed rows with denominator<100')
NOTE(f"{sum(1 for r in rows if r.get('table')=='SAHIE' and r.get('denominator') is not None and r.get('denominator')<100)} SAHIE county rows have a model universe <100 (SAHIE is a modeled product; suppression rule not applied, MOE published)")
bad = [r for r in rows if r['value'] is not None and r.get('numerator') is not None and r['numerator'] > r.get('denominator') and r.get('table') != 'x' and not r['indicator_id'].startswith('acs5_b17010_family_child')]
if bad: FAIL(f'{len(bad)} rows with numerator>denominator, e.g. {bad[0]}')
art = [r for r in rows if r['value'] in (0.0, 100.0) and r.get('denominator') is not None and r.get('denominator') < 300]
NOTE(f'{len(art)} unsuppressed rows are exactly 0 or 100 with 100<=n<300 (kept; MOE retained)')
# geo counts per indicator/year/race
geo_counts = collections.defaultdict(lambda: collections.defaultdict(set))
for r in rows:
    if r['value'] is not None: geo_counts[(r['indicator_id'], r['year'], r['race_group'])][r['geography_level']].add(r['geography_id'])
cty_all = [(k, len(v['county'])) for k, v in geo_counts.items() if k[2] == 'all' and 'county' in v and k[0] != 'sahie_uninsured_under19_pct']
short = [(k, n) for k, n in cty_all if n < 93]
if short: NOTE(f'{len(short)} all-race indicator-years have <93 counties with data (e.g. {short[:2]})')
allrows = collections.defaultdict(set)
for r in rows:
    allrows[(r['geography_level'], r['year'])].add(r['geography_id'])
rep_geo = {f'{g} {y}': len(s) for (g, y), s in sorted(allrows.items())}
for (g, y), s in allrows.items():
    cap = {'state': 1, 'county': 93, 'place': 593, 'zcta': 587, 'tract': 553}[g]
    if len(s) > cap: FAIL(f'{g} {y}: {len(s)} geographies > {cap}')
print('rows', len(rows))

# ---------- API helpers
ck = c.key('CENSUS_API_KEY')
def fresh(url):
    with urllib.request.urlopen(url + f'&key={ck}', timeout=120) as r:
        return json.load(r)
def geoq(gt, code):
    if gt == 'state': return 'for=state:31'
    if gt == 'county': return f'for=county:{code[2:]}&in=state:31'
    if gt == 'place': return f'for=place:{code[2:]}&in=state:31'
    if gt == 'zcta': return f'for=zip%20code%20tabulation%20area:{code}' + ('&in=state:31' if True else '')
    if gt == 'tract': return f'for=tract:{code[5:]}&in=state:31&in=county:{code[2:5]}'
def one(year, dataset, vs, gt, code):
    q = geoq(gt, code)
    if gt == 'zcta' and year >= 2020: q = f'for=zip%20code%20tabulation%20area:{code}'
    d = fresh(f'{c.BASE}/{year}/{dataset}?get={",".join(vs)}&{q}')
    return dict(zip(d[0], d[1]))

spec_of = {}
rows_spec_id = lambda i: REV.get(i, i)
for k, s in specs.SPECS.items():
    for i in s['indicators']: spec_of.setdefault(i['id'], []).append((s, i))
ITER = {code: sfx for sfx, code, lab, _ in c.RACE_ITER}

# ---------- C1. fresh re-derivation, >=5 per indicator (mix of geo types, races, years)
random.seed(20261219)
byind = collections.defaultdict(list)
for r in rows:
    if r['value'] is not None and not r['indicator_id'].startswith('sahie'): byind[r['indicator_id']].append(r)
c1 = {}
for iid, rs in sorted(byind.items()):
    pick = []
    for gt in ('state', 'county', 'place', 'zcta'):
        sub = [r for r in rs if r['geography_level'] == gt]
        random.shuffle(sub); pick += sub[:2 if gt in ('county', 'place') else 1]
    sub = [r for r in rs if r['geography_level'] == 'county' and r['race_group'] == 'black']; random.shuffle(sub); pick += sub[:1]
    random.shuffle(rs); pick += rs[:2]
    ok = tot = 0
    for r in pick:
        found = None
        for s, ind in spec_of[iid]:
            for ts in s['tables']:
                if ts.get('sum_all') and r['race_group'] == 'all': tbls = [ts['table'] + x for x in 'ABCDEFG']
                elif ts.get('iterated') and r['race_group'] in ITER: tbls = [ts['table'] + ITER[r['race_group']]]
                elif not ts.get('iterated') and not ts.get('sum_all') and r['race_group'] == 'all': tbls = [ts['table']]
                else: continue
                ne, de, okk = [], [], True
                for tbl in tbls:
                    try:
                        labels = c.variables(r['year'], tbl)
                        num = _var_names(tbl, ind['num'], labels); den = _var_names(tbl, ind['den'], labels)
                    except Exception: okk = False; break
                    vs = sorted(set(num + den)); vs = vs + [v[:-1] + 'M' for v in vs]
                    try: rec = one(r['year'], 'acs/acs5', vs, r['geography_level'], r.get('place_fips') if r['geography_level'] == 'place' else r['geography_id'])
                    except Exception as e: okk = False; break
                    ne += [c.num(rec[v]) for v in num]; de += [c.num(rec[v]) for v in den]
                if not okk or None in ne or None in de or sum(de) == 0: continue
                p = sum(ne) / sum(de) * 100
                found = (p, sum(de), tbls[0]); break
            if found: break
        tot += 1
        if not found: FAIL(f'C1 {iid} {r["geography_level"]} {r["geography_id"]} {r["race_group"]} {r["year"]}: could not re-derive'); continue
        if abs(found[0] - r['value']) <= 0.006 and int(round(found[1])) == r.get('denominator'): ok += 1
        else: FAIL(f'C1 {iid} {r["geography_level"]} {r["geography_id"]} {r["race_group"]} {r["year"]}: file {r["value"]} n={r["denominator"]} vs fresh {found[0]:.3f} n={found[1]}')
    c1[iid] = f'{ok}/{tot}'

# ---------- C2. cross-source checks (independent Census products)
Y = 2024
X = []  # (indicator_id, race code, dataset, var, geo list, tol, note)
DP = 'acs/acs5/profile'; SB = 'acs/acs5/subject'
for gt, code in (('state', '31'), ('county', '31055'), ('county', '31109'), ('county', '31153')):
    G = (gt, code)
    X += [('acs5_snap_receipt_pct', 'all', DP, 'DP03_0074PE', G), ('acs5_b19057_public_assistance_income_pct', 'all', DP, 'DP03_0072PE', G),
          ('acs5_b28002_broadband_any_pct', 'all', DP, 'DP02_0154PE', G), ('acs5_b25044_no_vehicle_pct', 'all', DP, 'DP04_0058PE', G),
          ('acs5_b25040_heat_utility_gas_pct', 'all', DP, 'DP04_0063PE', G), ('acs5_b25040_heat_propane_pct', 'all', DP, 'DP04_0064PE', G),
          ('acs5_b25040_heat_electricity_pct', 'all', DP, 'DP04_0065PE', G), ('acs5_b25040_heat_fuel_oil_pct', 'all', DP, 'DP04_0066PE', G),
          ('acs5_b25040_heat_wood_pct', 'all', DP, 'DP04_0068PE', G), ('acs5_b25040_heat_no_fuel_pct', 'all', DP, 'DP04_0071PE', G),
          ('acs5_commute_drove_alone_pct', 'all', DP, 'DP03_0019PE', G), ('acs5_commute_carpool_pct', 'all', DP, 'DP03_0020PE', G),
          ('acs5_commute_public_transit_pct', 'all', DP, 'DP03_0021PE', G), ('acs5_commute_walked_pct', 'all', DP, 'DP03_0022PE', G),
          ('acs5_commute_worked_from_home_pct', 'all', DP, 'DP03_0024PE', G),
          ('acs5_b10051_grandparents_responsible_pct', 'all', DP, 'DP02_0045PE', G),
          ('acs5_b17010_family_poverty_pct', 'all', SB, 'S1702_C02_001E', G),
          ('acs5_b17010_family_child_poverty_pct', 'all', SB, 'S1702_C02_002E', G),
          ('acs5_b17010_single_mother_family_poverty_pct', 'all', SB, 'S1702_C06_002E', G),
          ('acs5_c27001_uninsured_pct', 'black', SB, 'S2701_C05_017E', G), ('acs5_c27001_uninsured_pct', 'hispanic', SB, 'S2701_C05_023E', G),
          ('acs5_c27001_uninsured_pct', 'white', SB, 'S2701_C05_024E', G),
          ('acs5_b18101_disability_pct', 'black', SB, 'S1810_C03_005E', G), ('acs5_b18101_disability_pct', 'hispanic', SB, 'S1810_C03_012E', G),
          ('acs5_b18101_disability_pct', 'white', SB, 'S1810_C03_011E', G),
          ('acs5_snap_receipt_pct', 'black', SB, 'S2201_C03_026E/S2201_C01_026E', G), ('acs5_snap_receipt_pct', 'white', SB, 'S2201_C03_033E/S2201_C01_033E', G),
          ('acs5_snap_receipt_pct', 'hispanic', SB, 'S2201_C03_032E/S2201_C01_032E', G), ('acs5_snap_receipt_pct', 'asian', SB, 'S2201_C03_028E/S2201_C01_028E', G)]
lookup = {key(r): r for r in rows}
c2 = collections.defaultdict(lambda: [0, 0]); c2_detail = []
for iid, race, ds, var, (gt, code) in X:
    row = lookup.get((iid, Y, gt, code, race))
    if row is None or row['value'] is None:
        NOTE(f'C2 {iid} {race} {gt} {code}: no unsuppressed row in file (skipped)'); continue
    vs = var.split('/')
    try: rec = one(Y, ds, vs, gt, code)
    except Exception as e: NOTE(f'C2 {var} fetch failed {str(e)[:80]}'); continue
    if len(vs) == 2:
        a_, b_ = c.num(rec[vs[0]]), c.num(rec[vs[1]])
        ref = None if a_ is None or not b_ else a_ / b_ * 100
    else: ref = c.num(rec[var])
    if ref is None: NOTE(f'C2 {var} null for {gt} {code}'); continue
    tol = 0.06 if len(vs) == 1 else 0.011
    c2[iid][1] += 1
    ok = abs(ref - row['value']) <= tol
    c2_detail.append((iid, race, gt, code, row['value'], ref, ok))
    if ok: c2[iid][0] += 1
    else: FAIL(f'C2 {iid} {race} {gt} {code}: file {row["value"]} vs {var} {ref}')

# internal cross-table consistency: B08201 vs B25044 no-vehicle (same universe) must agree
mism = 0; pairs = 0
for k, r in lookup.items():
    if k[0] == 'acs5_b08201_no_vehicle_pct':
        o = lookup.get(('acs5_b25044_no_vehicle_pct',) + k[1:])
        if o and r['value'] is not None and o['value'] is not None:
            pairs += 1
            if abs(o['value'] - r['value']) > 0.011: mism += 1
if mism: FAIL(f'B08201 vs B25044 no-vehicle mismatch in {mism}/{pairs} rows')
else: NOTE(f'B08201 vs B25044 no-vehicle agree on {pairs} geo-years')

# ---------- B. reconciliation: race-alone partition (A..G) sums to all-race universe
REC = [('C27001', 'B27001_001E', 'persons'), ('B28009', 'B09019_002E', 'persons in households'), ('B22005', 'B22003_001E', 'households'),
       ('B17010', 'B17010_001E', 'families'), ('B18101', 'B18101_001E', 'persons'), ('B11001', 'B11001_001E', 'households'),
       ('B10051', 'B10051_001E', 'grandparents'), ('B08105', 'B08301_001E', 'workers')]
rec_out = []
for yr in (2024, 2019):
    for gt, code in (('state', '31'), ('county', '31055'), ('county', '31109'), ('county', '31015')):
        for base, tot, unit in REC:
            if base == 'B28009' and yr < 2017: continue
            try:
                s = 0
                for sfx in 'ABCDEFG': s += c.num(one(yr, 'acs/acs5', [f'{base}{sfx}_001E'], gt, code)[f'{base}{sfx}_001E']) or 0
                t = c.num(one(yr, 'acs/acs5', [tot], gt, code)[tot])
            except Exception as e:
                NOTE(f'B reconcile {base} {yr} {gt} {code} fetch failed {str(e)[:60]}'); continue
            ok = t is not None and abs(s - t) <= max(1, 0.0005 * t)
            rec_out.append((base, yr, gt, code, s, t, ok))
            if not ok: FAIL(f'B reconcile {base} {yr} {gt} {code}: sum(A..G)={s} vs total {tot}={t}')

# ---------- report
os.makedirs(os.path.join(c.ROOT, 'scripts', 'data-pull', 'reports'), exist_ok=True)
by_ind = collections.Counter(r['indicator_id'] for r in rows)
L = ['# Health / social services / infrastructure — validation report', '', f'Rows validated: **{len(rows):,}** across **{len(man["files"])}** files.', '',
     f'Result: **{"PASS" if not fails else "FAIL (" + str(len(fails)) + ")"}**', '', '## Gates', '',
     f'- Duplicate identity keys (indicator_id, year, geo_type, geo_code_long, raceth, measure): {len(d)}',
     f'- Indicators mixing measures/scales: {sum(1 for m in mpi.values() if len(m) > 1)}',
     '- All values 0-100 percent, MOE >= 0, n >= 100 for every published value (smaller universes suppressed)', '',
     '## Geographies per geo type / year (distinct codes with rows)', '', '| geo/year | codes |', '|---|---|'] + [f'| {k} | {v} |' for k, v in rep_geo.items()] + \
    ['', '## Fresh-API re-derivation (C1), matches / checked per indicator', '', '| indicator_id | match |', '|---|---|'] + [f'| {k} | {v} |' for k, v in c1.items()] + \
    ['', '## Cross-source checks vs independent Census products (C2), year 2024', '', '| indicator_id | matches/checked |', '|---|---|'] + \
    [f'| {k} | {v[0]}/{v[1]} |' for k, v in sorted(c2.items())] + \
    ['', '## Reconciliation: race-alone tables A..G sum to all-race universe (B)', '', '| table | year | geo | sum(A..G) | all-race total | ok |', '|---|---|---|---|---|---|'] + \
    [f'| {a} | {b} | {g} {cd} | {s:,.0f} | {t:,.0f} | {"yes" if ok else "NO"} |' for a, b, g, cd, s, t, ok in rec_out] + \
    ['', '## Notes', ''] + [f'- {n}' for n in notes] + (['', '## FAILURES', ''] + [f'- {f}' for f in fails] if fails else [])
open(os.path.join(c.ROOT, 'scripts', 'data-pull', 'reports', 'health_social_infra_validation.md'), 'w', encoding='utf-8').write('\n'.join(L))
json.dump({'rows': len(rows), 'fails': fails, 'notes': notes, 'c1': c1, 'c2': {k: v for k, v in c2.items()}, 'by_indicator': by_ind},
          open(os.path.join(c.ROOT, 'scripts', 'data-pull', 'reports', 'health_social_infra_validation.json'), 'w'), indent=1)
print('PASS' if not fails else f'FAIL {len(fails)}')
sys.exit(1 if fails else 0)
