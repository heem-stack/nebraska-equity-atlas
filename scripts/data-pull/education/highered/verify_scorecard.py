"""Independent verification of the staged College Scorecard series (seed 20261224).
  E1  staged bulk-derived institution rows vs the College Scorecard API (api.data.gov key read in-process from .env.local, never printed/logged; responses cached key-free)
  E2  bulk completion C150_4 / C150_L4 (+ race cohort D150_*) vs the staged IPEDS grad_rate_150_all rows (same NCES graduation-rate data): decides the year offset
  E3  existing API-built nea_edu_scorecard_* institution file vs the bulk MERGED files (all rows)
  E4  geography re-aggregation of the pooled-count rates (repayment, default) from the staged entity rows
Usage: python -I verify_scorecard.py"""
import sys, os, json, glob, csv, random, re, time, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import verify_highered as V
from verify_highered import http, rec, bad, load_rows, close, RES, PUB, ENT, CACHE
csv.field_size_limit(10**9)
SCDIR = r'C:\Users\meeha\gate-scratch\source-cache\scorecard\ne_extract'
rng = random.Random(V.SEED)

def key():
    for line in open(os.path.join(V.ROOT, '.env.local'), encoding='utf-8'):
        if line.startswith('DATA_GOV_API_KEY='):
            return line.split('=', 1)[1].strip().strip('"').strip("'")
    return None
KEY = key()
API = 'https://api.data.gov/ed/collegescorecard/v1/schools'
sec = ('api_key', KEY) if KEY else None

CAND = {   # staged id -> API field suffix (tested for existence first; unknown names are reported as unmapped, never as disagreements)
    'nea_edu_scorecard_median_earnings_8yr_usd': 'earnings.8_yrs_after_entry.median',
    'nea_edu_scorecard_median_debt_all_borrowers_usd': 'aid.median_debt.overall',
    'nea_edu_scorecard_median_debt_withdrawn_usd': 'aid.median_debt.noncompleters',
    'nea_edu_scorecard_median_debt_lo_inc_usd': 'aid.median_debt.income.0_30000',
    'nea_edu_scorecard_median_debt_md_inc_usd': 'aid.median_debt.income.30001_75000',
    'nea_edu_scorecard_median_debt_hi_inc_usd': 'aid.median_debt.income.greater_than_75000',
    'nea_edu_scorecard_median_debt_dependent_usd': 'aid.median_debt.dependent_students',
    'nea_edu_scorecard_median_debt_independent_usd': 'aid.median_debt.independent_students',
    'nea_edu_scorecard_median_debt_pell_usd': 'aid.median_debt.pell_grant',
    'nea_edu_scorecard_median_debt_nopell_usd': 'aid.median_debt.no_pell_grant',
    'nea_edu_scorecard_median_debt_female_usd': 'aid.median_debt.female_students',
    'nea_edu_scorecard_median_debt_male_usd': 'aid.median_debt.male_students',
    'nea_edu_scorecard_median_debt_firstgen_usd': 'aid.median_debt.first_generation_students',
    'nea_edu_scorecard_median_debt_notfirstgen_usd': 'aid.median_debt.non_first_generation_students',
    'nea_edu_scorecard_cost_of_attendance_usd': 'cost.attendance.academic_year',
    'nea_edu_scorecard_pell_share_undergrads_pct': ('aid.pell_grant_rate', 100.0),
    'nea_edu_scorecard_federal_loan_share_undergrads_pct': ('aid.federal_loan_rate', 100.0),
    'nea_edu_scorecard_cohort_default_rate_3yr_pct': ('repayment.3_yr_default_rate', 100.0),
    'nea_edu_scorecard_net_price_income_band1_usd': 'cost.net_price.public.by_income_level.0-30000|cost.net_price.private.by_income_level.0-30000',
    'nea_edu_scorecard_net_price_income_band2_usd': 'cost.net_price.public.by_income_level.30001-48000|cost.net_price.private.by_income_level.30001-48000',
    'nea_edu_scorecard_net_price_income_band3_usd': 'cost.net_price.public.by_income_level.48001-75000|cost.net_price.private.by_income_level.48001-75000',
    'nea_edu_scorecard_net_price_income_band4_usd': 'cost.net_price.public.by_income_level.75001-110000|cost.net_price.private.by_income_level.75001-110000',
    'nea_edu_scorecard_net_price_income_band5_usd': 'cost.net_price.public.by_income_level.110001-plus|cost.net_price.private.by_income_level.110001-plus',
}

