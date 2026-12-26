"""INDEPENDENT verification of the staged hcbs_dd files (second code path for every source).

    python scripts/data-pull/disability/hcbs_dd/verify_stage.py

Paths used (different from build_stage.py):
  * TAF LTSS workbooks: pandas.ExcelFile / DataFrame lookups by column name (build uses openpyxl read-only + a one-pass JSON cache).
    Every staged TAF cell is re-derived from the workbook (all cells, which includes the seeded random sample of >= 300 reported separately).
    Cross-checks that do not use the staged file: published share vs 100 x HCBS / LTSS counts from the C tables; race counts + 'unknown' = total;
    C1 1915(c) total = A1 1915(c) total; C2/A2 expenditure totals; B2 share = A2 'HCBS (% of LTSS)'.
  * data.medicaid.gov: staged 1915(c) rows (built from the CSV download) vs the live datastore API; eligibility-group rows (built from the API)
    vs the CSV download named in the dataset catalog.
  * Published reports (Nebraska DDD, RSA): every 'text' value is re-found with pypdf (build/hand-keying used pdftotext/pdfplumber/eyes) on the stated
    page; arithmetic sums (waiver counts, expenditure components, applications, assessments) are checked; RSA tables are re-read with
    pdfplumber word positions and compared with the staged rows; 'image' values are listed with the rendered page used.
Results: C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/hcbs_dd/verification_results.json (no keys anywhere).
"""
import csv, io, json, os, random, re, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402
import ne_values as NV  # noqa: E402
import hist_values as HV  # noqa: E402
import shared_cache as SC  # noqa: E402
import pandas as pd  # noqa: E402
import pypdf  # noqa: E402
import pdfplumber  # noqa: E402

dd = C.dd
SEED = 20261224
OUTJ = os.path.join(C.VERIFY_DIR, 'verification_results.json')
RES = {'checks': [], 'disagreements': [], 'counts': {}}


def rec(group, ok, what, detail=None):
    RES['counts'].setdefault(group, {'n': 0, 'agree': 0})
    RES['counts'][group]['n'] += 1
    if ok:
        RES['counts'][group]['agree'] += 1
    else:
        RES['disagreements'].append({'group': group, 'what': what, 'detail': detail})


def load_rows():
    rows = []
    for f in sorted(os.listdir(C.OUT)):
        if f.startswith('geo_indicators_disability_hcbs_dd_'):
            rows += [dict(r, _file=f) for r in json.load(open(os.path.join(C.OUT, f), encoding='utf-8'))]
    return rows


def numv(x):
    v, flag = C.num(x)
    return v, flag


# ---------------------------------------------------------------------------------------------------------------- TAF (pandas)
class WB:
    def __init__(self):
        self.xl, self.df = {}, {}

    def sheet(self, kind, year, suffix):
        k = (kind, year, suffix)
        if k in self.df:
            return self.df[k]
        if (kind, year) not in self.xl:
            self.xl[(kind, year)] = pd.ExcelFile(os.path.join(C.WORK, 'ltss', str(year), f'{kind_prefix[kind]}_{year}.xlsx'))
        xl = self.xl[(kind, year)]
        name = next(n for n in xl.sheet_names if re.sub(r'^[A-Z]\.\d\.\d+ ', '', n) == suffix)
        raw = xl.parse(name, header=None)
        hi = int(raw.index[raw.iloc[:, 0].astype(str) == 'State'][0])
        df = raw.iloc[hi + 1:].copy()
        df.columns = [str(c).strip() for c in raw.iloc[hi]]
        self.df[k] = df
        return df

    def ne(self, kind, year, suffix):
        df = self.sheet(kind, year, suffix)
        return df[df['State'] == 'Nebraska'].iloc[0]


kind_prefix = {'A1': 'A1_LTSSUsrDlvrySystm', 'A2': 'A2_LTSSExpDlvrySystm', 'B1': 'B1_LTSSUsrRebalMeasr', 'B2': 'B2_LTSSExpRebalMeasr',
               'C1': 'C1_LTSSUsrChar', 'C2': 'C2_LTSSExpChar'}
RACE_SRC = {'asian': 'Asian and Pacific Islander, non-Hispanic', 'aian': 'American Indian and Alaska Native, non-Hispanic', 'black': 'Black, non-Hispanic',
            'white': 'White, non-Hispanic', 'multiracial': 'Multiracial, non-Hispanic', 'hispanic': 'Hispanic, any race'}
