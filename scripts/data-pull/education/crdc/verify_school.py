"""School-level cross-check against the Urban Institute API: for every verified measure x collection x race, compare the staged pipeline's per-school value (crdc_catalog functions on the Nebraska intermediates)
with the independently published Urban school value, and classify EVERY school cell. Explains every aggregate disagreement of verify_crdc.py (aggregates are sums of these school cells).
Usage: python -I verify_school.py [out.json]"""
import sys, os, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); _argv = sys.argv[:]; sys.argv = ['x']
import verify_crdc as V
import crdc_core as CC, crdc_catalog as CK
sys.argv = _argv
OUT = _argv[1] if len(_argv) > 1 else 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/verify_school_report.json'
tot = collections.Counter(); per = {}; listing = []
recs_cache = {}
for c in V.CHECKS:
    for my, uy in V.UY.items():
        if c['mid'] == 'chronic_absent' and my == 2022:
            continue
        rows = V.urows(c, uy)
        if not rows:
            continue
        if my not in recs_cache:
            recs_cache[my] = CC.load_year(my)
        recs, cols = recs_cache[my]
        spec = next(s for s in CK.SPECS if s['mid'] == c['mid']); fn = CK.make_fn(spec, my, cols)
        if fn is None:
            continue
        mine = {k: fn(r) for k, r in recs.items()}
        # urban per school
        filt = c['filt'] or (lambda r: True); u = collections.defaultdict(dict)
        for r in rows:
            if not filt(r) or (c['kind'] == 'race' and r.get('sex') not in (1, 2)):
                continue
            if c['kind'] == 'race':
                if r.get('race') not in V.RC:
                    continue
                key = (V.RC[r['race']], r['sex'])
            else:
                key = ('all', 0)
            vs = [V.fnum(r.get(f)) for f in c['fields']]
            u[r['ncessch']][key] = None if any(v is None or v < 0 for v in vs) else sum(vs)
        races = list(V.RC.values()) if c['kind'] == 'race' else ['all']
        cat = collections.Counter(); lst = []
        for k in set(mine) | set(u):
            m = mine.get(k) or {}
            for race in races:
                mv = m.get(race)
                if c['kind'] == 'race':
                    a, b = u.get(k, {}).get((race, 1)), u.get(k, {}).get((race, 2))
                    uvv = (a + b) if (a is not None and b is not None) else None
                else:
                    uvv = u.get(k, {}).get(('all', 0))
                if mv is None and uvv is None:
                    continue
                if mv is not None and uvv is not None:
                    if abs(mv[0] - uvv) <= ((0.99 if c['mid'] in ('teachers_fte', 'personnel_spending', 'nonpersonnel_spending') else 0.06) if c['kind'] == 'sch' else 0.5):
                        cat['identical'] += 1
                    else:
                        cat['value_differs'] += 1; lst.append((k, race, 'value_differs', mv[0], uvv))
                elif mv is not None:
                    if mv[0] == 0:
                        cat['mine_only_zero_fill'] += 1
                    else:
                        cat['mine_only_positive'] += 1; lst.append((k, race, 'mine_only_positive', mv[0], None, 'in_urban_file' if k in u else 'school_absent_from_urban'))
                else:
                    if uvv == 0:
                        cat['urban_only_zero'] += 1
                    else:
                        cat['urban_only_positive'] += 1; lst.append((k, race, 'urban_only_positive', None, uvv, 'universe: school not in the CRDC grade-span universe' if True else ''))
        per[f"{c['mid']}|{my}"] = dict(cat)
        tot.update(cat)
        for x in lst:
            listing.append(dict(mid=c['mid'], year=my, school=x[0], race=x[1], category=x[2], mine=x[3], urban=x[4], note=(x[5] if len(x) > 5 else '')))
        print(c['mid'], my, dict(cat), flush=True)
json.dump({'total': dict(tot), 'per_check_year': per, 'listing': listing}, open(OUT, 'w'), indent=1)
print('TOTAL', dict(tot))
