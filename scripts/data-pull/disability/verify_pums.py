"""INDEPENDENT verification of pums_pull.py (disability type by race, state + Douglas/Lancaster/Sarpy counties).

Different code path: pure Python (no numpy), race groups pulled with SERVER-SIDE predicates (RAC1P=<code>, HISP=<code>) instead of one whole-state pull, hand-written masks
and a hand-written successive-difference-replication variance. Recomputes EVERY staged published row (and every suppressed row's reason) and compares:
value within 0.006, moe within 0.02, numerator/denominator exact, sample_n / sample_num exact.
Second check (mask validation): any-disability share by race from PUMS vs the published ACS tables B18101A-I at the state and the three counties; difference must be
within 2.576 x sqrt(se_pums^2 + se_table^2).  Writes verify_pums_result.json.
Usage: python verify_pums.py
"""
import json, math, os, sys, time, urllib.request, hashlib
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

VC = os.path.join(d.VERIFY_CACHE, 'verify-cache-pums')
os.makedirs(VC, exist_ok=True)
KEY = d.c.key('CENSUS_API_KEY')
_last = [0.0]
GROUP_PRED = {'white': [('RAC1P', '1', 'HISP', '01')], 'black': [('RAC1P', '2', None, None)], 'asian': [('RAC1P', '6', None, None)], 'nhpi': [('RAC1P', '7', None, None)],
              'other': [('RAC1P', '8', None, None)], 'multiracial': [('RAC1P', '9', None, None)],
              'aian': [('RAC1P', '3', None, None), ('RAC1P', '4', None, None), ('RAC1P', '5', None, None)],
              'hispanic': [(None, None, 'HISP', f'{i:02d}') for i in range(2, 25)]}
COUNTY_PUMA = {'31055': ['00901', '00902', '00903', '00904'], '31109': ['00801', '00802'], '31153': ['00702']}
TYPES = {'hearing': ('B18102', 'DEAR', 0), 'vision': ('B18103', 'DEYE', 0), 'cognitive': ('B18104', 'DREM', 5), 'ambulatory': ('B18105', 'DPHY', 5),
         'selfcare': ('B18106', 'DDRS', 5), 'indepliving': ('B18107', 'DOUT', 18)}
AGES = {'': (0, 200), '_under18': (0, 17), '_18_64': (18, 64), '_65plus': (65, 200)}
VARS = ['SERIALNO', 'SPORDER', 'PUMA', 'MIL', 'AGEP', 'PWGTP', 'DIS', 'DEAR', 'DEYE', 'DREM', 'DPHY', 'DDRS', 'DOUT', 'RAC1P', 'HISP', 'ESR', 'POVPIP', 'HICOV']


def call(url):
    ident = hashlib.sha1(url.encode()).hexdigest()
    cp = os.path.join(VC, ident + '.json')
    if os.path.exists(cp):
        return json.load(open(cp, encoding='utf-8'))
    for a in range(6):
        w = 0.25 - (time.time() - _last[0])
        if w > 0: time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(url + f'&key={KEY}', timeout=600) as r:
                body = r.read().decode('utf-8')
            data = json.loads(body) if body.strip() else []
            json.dump(data, open(cp, 'w', encoding='utf-8'))
            return data
        except urllib.error.HTTPError as e:
            if e.code in (204, 400, 404):
                return []
            time.sleep(2 ** a)
        except Exception:
            time.sleep(2 ** a)
    raise RuntimeError('api failed ' + url.split('?')[0])


PVAR = {}


def pull(year, rpred, hpred):
    if year not in PVAR:
        pv = d.get_json(f'https://api.census.gov/data/{year}/acs/acs5/pums/variables.json')['variables']
        PVAR[year] = ('TYPEHUGQ' if 'TYPEHUGQ' in pv else 'TYPE', next(v for v in ('PUMA', 'PUMA10', 'PUMA00', 'PUMA20') if v in pv))
    typ, puma = PVAR[year]
    pred = ''
    if rpred: pred += f'&RAC1P={rpred}'
    if hpred: pred += f'&HISP={hpred}'
    base = f'https://api.census.gov/data/{year}/acs/acs5/pums?for=state:31{pred}&get='
    data = call(base + ','.join([puma if v == 'PUMA' else v for v in VARS] + [typ]))
    if not data: return []
    h = data[0]; ix = {v: h.index(v) for v in [puma if v == 'PUMA' else v for v in VARS] + [typ]}; ix['PUMA'] = ix[puma]
    recs = {}
    for row in data[1:]:
        k = row[ix['SERIALNO']] + '|' + row[ix['SPORDER']]
        recs[k] = dict(puma=row[ix['PUMA']], type=int(row[ix[typ]]), mil=int(row[ix['MIL']] or 0), age=int(row[ix['AGEP']]), w=float(row[ix['PWGTP']]),
                       DIS=int(row[ix['DIS']] or 0), DEAR=int(row[ix['DEAR']] or 0), DEYE=int(row[ix['DEYE']] or 0), DREM=int(row[ix['DREM']] or 0),
                       DPHY=int(row[ix['DPHY']] or 0), DDRS=int(row[ix['DDRS']] or 0), DOUT=int(row[ix['DOUT']] or 0),
                       ESR=int(row[ix['ESR']] or 0), POV=(float(row[ix['POVPIP']]) if row[ix['POVPIP']] not in ('', None) else None), HICOV=int(row[ix['HICOV']] or 0), reps=[0.0] * 80)
    for lo, hi in ((1, 40), (41, 80)):
        d2 = call(base + 'SERIALNO,SPORDER,' + ','.join(f'PWGTP{i}' for i in range(lo, hi + 1)))
        for row in d2[1:]:
            rec = recs.get(row[0] + '|' + row[1])
            if rec is not None:
                for j in range(hi - lo + 1):
                    rec['reps'][lo - 1 + j] = float(row[2 + j])
    return list(recs.values())