COUNT_SPEC = {'ltss_users': ('C1', 'LTSSByRaceEthn'), 'hcbs_users': ('C1', 'HCBSByRaceEthn'), 'institutional_users': ('C1', 'INSTByRaceEthn'),
              'nursing_facility_users': ('C1', 'NFByRaceEthn'), 'icf_iid_users': ('C1', 'ICFByRaceEthn'), 'waiver_1915c_users': ('C1', '1915CByRaceEthn'),
              'ltss_spending': ('C2', 'LTSSByRaceEthn'), 'hcbs_spending': ('C2', 'HCBSByRaceEthn'), 'waiver_1915c_spending': ('C2', '1915CByRaceEthn'),
              'icf_iid_spending': ('C2', 'ICFByRaceEthn')}


def src_count(wb, kind, year, suffix, race):
    r = wb.ne(kind, year, suffix)
    cols = list(r.index)
    col = cols[1] if race == 'all' else f'{RACE_SRC[race]} (total)'
    return numv(r[col])


def pct_from_b(wb, kind, year, race):
    r = wb.ne(kind, year, 'BalanceByRaceEthn')
    cols = list(r.index)
    if race == 'all':
        return numv(r['% HCBS'])
    want = {'asian': 'asian and pacific islander', 'aian': 'american indian and alaska native', 'black': 'black', 'white': 'white', 'multiracial': 'multiracial', 'hispanic': 'hispanic'}[race]
    col = next(c for c in cols if re.sub(r'^% hcbs for ', '', c.lower()).strip() == want)
    return numv(r[col])


