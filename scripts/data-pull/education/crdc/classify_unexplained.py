"""Classify the cells verify_crdc.py leaves UNEXPLAINED (read-only; compares the staged CRDC build with the Urban Institute CRDC re-publication school by school).
Usage: python -I classify_unexplained.py <verify_report.json> <out.json>
For every UNEXPLAINED cell the difference between the staged value and the Urban value is decomposed by school into
  A  schools the build counts and Urban does not,  B  schools Urban counts and the build does not,  C  schools both count with different numbers.
Every school in A, B or C gets a named reason; a school that cannot be given one is `UNKNOWN`. A cell is `real` only when UNKNOWN schools remain.
Reasons: SCHOOL_SET (school not in Urban's file, a CRDC-only id 9999x, or not in the CCD directory), URBAN_NO_ENROLL, URBAN_RESERVE_ZERO (Urban reserve code where the CRDC file says 0 through a
skip pattern and the build zero-fills), URBAN_RESERVE_VALUE (Urban reserve code, build has a non-zero value), UNIVERSE_HS_A (CCD highest grade < 9 but the CRDC grade flags / a positive count keep the
school), UNIVERSE_HS_B (CCD highest grade >= 9 but the CRDC grade flags say no grades 9-12 and no positive count), MINE_RESERVE (build has no value for a race cell where Urban has one),
ALL_POOLED (the `all` cell: Urban needs all 14 race x sex cells valid, the build pools the cells a school reports), VALUE_DIFF (both count the school, numbers differ).
"""
import sys, os, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
rep, outp = sys.argv[1], sys.argv[2]
sys.argv = [sys.argv[0]]
import verify_crdc as V
import crdc_core as CC, crdc_catalog as CK

d = json.load(open(rep, encoding='utf-8'))
unx = [x for x in d['disagreements'] if x['status'] == 'UNEXPLAINED']
need = collections.defaultdict(list)
for x in unx:
    need[(x['mid'], x['key'][4])].append(x)
recs_cache = {}; res = []; enr_cache = {}; VD = collections.defaultdict(list)
CH = {c['mid']: c for c in V.CHECKS}


def urban_school_vals(c, uy):
    rows = V.urows(c, uy) or []
    ncmap = {(r.get('crdc_id') or r['ncessch']): r['ncessch'] for r in rows}   # school identity = crdc_id
    if c['kind'] == 'sch':
        out = {}
        for r in rows:
            vs = [V.fnum(r.get(f)) for f in c['fields']]
            if any(v is None or v < 0 for v in vs):
                continue
            out[r.get('crdc_id') or r['ncessch']] = sum(vs)
        return out, set(ncmap), ncmap
    filt = c['filt'] or (lambda r: True); tmp = collections.defaultdict(dict)
    for r in rows:
        if not filt(r) or r.get('race') not in V.RC or r.get('sex') not in (1, 2):
            continue
        vs = [V.fnum(r.get(f)) for f in c['fields']]
        tmp[r.get('crdc_id') or r['ncessch']][(V.RC[r['race']], r['sex'])] = (None if any(v is None or v < 0 for v in vs) else sum(vs))
    sv = {}
    for nc, m in tmp.items():
        for slug in V.RC.values():
            a, b = m.get((slug, 1)), m.get((slug, 2))
            sv.setdefault(nc, {})[slug] = (a + b) if (a is not None and b is not None) else None
        vals = [sv[nc][s] for s in V.RC.values()]
        sv[nc]['all'] = sum(vals) if all(v is not None for v in vals) else None
    return sv, set(ncmap), ncmap


def urban_enroll(uy):
    if uy not in enr_cache:
        er = V.get_all(V.RS.format(e='enrollment/' + f'{uy}/race/sex')); t = collections.defaultdict(dict)
        for r in er:
            if r.get('race') in V.RC and r.get('sex') in (1, 2) and r.get('disability') in (99, None) and r.get('lep') in (99, None):
                v = V.fnum(r.get('enrollment_crdc')); t[r.get('crdc_id') or r['ncessch']][(V.RC[r['race']], r['sex'])] = (v if v is not None and v >= 0 else None)
        ev = {}
        for nc, m in t.items():
            for slug in V.RC.values():
                a, b = m.get((slug, 1)), m.get((slug, 2)); ev.setdefault(nc, {})[slug] = (a + b) if (a is not None and b is not None) else None
            vals = [ev[nc][s] for s in V.RC.values()]; ev[nc]['all'] = sum(vals) if all(v is not None for v in vals) else None
        enr_cache[uy] = ev
    return enr_cache[uy]