def estimate(recs, var, amin, lo, hi, geo_pumas, uni_fn=None, flag_fn=None):
    sel_u, sel_f = [], []
    for r in recs:
        if geo_pumas is not None and r['puma'] not in geo_pumas: continue
        if r['type'] == 2 or r['mil'] == 1: continue
        if uni_fn is not None:
            if not uni_fn(r): continue
            sel_u.append(r)
            if flag_fn(r): sel_f.append(r)
            continue
        if not (max(lo, amin) <= r['age'] <= hi): continue
        if r[var] not in (1, 2): continue
        sel_u.append(r)
        if r[var] == 1: sel_f.append(r)
    if not sel_u: return None
    den = sum(r['w'] for r in sel_u); num = sum(r['w'] for r in sel_f)
    if den <= 0: return None
    est = 100 * num / den
    ss = 0.0
    for j in range(80):
        rd = sum(r['reps'][j] for r in sel_u); rn = sum(r['reps'][j] for r in sel_f)
        er = 100 * rn / rd if rd > 0 else est
        ss += (er - est) ** 2
    se = math.sqrt(4 / 80 * ss)
    return est, 1.645 * se, len(sel_u), len(sel_f), int(round(num)), int(round(den)), se


def extra_defs():
    """(iid, universe fn, flag fn) for the disability x employment / poverty / insurance ids (hand-written, independent of pums_pull.py)"""
    out = []
    for grp, dv in (('with', 1), ('without', 2)):
        lf = lambda r, dv=dv: r['DIS'] == dv and r['age'] >= 16 and r['ESR'] in (1, 2, 3, 6)
        out.append((f'acs5_c18120_employment_ratio_{grp}_disability_pct', lf, lambda r: r['ESR'] in (1, 2)))
        out.append((f'acs5_c18120_unemployment_rate_{grp}_disability_pct', lambda r, dv=dv: r['DIS'] == dv and r['age'] >= 16 and r['ESR'] in (1, 2, 3), lambda r: r['ESR'] == 3))
        out.append((f'acs5_c18120_labor_force_participation_{grp}_disability_pct', lf, lambda r: r['ESR'] in (1, 2, 3)))
        out.append((f'acs5_c18130_poverty_{grp}_disability_pct', lambda r, dv=dv: r['DIS'] == dv and r['POV'] is not None, lambda r: r['POV'] < 100))
        for band, (blo, bhi) in (('under19', (0, 18)), ('19_64', (19, 64)), ('65plus', (65, 200))):
            out.append((f'acs5_b18135_uninsured_{grp}_disability_{band}_pct', lambda r, dv=dv, blo=blo, bhi=bhi: r['DIS'] == dv and r['HICOV'] in (1, 2) and blo <= r['age'] <= bhi, lambda r: r['HICOV'] == 2))
    return out