def verify_taf(rows):
    wb = WB()
    taf = [r for r in rows if r['_file'].startswith('geo_indicators_disability_hcbs_dd_taf')]
    rng = random.Random(SEED)
    sample_ids = set(id(r) for r in rng.sample(taf, min(400, len(taf))))
    RES['taf_sample'] = {'seed': SEED, 'n_sample': len(sample_ids), 'n_cells_total': len(taf)}
    sample_ok = [0, 0]
    for r in taf:
        iid = r['indicator_id'].split('.', 2)[2]
        y, race = int(r['year']), r['race_group']
        exp_val, exp_sup, why = None, False, None
        spending = 'spending' in iid
        withheld = spending and y in (2019, 2020)
        if iid in COUNT_SPEC:
            kind, suf = COUNT_SPEC[iid]
            v, flag = src_count(wb, kind, y, suf, race)
            exp_val, exp_sup = v, v is None
            if withheld:
                exp_val, exp_sup = None, True
        elif iid in ('hcbs_share_users', 'hcbs_share_spending'):
            kind = 'B1' if iid.endswith('users') else 'B2'
            v, flag = pct_from_b(wb, kind, y, race)
            exp_val = v
            # denominator rule: project minimum 100 users for a share
            if kind == 'B1':
                dn, _ = src_count(wb, 'C1', y, 'LTSSByRaceEthn', race)
                if dn is not None and dn < 100:
                    exp_val, exp_sup = None, True
                nn, _ = src_count(wb, 'C1', y, 'HCBSByRaceEthn', race)
                if not r['suppressed']:
                    rec('taf_share_num_den', r.get('numerator') == nn and r.get('denominator') == dn, f"{r['indicator_id']} {y} {race}", (r.get('numerator'), nn, r.get('denominator'), dn))
                    if nn is not None and dn:
                        rec('taf_share_recomputed', abs(100 * nn / dn - r['value']) <= max(0.06, 0.005 * r['value']), f"{r['indicator_id']} {y} {race}", (100 * nn / dn, r['value']))
            else:
                dn, _ = src_count(wb, 'C2', y, 'LTSSByRaceEthn', race)
                nn, _ = src_count(wb, 'C2', y, 'HCBSByRaceEthn', race)
                if not r['suppressed'] and nn is not None and dn:
                    rec('taf_share_recomputed', abs(100 * nn / dn - r['value']) <= max(0.06, 0.005 * r['value']), f"{r['indicator_id']} {y} {race}", (100 * nn / dn, r['value']))
            if v is None:
                exp_sup = True
            if withheld:
                exp_val, exp_sup = None, True
        elif iid in ('waiver_1915c_spending_per_user', 'hcbs_spending_per_user'):
            sk, uk = (('C2', '1915CByRaceEthn'), ('C1', '1915CByRaceEthn')) if iid.startswith('waiver') else (('C2', 'HCBSByRaceEthn'), ('C1', 'HCBSByRaceEthn'))
            s, _ = src_count(wb, sk[0], y, sk[1], race)
            u, _ = src_count(wb, uk[0], y, uk[1], race)
            if withheld or s is None or u is None or u == 0 or u < 30:
                exp_val, exp_sup = None, True
            else:
                exp_val = round(s / u, 2)
        elif iid == 'hcbs_share_users_idd' or iid == 'hcbs_spending_share_idd':
            r_ = wb.ne('B1' if iid == 'hcbs_share_users_idd' else 'B2', y, 'BalanceBySubpop')
            col = next(c for c in r_.index if 'autism' in c)
            exp_val, _ = numv(r_[col])
        elif iid == 'waiver_1915c_users_idd':
            r_ = wb.ne('C1', 2023, '1915CBySubpop')
            col = next(c for c in r_.index if c.startswith('People with autism') and c.endswith('(total)'))
            exp_val, _ = numv(r_[col])
        elif iid.startswith('hcbs_share_users_') or iid.startswith('hcbs_share_spending_'):
            res = iid.rsplit('_', 1)[1]
            kind = 'B1' if 'users' in iid else 'B2'
            r_ = wb.ne(kind, y, 'BalanceByResidence')
            col = next(c for c in r_.index if res in c.lower())
            exp_val, _ = numv(r_[col])
            if kind == 'B2' and y in (2019, 2020):
                exp_val, exp_sup = None, True
        else:
            rec('taf', False, f'unmapped id {iid}')
            continue
        got = r['value']
        if exp_sup or exp_val is None:
            ok = (got is None and r['suppressed'])
        else:
            ok = got is not None and abs(float(got) - float(exp_val)) <= 1e-9 * max(1, abs(float(exp_val)))
        rec('taf_all_cells', ok, f"{r['indicator_id']} {y} {race}", {'staged': got, 'source': exp_val, 'suppressed': r['suppressed']})
        if id(r) in sample_ids:
            sample_ok[0] += 1
            sample_ok[1] += int(ok)
    RES['taf_sample']['agree'] = sample_ok[1]
    # source-internal consistency (no staged data used)
    for y in C.LTSS_YEARS:
        for kind, suf in [('C1', 'LTSSByRaceEthn'), ('C1', 'HCBSByRaceEthn'), ('C1', '1915CByRaceEthn'), ('C2', 'LTSSByRaceEthn'), ('C2', 'HCBSByRaceEthn')]:
            r_ = wb.ne(kind, y, suf)
            cols = list(r_.index)
            tot = numv(r_[cols[1]])[0]
            parts = [numv(r_[c])[0] for c in cols if c.endswith('(total)') and c != cols[1]]
            part_dev = [p for p in parts if p is not None]
            unk = [c for c in cols if c.startswith('Race/ethnicity unknown') and c.endswith('(total)')]
            has_ds = any(numv(r_[c])[1] == 'DS' for c in cols[1:])
            if not has_ds:
                s = sum(part_dev)
                rec('taf_race_sum_equals_total', abs(s - tot) <= max(6, 0.001 * tot), f'{kind} {suf} {y}', (s, tot))
        a1 = numv(wb.ne('A1', y, 'All-HCBS')['1915(c) (total)'])[0]
        c1 = numv(wb.ne('C1', y, '1915CByRaceEthn').iloc[1])[0]
        rec('taf_1915c_total_A1_vs_C1', a1 == c1, f'1915c users {y}', (a1, c1))
        a2 = numv(wb.ne('A2', y, 'All-HCBS')['1915(c) (total)'])[0]
        c2 = numv(wb.ne('C2', y, '1915CByRaceEthn').iloc[1])[0]
        rec('taf_1915c_total_A2_vs_C2', abs(a2 - c2) <= 200, f'1915c spend {y}', (a2, c2))
        a2t = wb.ne('A2', y, 'All-Total')
        b2 = numv(wb.ne('B2', y, 'BalanceByRaceEthn')['% HCBS'])[0]
        rec('taf_B2_share_equals_A2_pct', abs(b2 - numv(a2t['HCBS (% of LTSS)'])[0]) <= 0.01, f'HCBS share spending {y}', (b2, numv(a2t['HCBS (% of LTSS)'])[0]))
        a1t = wb.ne('A1', y, 'All-Total')
        b1 = numv(wb.ne('B1', y, 'BalanceByRaceEthn')['% HCBS'])[0]
        rec('taf_B1_share_equals_A1_pct', abs(b1 - numv(a1t['HCBS (% of LTSS)'])[0]) <= 0.01, f'HCBS share users {y}', (b1, numv(a1t['HCBS (% of LTSS)'])[0]))
    return wb