def field_ok(f):
    j = http(f'{API}?school.state=NE&per_page=1&fields=id,2020.{f}', sec)
    return j.get('_http') is None

def E1(n=260):
    ent = load_rows(os.path.join(ENT, 'highered_scorecard_institution_*.json'))
    byid = collections.defaultdict(list)
    for r in ent:
        byid[r['indicator_id']].append(r)
    mapped = {}
    for mid, spec in CAND.items():
        fl = spec[0] if isinstance(spec, tuple) else spec
        parts = fl.split('|')
        ok = [p for p in parts if field_ok(p)]
        if ok:
            mapped[mid] = (ok, spec[1] if isinstance(spec, tuple) else 1.0)
        else:
            RES['notes'].append(f'E1 unmapped (API field name not accepted): {mid} -> {fl}')
    RES['notes'].append(f'E1 mapped {len(mapped)} of {len(CAND)} candidate ids to API fields')
    # one API pull per year for the mapped fields
    years = sorted({r['year'] for rs in byid.values() for r in rs})
    api = {}
    for y in years:
        fields = sorted({f for m, (fl, _) in mapped.items() for f in fl})
        for i in range(0, len(fields), 20):
            fs = ','.join(f'{y}.{f}' for f in fields[i:i + 20])
            page = 0
            while True:
                j = http(f'{API}?school.state=NE&per_page=100&page={page}&fields=id,{fs}', sec)
                for s in j.get('results', []):
                    d = api.setdefault((s['id'], y), {})
                    for f in fields[i:i + 20]:
                        d[f] = s.get(f'{y}.{f}')
                if (page + 1) * 100 >= j.get('metadata', {}).get('total', 0):
                    break
                page += 1
    cells = [r for m in mapped for r in byid[m] if not r['suppressed'] and r['value'] is not None]
    for r in rng.sample(cells, min(n, len(cells))):
        fl, scale = mapped[r['indicator_id']]
        d = api.get((int(r['geography_id']), r['year']), {})
        v = next((d[f] for f in fl if d.get(f) is not None), None)
        if v is None:
            rec('E1', 'unverifiable_api_null_or_missing', 1, 0); continue
        exp = v * scale
        ok = close(r['value'], exp, 0.011 if scale != 1.0 else 0.5)
        rec('E1', r['indicator_id'].replace('nea_edu_scorecard_', '')[:40], 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('E1', r, exp, r['value'], 'scorecard API vs bulk')

def bulk():
    out = {}
    for fn in sorted(glob.glob(os.path.join(SCDIR, 'MERGED*_NE.csv'))):
        y = int(os.path.basename(fn)[6:10])
        out[y] = {d['UNITID']: d for d in csv.DictReader(open(fn, encoding='utf-8', newline=''))}
    return out

def E2():
    B = bulk()
    gr = {(r['geography_id'], r['year'], r['race_group']): r for r in V.ent_ipeds() if r['indicator_id'] == 'nea_edu_ipeds_grad_rate_150_all'}
    offs = collections.Counter(); tot = collections.Counter()
    rk = {'all': ('', ''), 'white': ('_WHITE', ''), 'black': ('_BLACK', ''), 'hispanic': ('_HISP', ''), 'asian': ('_ASIAN', ''), 'aian': ('_AIAN', ''), 'nhpi': ('_NHPI', ''), 'multiracial': ('_2MOR', '')}
    for y, d in B.items():
        for u, row in d.items():
            for off in (0, 1):
                for race, (suf, _) in rk.items():
                    for pre, den in (('C150_4', 'D150_4'), ('C150_L4', 'D150_L4')):
                        try:
                            rate = float(row[pre + suf]); dn = float(row[den + suf])
                        except (ValueError, KeyError):
                            continue
                        s = gr.get((u, y - off, race))
                        if s is None or s['denominator'] != int(dn) or int(dn) < 1:
                            continue
                        tot[off] += 1
                        if s['denominator'] == int(dn) and abs(round(s['numerator']) - round(rate * dn)) <= 1:
                            offs[off] += 1
    RES['notes'].append(f'E2 scorecard vintage y vs IPEDS staged year y-off (cells where cohort size equal): matches {dict(offs)} of {dict(tot)}')
    # main check at the offset that matches: cohort equality and rate within rounding
    off = max((0, 1), key=lambda o: offs[o])
    RES['scorecard_year_offset_vs_ipeds_year'] = off
    nchk = nok = 0
    for y, d in B.items():
        for u, row in d.items():
            for race, (suf, _) in rk.items():
                for pre, den in (('C150_4', 'D150_4'), ('C150_L4', 'D150_L4')):
                    try:
                        rate = float(row[pre + suf]); dn = int(float(row[den + suf]))
                    except (ValueError, KeyError):
                        continue
                    s = gr.get((u, y - off, race))
                    if s is None:
                        continue
                    nchk += 1
                    ok = (s['denominator'] == dn) and (s['value'] is None or abs(s['value'] - rate * 100) <= 0.011 + (0.5 if False else 0))
                    nok += ok
                    if not ok and len(RES['disagreements']) < 400:
                        bad('E2', s, (rate * 100, dn), (s['value'], s['denominator']), f'scorecard {pre}{suf} vintage {y}')
    rec('E2', 'scorecard_C150_vs_ipeds_grad_rate_150_all', nok, nchk - nok)

def E3():
    B = bulk()
    path = os.path.join(PUB, 'geo_indicators_education_college_scorecard_institutions_2012_2023.json')
    rows = json.load(open(path, encoding='utf-8-sig'))
    rows = rows if isinstance(rows, list) else rows.get('rows', [])
    race = {'white': 'WHITE', 'black': 'BLACK', 'hispanic': 'HISP', 'asian': 'ASIAN', 'aian': 'AIAN', 'nhpi': 'NHPI', 'multiracial': '2MOR'}
    fmap = {'nea_edu_scorecard_median_earnings_6yr_usd': 'MD_EARN_WNE_P6', 'nea_edu_scorecard_median_earnings_10yr_usd': 'MD_EARN_WNE_P10', 'nea_edu_scorecard_median_debt_completers_usd': 'GRAD_DEBT_MDN',
            'nea_edu_scorecard_avg_net_price_usd': None}
    n_ok = n_bad = n_nof = 0; ex = []
    for r in rows:
        y = r['year']; u = r['geography_id']; b = B.get(y, {}).get(u)
        if b is None:
            n_nof += 1; continue
        iid = r['indicator_id']
        if iid.startswith('nea_edu_scorecard_completion_rate_'):
            pre = 'C150_4' if '4yr' in iid and 'less' not in iid else 'C150_L4'
            den = pre.replace('C150', 'D150')
            sfx = '_' + race[r['race_group']] if r['race_group'] in race else ''
            try:
                rate = float(b[pre + sfx]) * 100; dn = int(float(b[den + sfx]))
            except (ValueError, KeyError):
                n_nof += 1; continue
            ok = (r['value'] is None) or (abs(r['value'] - rate) <= 0.051 and (r.get('denominator') in (None, dn)))
        elif iid in fmap and fmap[iid]:
            try:
                v = float(b[fmap[iid]])
            except (ValueError, KeyError):
                n_nof += 1; continue
            ok = r['value'] is None or abs(r['value'] - v) <= 1
        elif iid == 'nea_edu_scorecard_avg_net_price_usd':
            v = None
            for c in ('NPT4_PUB', 'NPT4_PRIV', 'NPT4_PROG', 'NPT4_OTHER'):
                try:
                    v = float(b[c]); break
                except (ValueError, KeyError):
                    pass
            if v is None:
                n_nof += 1; continue
            ok = r['value'] is None or abs(r['value'] - v) <= 1
        else:
            continue
        if ok:
            n_ok += 1
        else:
            n_bad += 1
            if len(ex) < 25:
                ex.append((iid.replace('nea_edu_scorecard_', ''), r['race_group'], y, u, r['value'], r.get('denominator')))
    rec('E3', 'existing_api_institution_file_vs_bulk', n_ok, n_bad)
    RES['notes'].append(f'E3 existing institution file rows without a bulk counterpart (NA/missing in bulk): {n_nof}; first mismatches: {ex[:10]}')
    # county cohort-weighted rows: recompute from bulk
    # (completion_rate_150_cohort_weighted = sum(rate*cohort)/sum(cohort) over institutions located in the county)
    cw = json.load(open(os.path.join(PUB, 'geo_indicators_education_college_scorecard_2012_2023.json'), encoding='utf-8-sig'))
    cw = cw if isinstance(cw, list) else cw.get('rows', [])
    import ipeds_common as ic
    hd = ic.load_hd(range(2009, 2025))
    cur_ids = {r['geography_id'] for r in rows}
    n_ok = n_bad = 0
    for r in cw:
        if r.get('geography_level') != 'county' or r['value'] is None:
            continue
        y = r['year']; sfx = '_' + race[r['race_group']] if r['race_group'] in race else ''
        num = den = 0
        for u, b in B.get(y, {}).items():
            a = hd.get(y, {}).get(u) or next((hd[yy][u] for yy in range(2024, 2008, -1) if u in hd.get(yy, {})), None)
            if not a or a['county'] != r['geography_id']:
                continue
            for pre in ('C150_4',):
                try:
                    rt = float(b[pre + sfx]); dn = float(b[pre.replace('C150', 'D150') + sfx])
                except (ValueError, KeyError):
                    continue
                if dn >= 1:
                    num += rt * dn; den += dn
        if den == 0:
            continue
        ok_all = abs(100 * num / den - r['value']) <= 0.6
        n_ok += ok_all; n_bad += (not ok_all)
        # documented rule of the existing builder (08_college_scorecard.py): only the 36 institutions of the current operating list and only institution cohorts of 30 or more
        n2 = d2 = 0
        for u, b in B.get(y, {}).items():
            if u not in cur_ids:
                continue
            a = hd.get(y, {}).get(u) or next((hd[yy][u] for yy in range(2024, 2008, -1) if u in hd.get(yy, {})), None)
            if not a or a['county'] != r['geography_id']:
                continue
            try:
                rt = float(b['C150_4' + sfx]); dn = float(b['D150_4' + sfx])
            except (ValueError, KeyError):
                continue
            if dn >= 30:
                n2 += round(rt * dn); d2 += dn
        if d2:
            okr = abs(100 * n2 / d2 - r['value']) <= 0.06
            rec('E3', 'existing_county_cohort_weighted_vs_bulk_documented_rule', 1 if okr else 0, 0 if okr else 1)
            if not okr:
                bad('E3', r, round(100 * n2 / d2, 2), r['value'], 'county rollup under the documented rule')
    RES['notes'].append(f'E3 informational: against ALL institutions of each vintage and ALL cohort sizes the existing county rollup agrees in {n_ok} of {n_ok + n_bad} cells (it differs because it excludes closed institutions and institution cohorts under 30: survivorship and small-cohort exclusion)')

def E4():
    rows = load_rows(os.path.join(PUB, 'geo_indicators_education_highered_scorecard_*_2010_2021.json'))
    ent = [r for r in load_rows(os.path.join(ENT, 'highered_scorecard_institution_*.json')) if 'repayment_rate' in r['indicator_id'] or 'default_rate' in r['indicator_id']]
    import ipeds_common as ic
    hd = ic.load_hd(range(2009, 2025))
    bridge = {b['name'].strip().lower(): b['city_id'] for b in json.load(open(os.path.join(PUB, 'geo_place_bridge.json'), encoding='utf-8-sig'))}
    idx = collections.defaultdict(list)
    for r in ent:
        if not r['suppressed'] or r.get('suppression_reason') == 'low_n':
            idx[(r['indicator_id'], r['year'])].append(r)
    for g in rng.sample(rows, min(120, len(rows))):
        n = d = k = 0
        for r in idx.get((g['indicator_id'], g['year']), []):
            a = hd.get(g['year'], {}).get(r['geography_id']) or ({'county': r.get('county_fips'), 'city': r.get('city'), 'zip': r.get('zip')} if r.get('city') else None)   # Scorecard pseudo-ids have no IPEDS HD row
            if not a:
                continue
            ins = g['geography_level'] == 'state' or (g['geography_level'] == 'county' and a['county'] == g['geography_id']) or (g['geography_level'] == 'place' and bridge.get((a['city'] or '').strip().lower()) == g['geography_id']) or (g['geography_level'] == 'zcta' and a['zip'] == g['geography_id'])
            if ins:
                n += r['numerator']; d += r['denominator']; k += 1
        exp = None if d < 100 else round(100.0 * n / d, 2)
        ok = (g['value'] == exp) and g['denominator'] == d and g['n_institutions'] == k
        rec('E4', g['geography_level'], 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('E4', g, (n, d, k, exp), (g['numerator'], g['denominator'], g['n_institutions'], g['value']), 'scorecard geography re-aggregation')

def E5():
    import pandas as pd
    ent = load_rows(os.path.join(ENT, 'highered_scorecard_institution_*.json'))
    cols = {}
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import scorecard_ne as S
    for sp in S.specs():
        cols[sp['id']] = sp
    frames = {}
    for fn in sorted(glob.glob(os.path.join(SCDIR, 'MERGED*_NE.csv'))):
        y = int(os.path.basename(fn)[6:10]); frames[y] = pd.read_csv(fn, dtype=str, keep_default_na=False).set_index('UNITID').to_dict('index')
    ok = bd = 0
    for r in ent:
        sp = cols[r['indicator_id']]; df = frames[r['year']]
        if r['geography_id'] not in df:
            continue
        row = df[r['geography_id']]
        if sp.get('own'):
            raw = next((row[f"{sp['col']}_{suf}"] for suf in ('PUB', 'PRIV', 'PROG', 'OTHER') if row[f"{sp['col']}_{suf}"] not in ('NA', '')), None)
        else:
            raw = row[sp['col']] if row[sp['col']] not in ('NA', '') else None
        if r['suppressed'] and r.get('suppression_reason') in ('source_privacy_suppressed', 'federal_payment_pause_zero_rate'):
            exp_ok = (raw is not None and (raw.lower().startswith('privacy') or r.get('suppression_reason') == 'federal_payment_pause_zero_rate'))
        elif raw is None:
            exp_ok = False
        else:
            f = float(raw); f = f * 100 if sp['kind'] in ('rate', 'share') else f
            exp_ok = r['value'] is None or abs(r['value'] - f) <= (0.011 if sp['kind'] in ('rate', 'share') else 0.5)
        ok += exp_ok; bd += (not exp_ok)
        if not exp_ok and len(RES['disagreements']) < 400:
            bad('E5', r, raw, r['value'], 'pandas re-read of bulk csv')
    rec('E5', 'all_entity_rows_vs_bulk_pandas', ok, bd)

if __name__ == '__main__':
    t0 = time.time()
    for p in (E1, E2, E3, E4, E5):
        t1 = time.time(); p(); print(p.__name__, round(time.time() - t1, 1), 's', {k: v for k, v in RES['parts'].items()}, flush=True)
    ok = sum(v[0] for p in RES['parts'].values() for k, v in p.items() if 'unverifiable' not in k); bd = sum(v[1] for p in RES['parts'].values() for k, v in p.items() if 'unverifiable' not in k)
    RES['total_checked'] = ok + bd; RES['total_agree'] = ok; RES['agreement_rate'] = round(ok / max(1, ok + bd), 5)
    json.dump(RES, open(os.path.join(CACHE, '..', 'verify_scorecard.json'), 'w', encoding='utf-8'), indent=1)
    print('checked', ok + bd, 'agree', ok, 'rate', RES['agreement_rate'], 'disagreements', len(RES['disagreements']), 'wall', round(time.time() - t0, 1))
    for n in RES['notes']:
        print('NOTE', n)
    for d in RES['disagreements'][:40]:
        print(d)