for (mid, my), cells in sorted(need.items()):
    c = CH[mid]; uy = V.UY[my]
    if my not in recs_cache:
        recs_cache[my] = CC.load_year(my)
    recs, cols = recs_cache[my]
    spec = next(sp for sp in CK.SPECS if sp['mid'] == mid); fn = CK.make_fn(spec, my, cols)
    mv = {k: fn(r) for k, r in recs.items()} if fn else {}
    sv, uid, ncmap = urban_school_vals(c, uy); dirx = V.ccd(V.CCDY[my])
    ev = urban_enroll(uy) if c['kind'] == 'race' else None
    for x in cells:
        iid, lv, gid, race, _ = x['key']
        reasons = collections.Counter(); dn = dd = 0.0; unk = []
        keys = set(mv) | set(sv) if c['kind'] == 'race' else set(mv) | set(sv)
        for k in keys:
            nc_ = ncmap.get(k, k); dd_k = dirx.get(nc_)
            inunit = (lv, gid) in V.units(dd_k, nc_)                 # Urban places the school through its real NCES id
            inunit_m = (lv, gid) in V.units(dirx.get(k), k)          # the build places it through the CCD record of the CRDC key itself (a placeholder id has none)
            if not inunit and not inunit_m:
                continue
            # --- build side
            mo = mv.get(k); mrow = None
            if mo:
                mrow = mo.get(race) if c['kind'] == 'race' else mo.get('all')
            # --- Urban side
            if c['kind'] == 'race':
                m = sv.get(k, {}); v = m.get(race) if k in sv else None; e = (ev.get(k, {}) or {}).get(race)
                hs = bool(dd_k) and (V.fnum(dd_k.get('highest_grade_offered')) or -9) >= 9
                uin = (k in sv) and e is not None and not (c['univ'] == 'all' and v is None) and not (c['univ'] == 'hs' and v is None and not hs)
                unum, uden = ((v or 0.0), e) if uin else (None, None)
            else:
                uin = k in sv; unum, uden = (sv[k], 1.0) if uin else (None, None); v = sv.get(k); e = 1.0; hs = None
            if not inunit:
                uin = False; unum, uden = None, None
            if not inunit_m:
                if mrow is not None and uin:
                    dn -= unum; dd -= uden; reasons['PLACEHOLDER_PLACEMENT'] += 1; continue
                mrow = None
            bin_ = mrow is not None
            if not bin_ and not uin:
                continue
            if bin_ and uin:
                a = mrow[0] - unum; b = mrow[1] - uden
                if abs(a) <= 0.5 and abs(b) <= 0.5:
                    continue
                reasons['VALUE_DIFF'] += 1; dn += a; dd += b
                VD[(my, 'num_only' if abs(b) <= 0.5 else ('den_only' if abs(a) <= 0.5 else 'both'))].append((mid, race, k, mrow, (unum, uden)))
                continue
            if bin_ and not uin:
                dn += mrow[0]; dd += mrow[1]
                if k not in uid or nc_ not in dirx:
                    r_ = 'SCHOOL_SET'
                elif c['kind'] == 'race' and e is None:
                    r_ = 'URBAN_NO_ENROLL'
                elif race == 'all' and any(vv is None for vv in sv.get(k, {}).values()) and mo:
                    r_ = 'ALL_POOLED'
                elif v is None and c['kind'] == 'race' and c['univ'] == 'hs' and not hs:
                    r_ = 'UNIVERSE_HS_A'
                elif v is None:
                    r_ = 'URBAN_RESERVE_ZERO' if mrow[0] == 0 else 'URBAN_RESERVE_VALUE'
                else:
                    r_ = 'UNKNOWN'
                reasons[r_] += 1
                if r_ in ('UNKNOWN', 'URBAN_RESERVE_VALUE') and len(unk) < 3:
                    unk.append((k, r_, mrow, None))
                continue
            # Urban counts it, the build does not
            dn -= unum; dd -= uden
            rec = recs.get(k)
            ph = None
            if dd_k and not (rec and any(kk.startswith(('SCH_ENR', 'SCH_ABSENT')) and vv not in (None, '') for kk, vv in rec.items())):
                nm_ = str(dd_k.get('school_name') or '').upper().split()[:2]
                for k2, r2 in recs.items():
                    if k2[:7] == k[:7] and k2[7:] >= '99990' and nm_ and str(r2.get('SCH_NAME') or '').upper().split()[:2] == nm_:
                        ph = k2; break
            if ph:
                m2 = mv.get(ph); m2r = (m2.get(race) if c['kind'] == 'race' else m2.get('all')) if m2 else None
                r_ = 'PLACEHOLDER_ID_REMAP' if (m2r and abs(m2r[0] - unum) <= 0.5 and abs(m2r[1] - uden) <= 0.5) else ('PLACEHOLDER_ID_REMAP_ZERO' if (m2r is None and unum == 0) else 'PLACEHOLDER_VALUE_DIFF')
            elif not rec or k not in mv or mo is None:
                r_ = 'UNIVERSE_HS_B' if (c['kind'] == 'race' and c['univ'] == 'hs' and rec is not None) else ('SCHOOL_SET' if rec is None else 'UNKNOWN')
            elif c['kind'] == 'race' and mo.get(race) is None:
                r_ = 'MINE_RESERVE'
            else:
                r_ = 'UNKNOWN'
            reasons[r_] += 1
            if r_ == 'UNKNOWN' and len(unk) < 3:
                unk.append((k, r_, None, (unum, uden)))
        staged_dn = float(x['staged_value']) - x['urban_num']; staged_dd = float(x['staged_den']) - x['urban_den']
        res.append(dict(key=x['key'], mid=mid, univ=x['univ'], reasons=dict(reasons), recon_num=round(dn - staged_dn, 3), recon_den=round(dd - staged_dd, 3),
                        unknown=sum(v for k_, v in reasons.items() if k_ in ('UNKNOWN',)), sample_unknown=unk))
    print('done', mid, my, len(cells), flush=True)
json.dump(res, open(outp, 'w'), indent=1, default=str)
vsum = {f'{y}|{t}': dict(schools=len(v), examples=v[:4]) for (y, t), v in sorted(VD.items())}
json.dump(vsum, open(outp.replace('.json', '_valuediff.json'), 'w'), indent=1, default=str)
cnt = collections.Counter()
for r in res:
    top = max((k for k in r['reasons']), key=lambda k: (k != 'VALUE_DIFF', r['reasons'][k]), default='NONE') if r['reasons'] else 'NONE'
    r['top'] = top
    cnt[tuple(sorted(r['reasons']))] += 1
print('cells', len(res), 'with UNKNOWN schools', sum(1 for r in res if r['unknown']), 'reconciled (|recon|<=1)', sum(1 for r in res if abs(r['recon_num']) <= 1 and abs(r['recon_den']) <= 1))
for k, v in cnt.most_common(30):
    print(v, k)