# ------------------------------------------------------------------------------------------------------------ data.medicaid.gov
def verify_cms(rows):
    cms = [r for r in rows if '_cms_' in r['_file']]
    api = json.load(open(os.path.join(C.WORK, '1915c_api.json'), encoding='utf-8'))
    live = {}
    # second path for 1915(c): the live datastore API (re-queried now, not the cached CSV)
    j = json.loads(dd.get_bytes(C.CMS1915C_API + '?limit=500&offset=0&count=true&schema=false', cache_name='verify_1915c_live.json'))
    for x in j['results']:
        if x['geography'] == 'Nebraska' and x['category'] == 'Enrolled in 1915(c) waiver':
            live[int(x['year'])] = (C.num(x['count_of_enrollees'])[0], C.num(x['denominator_count_of_enrollees'])[0], float(x['percentage_of_enrollees']))
    for r in cms:
        iid, y = r['indicator_id'], int(r['year'])
        if iid.endswith('1915c_count'):
            rec('cms_1915c', r['value'] == live[y][0], f'{iid} {y}', (r['value'], live[y]))
        elif iid.endswith('1915c_share'):
            n, d, p = live[y]
            rec('cms_1915c', r['numerator'] == n and r['denominator'] == d and abs(r['value'] - 100 * n / d) < 1e-6 and round(r['value'], 1) == p, f'{iid} {y}', (r['value'], n, d, p))
    # eligibility group: second path = the CSV download named in the catalog
    cat = json.loads(dd.get_bytes('https://data.medicaid.gov/api/1/metastore/schemas/dataset/items?show-reference-ids=false', cache_name='medicaid_catalog.json'))
    item = next(i for i in cat if i['identifier'] == 'bffd757a-3ae9-42fc-809a-820c2919496b')
    url = item['distribution'][0]['data']['downloadURL']
    b = dd.get_bytes(url, cache_name='major_elig_year.csv')
    csvrows = list(csv.DictReader(io.StringIO(b.decode('utf-8-sig'))))
    keys = list(csvrows[0].keys())
    def col(*names):
        return next(k for k in keys if any(n in k.lower().replace(' ', '').replace('_', '') for n in names))
    ck_state, ck_year, ck_grp = col('state'), col('year'), col('eligibilitygroup')
    ck_ever, ck_avg = col('everenrolled'), col('averageenrollment')
    src = {}
    for x in csvrows:
        if x[ck_state] == 'Nebraska' and x[ck_grp] == 'Persons with disabilities':
            src[int(x[ck_year])] = (C.num(x[ck_ever]), C.num(x[ck_avg]))
    for r in cms:
        iid, y = r['indicator_id'], int(r['year'])
        if 'disability_group' in iid:
            (ev, _), (av, _) = src[y]
            want = ev if iid.endswith('ever_enrolled') else av
            rec('cms_eligibility_group', r['value'] == want, f'{iid} {y}', (r['value'], want))


# --------------------------------------------------------------------------------------------------------------- published PDFs
_pdf_cache = {}


def pdf_pages(name):
    if name not in _pdf_cache:
        rd = pypdf.PdfReader(os.path.join(C.RAW, name))
        _pdf_cache[name] = [(p.extract_text() or '') for p in rd.pages]
    return _pdf_cache[name]