def main():
    ys = [int(a) for a in sys.argv[1:]] or [2024, 2019]
    by = {}
    for y in ys:
        fn = 'geo_indicators_disability_pums_state_county_race_2019_2024.json' if y in (2019, 2024) else f'geo_indicators_disability_pums_state_county_race_{y}.json'
        for r in json.load(open(os.path.join(d.OUT, fn), encoding='utf-8')):
            by[(r['indicator_id'], r['geography_id'], r['year'], r['race_group'])] = r
    res, fail = [], []
    mask = []
    for year in ys:
        for g, preds in GROUP_PRED.items():
            recs = []
            for (rv, rc, hv, hc) in preds:
                recs += pull(year, rc if rv else None, hc if hv else None)
            print(year, g, len(recs), flush=True)
            for key, (tbl, var, amin) in TYPES.items():
                for sfx, (lo, hi) in AGES.items():
                    if key == 'indepliving' and sfx == '_under18': continue
                    iid = f'acs5_{tbl.lower()}_{key}{sfx}_pct'
                    for gid in ('31', '31055', '31109', '31153'):
                        pumas = None if gid == '31' else COUNTY_PUMA[gid]
                        e = estimate(recs, var, amin, lo, hi, pumas)
                        row = by.get((iid, gid, year, g))
                        if row is None:
                            fail.append(dict(k=(iid, gid, year, g), why='no staged row')); continue
                        if e is None or e[2] < 100:
                            ok = row.get('suppressed') and row.get('suppression_reason') == 'low_n'
                        elif e[3] == 0:
                            ok = row.get('suppressed') and row.get('suppression_reason') == 'zero_cases_in_sample'
                        else:
                            ok = (not row.get('suppressed') and abs(e[0] - row['value']) <= 0.006 and abs(e[1] - row['moe']) <= 0.02 and row['numerator'] == e[4]
                                  and row['denominator'] == e[5] and row['sample_n'] == e[2] and row['sample_num'] == e[3])
                        res.append(ok)
                        if not ok: fail.append(dict(k=(iid, gid, year, g), staged=row.get('value'), recomputed=None if e is None else round(e[0], 2)))
            for iid, ufn, ffn in extra_defs():
                for gid in ('31', '31055', '31109', '31153'):
                    pumas = None if gid == '31' else COUNTY_PUMA[gid]
                    e = estimate(recs, None, 0, 0, 0, pumas, ufn, ffn)
                    row = by.get((iid, gid, year, g))
                    if row is None:
                        fail.append(dict(k=(iid, gid, year, g), why='no staged row')); continue
                    if e is None or e[2] < 100:
                        ok = row.get('suppressed') and row.get('suppression_reason') == 'low_n'
                    elif e[3] == 0:
                        ok = row.get('suppressed') and row.get('suppression_reason') == 'zero_cases_in_sample'
                    else:
                        ok = (not row.get('suppressed') and abs(e[0] - row['value']) <= 0.006 and abs(e[1] - row['moe']) <= 0.02 and row['numerator'] == e[4]
                              and row['denominator'] == e[5] and row['sample_n'] == e[2] and row['sample_num'] == e[3])
                    res.append(ok)
                    if not ok: fail.append(dict(k=(iid, gid, year, g), staged=row.get('value'), recomputed=None if e is None else round(e[0], 2)))
            # mask validation vs B18101 table (any disability)
            for gid in ('31', '31055', '31109', '31153'):
                pumas = None if gid == '31' else COUNTY_PUMA[gid]
                e = estimate(recs, 'DIS', 0, 0, 200, pumas)
                letter = {'white': 'H', 'black': 'B', 'asian': 'D', 'nhpi': 'E', 'other': 'F', 'multiracial': 'G', 'aian': 'C', 'hispanic': 'I'}[g]
                tb = 'B18101' + letter
                geo = 'for=state:31' if gid == '31' else f'for=county:{gid[2:]}&in=state:31'
                data = call(f'https://api.census.gov/data/{year}/acs/acs5?get={",".join(f"{tb}_{i:03d}{s}" for i in (1, 3, 6, 9) for s in "EM")}&{geo}')
                if len(data) < 2 or e is None: continue
                rec = dict(zip(data[0], data[1]))
                f = lambda i, s: float(rec[f'{tb}_{i:03d}{s}'])
                den = f(1, 'E'); num_ = f(3, 'E') + f(6, 'E') + f(9, 'E')
                if den < 100: continue
                tv = 100 * num_ / den
                tm = math.sqrt(sum(f(i, 'M') ** 2 for i in (3, 6, 9))); tse = (math.sqrt(max(tm ** 2 - (num_ / den) ** 2 * f(1, 'M') ** 2, 0)) / den * 100) / 1.645
                z = (e[0] - tv) / math.sqrt(e[6] ** 2 + tse ** 2) if (e[6] ** 2 + tse ** 2) > 0 else 0
                mask.append(dict(year=year, geo=gid, race=g, pums=round(e[0], 2), table=round(tv, 2), z=round(z, 2), ok=abs(z) <= 2.576))
    out = dict(verified_at=d.pulled_at(), n_rows_recomputed=len(res), agree=sum(res), agreement_rate=round(sum(res) / max(1, len(res)), 5), disagreements=fail[:80],
               mask_validation=dict(n=len(mask), within_2_576_se=sum(1 for m in mask if m['ok']), failures=[m for m in mask if not m['ok']], all=mask),
               method='pure python, server-side RAC1P/HISP predicates, hand-written SDR variance; every staged row recomputed')
    json.dump(out, open(os.path.join(HERE, 'verify_pums_result.json' if ys == [2024, 2019] else 'verify_pums_backfill_result.json'), 'w'), indent=1)
    print(json.dumps({k: v for k, v in out.items() if k not in ('mask_validation',)}, indent=1)[:2500])
    print('mask', out['mask_validation']['n'], out['mask_validation']['within_2_576_se'], out['mask_validation']['failures'])


if __name__ == '__main__':
    main()