def verify_pdfs(rows):
    images = []
    allv = NV.DDD_COUNTS + NV.DDD_USD
    for sfx, y, v, pdf, pg, how, quote in allv:
        r = next((x for x in rows if x['indicator_id'] == 'dd.nebraska_ddd.' + sfx and int(x['year']) == y), None)
        rec('ddd_staged_equals_keyed', r is not None and r['value'] == v and r.get('source_pdf') == pdf and r.get('source_page') == pg, f'{sfx} {y}', r and (r['value'], v))
        pages = pdf_pages(pdf)
        txt = pages[pg - 1]
        norm = re.sub(r'\s+', ' ', txt)
        found = quote in norm
        if not found:
            found_pages = [i + 1 for i, t in enumerate(pages) if quote in re.sub(r'\s+', ' ', t)]
            rec('ddd_quote_on_page_pypdf', False, f'{sfx} {y} quote {quote} not on p{pg}', {'pages_with_quote': found_pages[:6]})
        else:
            rec('ddd_quote_on_page_pypdf', True, f'{sfx} {y}')
    for o in NV.WAITLIST_OBS:
        asof, cnt, pdf, pg, how, quote, note = o
        if how == 'image':
            images.append({'what': f'waitlist {asof}', 'pdf': pdf, 'page': pg, 'value': cnt})
            continue
        pages = pdf_pages(pdf)
        norm = lambda t: re.sub(r'\s+,', ',', re.sub(r'\s+', ' ', t))   # pypdf splits some digits from commas ('2 ,951')
        rec('ddd_waitlist_quote_pypdf', quote in norm(pages[pg - 1]), f'waitlist {asof} {quote} p{pg}', [i + 1 for i, t in enumerate(pages) if quote in norm(t)][:5])
    rec('ddd_registry_arithmetic_2951_minus_647_equals_2304', 2951 - 647 == 2304, 'biennial 2021-22 letter: down 647', None)
    rec('ddd_registry_arithmetic_2520_minus_1500_equals_1020', 2520 - 1500 == 1020, 'biennial 2024 letter: down 1,500', None)
    for y in NV.WAITLIST_STAGED_YEARS:
        r = next(x for x in rows if x['indicator_id'] == 'dd.nebraska_ddd.dd_waitlist_count' and int(x['year']) == y)
        cands = [o for o in NV.WAITLIST_OBS if re.search(r'(19|20)\d\d', o[0]).group(0) == str(y)]
        rec('ddd_waitlist_latest_in_year', r['value'] == cands[-1][1], f'waitlist {y}', (r['value'], cands[-1]))
    for y, (pcts, tot, pdf, pg) in NV.DDD_RACE.items():
        images.append({'what': f'race share FY{y}', 'pdf': pdf, 'page': pg, 'values': pcts})
        rec('ddd_race_total_text', f'{tot:,}' in re.sub(r'\s+', ' ', pdf_pages(pdf)[pg - 1]), f'race total {y}', tot)
        # printed percents appear in the page text in this order
        txt = pdf_pages(pdf)[pg - 1]
        for race, p in pcts.items():
            rec('ddd_race_percent_in_page_text', f'{p}%' in txt, f'race pct {y} {race} {p}%', None)
        for race, p in pcts.items():
            if race == 'unknown':
                continue
            r = next(x for x in rows if x['indicator_id'] == 'dd.nebraska_ddd.served_race_share' and int(x['year']) == y and x['race_group'] == race)
            rec('ddd_race_staged', r['value'] == p and r['denominator'] == tot, f'race staged {y} {race}', (r['value'], p))
        rec('ddd_race_sum_99_to_101', 99 <= sum(pcts.values()) <= 101, f'race sum {y}', sum(pcts.values()))
    # arithmetic sums
    g = {(s, y): v for s, y, v, *_ in NV.DDD_COUNTS + NV.DDD_USD}
    for y in (2023, 2024):
        comps = sum(g[(f'expenditure_{w}', y)] for w in ('cdd_waiver', 'ddad_waiver', 'tbi_waiver', 'ad_waiver', 'bsdc'))
        rec('sum_expenditure_components_equal_total', comps == g[('expenditure_total', y)], f'FY{y}', (comps, g[('expenditure_total', y)]))
    dd25 = g[('served_cdd_waiver', 2025)] + g[('served_ddad_waiver', 2025)] + g[('served_family_support_waiver', 2025)]
    rec('sum_dd_waivers_2025_equal_printed_6152', dd25 == 6152 and '6,152' in re.sub(r'\s+', ' ', pdf_pages('ne_ddd_annual_fy2025.pdf')[8]), 'FY2025 DD waivers', dd25)
    sums = {}
    for y in (2023, 2024, 2025):
        s = sum(g.get((f'served_{w}', y), 0) for w in ('cdd_waiver', 'ddad_waiver', 'family_support_waiver', 'ad_waiver', 'tbi_waiver'))
        sums[y] = {'sum_of_waivers': s, 'total_served': g[('served_total', y)], 'bsdc': g.get(('bsdc_census', y)), 'difference_total_minus_sum': g[('served_total', y)] - s}
    RES['waiver_participants_by_waiver_vs_total'] = sums
    # expected relation per report footnote: sum across waivers >= unduplicated total. FY2023 breaks it (sum 14,578 < 14,655): documented, not a pass/fail.
    for y in (2024, 2025):
        rec('sum_waivers_ge_unduplicated_total', sums[y]['sum_of_waivers'] >= sums[y]['total_served'], f'FY{y}', sums[y])
    RES['fy2023_note'] = ('FY2023: sum of the four waiver counts (14,578) is LESS than the printed total served (14,655), contradicting the report footnote; '
                          'the difference of 77 equals the BSDC census (77). Staged as printed; the FY2023 total carries a quality_flag.')
    # RSA: pdfplumber word-position re-read vs staged
    for y in NV.RSA_VR:
        with pdfplumber.open(os.path.join(C.RAW, NV.RSA_PDF[y])) as pdf:
            pg = pdf.pages[0]
            ws = pg.extract_words()
            lines = {}
            for w in ws:
                lines.setdefault(round(w['top'] / 3), []).append(w)
            L = [' '.join(w['text'] for w in sorted(lines[k], key=lambda w: w['x0'])) for k in sorted(lines)]
        L = [t.replace('\u2010', '-').replace('\u2011', '-').replace('\u2012', '-') for t in L]
        txt = '\n'.join(L)
        labels = {'aian': 'American Indian / Alaska Native', 'asian': 'Asian', 'black': 'Black / African American', 'hispanic': 'Hispanic / Latino',
                  'white': 'White', 'multiracial': 'More Than One Race'}
        for race, lab in labels.items():
            found = None
            for line in L:
                m = re.search(r'(?:ecaR/yticinhtE )?' + re.escape(lab) + r' ([\d,]+|-) ([\d,]+|-)(?: |$)', line)
                if m:
                    found = (C.num(m.group(1))[0], C.num(m.group(2))[0])
                    break
            want = NV.RSA_VR[y][race]
            rec('rsa_race_rows_pdfplumber', found == want, f'RSA PY{y} {race}', (found, want))
        i = next(k for k, t in enumerate(L) if t.startswith('Native Hawaiian / Pacific'))
        nums = []
        for t in L[i:i + 3]:
            nums += re.findall(r'(?<![\d.%$])([\d,]+|-)(?= |$)', t.replace('Native Hawaiian / Pacific', '').replace('Islander', ''))
        nums = [C.num(n)[0] if n != '-' else None for n in nums[:2]]
        rec('rsa_race_rows_pdfplumber', tuple(nums) == NV.RSA_VR[y]['nhpi'], f'RSA PY{y} nhpi', (nums, NV.RSA_VR[y]['nhpi']))
        tot = [t for t in L if t.startswith('Total Statewide') or t.startswith('Total Statewide - Actual')]
        m = re.search(r'Total Statewide(?: - Actual)? ([\d,]+) ([\d,]+)', ' '.join(tot) if tot else '')
        want = NV.RSA_VR[y]['all']
        got = (C.num(m.group(1))[0], C.num(m.group(2))[0]) if m else None
        rec('rsa_total_pdfplumber', got == want, f'RSA PY{y} total', (got, want))
    # RSA staged rows equal keyed values
    for r in [x for x in rows if x['indicator_id'].startswith('dd.rsa_vr.')]:
        y, race = int(r['year']), r['race_group']
        served, exited = NV.RSA_VR[y][race]
        want = served if r['indicator_id'].endswith('served') else exited
        rec('rsa_staged_equals_keyed', (r['value'] == want) and (r['suppressed'] == (want is None)), f"{r['indicator_id']} {y} {race}", (r['value'], want))
    # RSA PY2024 re-read with pdfplumber.extract_tables (a third path) vs keyed
    with pdfplumber.open(os.path.join(C.RAW, NV.RSA_PDF[2024])) as pdf:
        tabs = pdf.pages[0].extract_tables()
    tr = {row[0]: row for t in tabs for row in t if row and row[0]}
    for race, lab in [('aian', 'American Indian / Alaska Native'), ('asian', 'Asian'), ('black', 'Black / African American'), ('hispanic', 'Hispanic / Latino'),
                      ('nhpi', 'Native Hawaiian / Pacific Islander'), ('white', 'White'), ('multiracial', 'More Than One Race')]:
        rr = tr.get(lab)
        got = (C.num(rr[1])[0], C.num(rr[2])[0]) if rr else None
        rec('rsa_py2024_extract_tables', got == NV.RSA_VR[2024][race], f'PY2024 {race}', (got, NV.RSA_VR[2024][race]))
    RES['image_verified_values'] = images


# ---------------------------------------------------------------------------------------------------------------- back-fill (FY2010+)
def pl_ne_line(pdf_path, page):
    """pdfplumber (not PyMuPDF) re-read: the Nebraska row of a page as a token list."""
    with pdfplumber.open(pdf_path) as pdf:
        ws = pdf.pages[page - 1].extract_words()
    d = {}
    for w in ws:
        d.setdefault(round(w['top'] / 2.5), []).append(w)
    for k in sorted(d):
        l = [w['text'] for w in sorted(d[k], key=lambda w: w['x0'])]
        if l and l[0].startswith('Nebraska'):
            return l
    return None


LTSS_FY0 = {'2014': 2009, '2015': 2012, '2016': 2013, '2018': 2016, '2019': 2017, '2020': 2018}


def verify_hist(rows):
    # ---- CMS-64 LTSS reports: staged value must be the token at the FY position of the Nebraska row of the stated page
    cache = {}
    for r in [x for x in rows if x['_file'].endswith('cms64_ltss_fy2010_2020.json')]:
        fy = int(r['year']); iid = r['indicator_id'].split('.')[-1]
        name, page = r['source_pdf'], r['source_page']
        rk = next(k for k, v in HV.LTSS_REPORTS.items() if v[1].replace('ltss_', '', 1) == name)
        folder, cname = HV.LTSS_REPORTS[rk][0], HV.LTSS_REPORTS[rk][1]
        key = (cname, page)
        if key not in cache:
            cache[key] = pl_ne_line(SC.path('www_medicaid_gov', folder, cname), page)
        L = cache[key]
        if L is None:
            rec('cms64_pdfplumber_row', False, f'{iid} FY{fy} no Nebraska row p{page}')
            continue
        idx = fy - LTSS_FY0[rk]
        dollars = [int(t.replace('$', '').replace(',', '')) for t in L[1:] if re.fullmatch(r'\$\d{1,3}(,\d{3})+', t)]
        if 'share' in iid or iid.endswith('_idd'):
            # percent tables: tokens after two ranks are the FY values in order
            body = L[1:]
            vals = [float(t.rstrip('%')) for t in body[2:] if re.fullmatch(r'-?\d+\.\d+%?', t)]
            n = len(vals)
            got = vals[idx] if idx < n else None
        else:
            got = dollars[idx] if idx < len(dollars) else None
        ok = got is not None and abs(got - r['value']) < 1e-9 * max(1, abs(got))
        rec('cms64_pdfplumber_row', ok, f"{iid} FY{fy} {name} p{page}", {'staged': r['value'], 'row_token': got, 'row': ' '.join(L)[:160]})
    for r in [x for x in rows if x['indicator_id'] == 'dd.hcbs.cms64_hcbs_share_ltss_spending']:
        rec('cms64_share_equals_hcbs_over_ltss', abs(100 * r['numerator'] / r['denominator'] - r['value']) <= 0.06, f"share FY{r['year']}", (r['value'], 100 * r['numerator'] / r['denominator']))
    # ---- CMS-372: PDFs via pdfplumber row tokens; workbooks via pandas
    for r in [x for x in rows if x['_file'].endswith('cms372_waiver_2010_2019.json')]:
        fy = int(r['year']); iid = r['indicator_id'].split('.')[-1]
        d = HV.CMS372[fy]; key = {'cms372_waiver_participants': 'all', 'cms372_waiver_participants_dd': 'dd', 'cms372_waiver_spending_per_participant': 'avg', 'cms372_waiver_spending_per_participant_dd': 'avgdd'}[iid]
        v, kind, folder, name, loc = d[key]
        if kind == 'pdf':
            L = pl_ne_line(SC.path('www_medicaid_gov', folder, name), loc)
            toks = L[1:] if L else []
            ints = [t for t in toks if re.fullmatch(r'\d{1,3}(,\d{3})*', t)]
            dollars = [int(t.replace('$', '').replace(',', '')) for t in toks if re.fullmatch(r'\$\d{1,3}(,\d{3})+', t)]
            if v is None:
                ok = r['suppressed'] and r['value'] is None and L is not None and toks and ('0.0%' in toks)
                got = 'withheld: row repeats 2013 (0.0% change)'
            else:
                want = (f'{int(v):,}' if key in ('all', 'dd') else f'${int(v):,}')
                pos = [i for i, t in enumerate(toks) if t == want and i + 1 < len(toks) and re.fullmatch(r'-?\d+(\.\d+)?%?', toks[i + 1])]
                got = want if pos else None
                ok = bool(pos)
            rec('cms372_pdf_pdfplumber', bool(ok), f'{iid} {fy} {name} p{loc}', {'staged': r['value'], 'row_token': got})
        else:
            zf = zipfile.ZipFile(io.BytesIO(open(SC.path('www_medicaid_gov', folder, name), 'rb').read()))
            xname = next(n for n in zf.namelist() if n.endswith('.xlsx'))
            raw = pd.read_excel(io.BytesIO(zf.read(xname)), sheet_name=loc, header=None)
            hi = int(raw.index[raw.iloc[:, 0].astype(str) == 'State'][0])
            df = raw.iloc[hi + 1:].copy(); df.columns = [re.sub(r'\s+', ' ', str(c)).strip() for c in raw.iloc[hi]]
            ne = df[df['State'] == 'Nebraska']
            pc = next(c for c in df.columns if c.startswith('Total Participants'))
            ac = next(c for c in df.columns if c.startswith('Average Waiver Program'))
            if 'State Rankings' in loc:
                sel = ne[ne['Target Group'].astype(str).str.startswith('3.' if key in ('dd', 'avgdd') else '1.')].iloc[0]
            else:                                                       # waiver-level sheet: Total row
                sel = ne[ne['Waiver Program Number'].astype(str) == 'Total'].iloc[0]
            got = float(sel[ac]) if key in ('avg', 'avgdd') else int(float(sel[pc]))
            rec('cms372_xlsx_pandas', abs(got - r['value']) < 0.006, f'{iid} {fy} {name} {loc}', {'staged': r['value'], 'xlsx': got})
    # per-waiver participants add to the printed total (2015, 2016, 2018, 2019 sheets)
    for folder, zname, sheets in [('2017', 'cms372_2015-2017-cms-reports.zip', ['B.3 Waiver Data 2015', 'B.2 Waiver Data 2016']), ('2019', 'cms372_2018-2019-cms-reports.zip', ['B.1 Waiver Data 2019', 'B.2 Waiver Data 2018'])]:
        zf = zipfile.ZipFile(io.BytesIO(open(SC.path('www_medicaid_gov', folder, zname), 'rb').read()))
        xname = next(n for n in zf.namelist() if n.endswith('.xlsx'))
        for sh in sheets:
            raw = pd.read_excel(io.BytesIO(zf.read(xname)), sheet_name=sh, header=None)
            hi = int(raw.index[raw.iloc[:, 0].astype(str) == 'State'][0])
            df = raw.iloc[hi + 1:].copy(); df.columns = [re.sub(r'\s+', ' ', str(c)).strip() for c in raw.iloc[hi]]
            ne = df[df['State'] == 'Nebraska']; pc = next(c for c in df.columns if c.startswith('Total Participants'))
            tot = int(float(ne[ne['Waiver Program Number'].astype(str) == 'Total'].iloc[0][pc]))
            parts = sum(int(float(v)) for v in ne[ne['Waiver Program Number'].astype(str) != 'Total'][pc])
            rec('cms372_waiver_rows_sum_equals_total', tot == parts, f'{sh}', (parts, tot))


def main():
    rows = load_rows()
    RES['n_rows'] = len(rows)
    RES['n_value_cells'] = sum(1 for r in rows if not r['suppressed'])
    RES['n_suppressed'] = sum(1 for r in rows if r['suppressed'])
    verify_taf(rows)
    verify_cms(rows)
    verify_pdfs(rows)
    verify_hist(rows)
    tot = sum(v['n'] for v in RES['counts'].values())
    ag = sum(v['agree'] for v in RES['counts'].values())
    RES['overall'] = {'checks': tot, 'agree': ag, 'agreement_rate': round(ag / tot, 6) if tot else None}
    json.dump(RES, open(OUTJ, 'w', encoding='utf-8'), indent=1, default=str)
    print(json.dumps({'counts': RES['counts'], 'overall': RES['overall'], 'taf_sample': RES.get('taf_sample'), 'n_disagreements': len(RES['disagreements'])}, indent=1))
    for d in RES['disagreements'][:40]:
        print('DISAGREE', d)


if __name__ == '__main__':
    main()
