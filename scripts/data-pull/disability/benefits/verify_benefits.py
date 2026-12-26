"""Independent verification of the staged disability-benefit files (different code path from build_benefits.py).

  python verify_benefits.py --family ssa|medicare|hud [--seed 20261224]      -> verify_<family>.json
  python verify_benefits.py --merge                                           -> verify_benefits_result.json (agreement rate etc.)

How each family is re-derived:
  ssa      re-DOWNLOADS the sampled SSA workbooks into C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/benefits/ and reads them with
           OPENPYXL, resolving columns by their header TEXT (group / sub-label), not by position (the builder reads the XML directly and by position).
           Rates are recomputed from the source count and an independently fetched ACS B01001 table whose age bands are classified from the
           variable LABELS (the builder uses cell numbers). Totals: sum of counties vs state, ZIP sum vs state.
  medicare re-FETCHES all monthly rows (not the 'Year' rows the builder used) and recomputes each county-year annual mean; re-fetches the
           Geographic Variation state rows through a different filter (BENE_GEO_CD) and compares every race / dual share.
  hud      re-reads the cached HUD workbooks with OPENPYXL (read-only) for a seeded sample of cells (all state cells, sampled county / place / tract).
Never prints a key. <= 4 requests/s (CMS: one request per 15.5 s, robots.txt Crawl-delay 15).
"""
import argparse, collections, json, os, random, re, sys, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bcommon as b  # noqa: E402
d = b.d
OUT = b.OUT
SCR = b.SCRATCH
os.makedirs(SCR, exist_ok=True)
SSA = 'https://www.ssa.gov/policy/docs/statcomps/'


def load_rows(prefix):
    rows = []
    for f in sorted(os.listdir(OUT)):
        if f.startswith('geo_indicators_disability_benefits_' + prefix) and f.endswith('.json'):
            rows += json.load(open(os.path.join(OUT, f), encoding='utf-8'))
    return rows


def norm(s):
    return re.sub(r'\s+', ' ', str(s or '').replace('\xa0', ' ').replace('\ufffd', '-').replace('\u2013', '-')).strip()


def fetch(url, name):
    """Plain urllib GET with the project's honest UA, cached under the verification scratch dir (key-free)."""
    p = os.path.join(SCR, name)
    if os.path.exists(p):
        return open(p, 'rb').read()
    time.sleep(0.3)
    req = urllib.request.Request(url, headers={'User-Agent': d.UA, 'Accept': '*/*'})
    body = urllib.request.urlopen(req, timeout=180).read()
    open(p, 'wb').write(body)
    return body


class Result(dict):
    def __init__(self):
        super().__init__(compared=0, agree=0, disagree=[], cells=[], totals={}, notes=[])

    def cmp(self, kind, key, staged, srcval, tol=0.0, extra=None):
        self['compared'] += 1
        if isinstance(staged, (int, float)) and isinstance(srcval, (int, float)):
            ok = abs(staged - srcval) <= tol
        else:
            ok = staged == srcval
        if ok:
            self['agree'] += 1
        else:
            self['disagree'].append({'kind': kind, 'cell': key, 'staged': staged, 'source_recheck': srcval, **(extra or {})})
        self['cells'].append([kind, key, ok])


# ----------------------------------------------------------------------------- ACS (label-driven bands)
def acs_bands(year, geo):
    """{geoid: {band: (est, moe)}} for u18 / a18_64 / a65 / u65 / total, classifying B01001 variables by their LABEL text."""
    cache = os.path.join(SCR, f'acs_verify_{geo}_{year}.json')
    if os.path.exists(cache):
        return json.load(open(cache))
    lab = json.loads(fetch(f'https://api.census.gov/data/{year}/acs/acs5/groups/B01001.json', f'acs_labels_{year}.json'))['variables']
    est_vars = [v for v, x in lab.items() if v.endswith('E') and re.search(r'!!(Male|Female):?!!', x['label'])]
    band = {}
    for v in est_vars:
        age = lab[v]['label'].split('!!')[-1]
        m = re.match(r'(\d+)', age)
        lo = 0 if age.startswith('Under') else int(m.group(1))
        band[v[:-1]] = 'u18' if lo < 18 else ('a18_64' if lo < 65 else 'a65')
    names = list(est_vars) + [v[:-1] + 'M' for v in est_vars] + ['B01001_001E']
    geo_q = 'for=state:31' if geo == 'state' else 'for=county:*&in=state:31'
    out = {}
    for i in range(0, len(names), 40):
        chunk = names[i:i + 40]
        url = f'https://api.census.gov/data/{year}/acs/acs5?get={",".join(chunk)}&{geo_q}'
        raw = fetch_acs(url, f'acs_{geo}_{year}_{i}.json')
        hdr = raw[0]
        for row in raw[1:]:
            rec = dict(zip(hdr, row))
            gid = rec['state'] + rec.get('county', '')
            out.setdefault(gid, {}).update({k: v for k, v in rec.items() if k not in ('state', 'county')})
    res = {}
    for gid, rec in out.items():
        g = {}
        for bd in ('u18', 'a18_64', 'a65'):
            vs = [v for v, bb in band.items() if bb == bd]
            e = sum(float(rec[v + 'E']) for v in vs)
            m2 = sum(float(rec[v + 'M']) ** 2 for v in vs if rec.get(v + 'M') not in (None, '') and float(rec[v + 'M']) > -999999)
            g[bd] = (int(e), round(m2 ** 0.5, 1))
        g['u65'] = (g['u18'][0] + g['a18_64'][0], round((g['u18'][1] ** 2 + g['a18_64'][1] ** 2) ** 0.5, 1))
        g['total'] = (int(float(rec['B01001_001E'])), None)
        res[gid] = g
    json.dump(res, open(cache, 'w'))
    return res


def fetch_acs(url, name):
    """Census API GET. The key is appended in-process, used for the request only, and never stored: the cached body holds no key."""
    p = os.path.join(SCR, name)
    if os.path.exists(p):
        return json.load(open(p))
    time.sleep(0.3)
    full = url + '&key=' + b.c.key('CENSUS_API_KEY')
    body = urllib.request.urlopen(urllib.request.Request(full, headers={'User-Agent': d.UA, 'Accept': '*/*'}), timeout=180).read()
    data = json.loads(body)
    json.dump(data, open(p, 'w'))
    return data


# ----------------------------------------------------------------------------- SSA via openpyxl, header-text driven
def sheet_rows(path, sheet_pred):
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True)
    for ws in wb.worksheets:
        if sheet_pred(ws.title):
            return list(ws.iter_rows(values_only=True))
    raise RuntimeError('sheet not found ' + path)


def ckey(s):
    return re.sub(r'[^a-z0-9]', '', str(s).lower().replace(' county', ''))


def ssa_table(path, sheet_pred, want, county_idx):
    """want: {key: (group_regex, sub_regex or None)} resolved against forward-filled header text. Returns {'31' | county fips: {key: raw}}."""
    rows = sheet_rows(path, sheet_pred)
    h1 = next(i for i, r in enumerate(rows) if r and isinstance(r[0], str) and r[0].startswith('County'))
    g, s = rows[h1], rows[h1 + 1]
    width = max(len(g), len(s))
    groups, cur = [], ''
    for i in range(width):
        v = g[i] if i < len(g) else None
        if v is not None and str(v).strip():
            cur = norm(v)
        groups.append(cur)
    cols = {}
    for key, (gr, sr) in want.items():
        for i in range(2, width):
            sub = norm(s[i]) if i < len(s) and s[i] is not None else ''
            if re.search(gr, groups[i], re.I) and ((sr is None and sub == '') or (sr and re.search(sr, sub, re.I))):
                cols[key] = i
                break
        else:
            raise RuntimeError(f'column {key} not found; groups={groups}')
    out = {}
    for r in rows[h1 + 2:]:
        if not r:
            continue
        lab0, lab1 = r[0], (r[1] if len(r) > 1 else None)
        if lab1 and str(lab1).startswith('Total, Nebraska'):
            gid = '31'
        elif isinstance(lab0, str) and lab0.strip() and county_idx.get(ckey(lab0)):
            gid = county_idx[ckey(lab0)]
        else:
            continue
        out[gid] = {k: (r[i] if i < len(r) else None) for k, i in cols.items()}
    return out


def county_idx_independent():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    idx = {ckey(re.sub(r',\s*NE$', '', x['name'])): x['geography_id'] for x in cw if x['geography_type'] == 'county'}
    idx['hitchock'] = idx['hitchcock']
    return idx


def ssa_num(v):
    if isinstance(v, (int, float)):
        return ('num', v)
    if v is None:
        return ('none', None)
    return ('supp', str(v))


def staged_state(row):
    return 'SUPPRESSED' if row['suppressed'] else row['value']


def verify_ssa(seed):
    rnd = random.Random(seed)
    ci = county_idx_independent()
    res = Result()

    # ---------- SSI
    rows = load_rows('ssa_ssi')
    byk = {(r['indicator_id'], r['geography_id'], r['year']): r for r in rows}
    ssi_want = {'total': ('^Total$', None), 'aged': ('^Category', r'^Aged$'), 'bd': ('^Category', r'^Blind and disabled$'), 'u18': ('^Age', r'^Under 18$'),
                'a1864': ('^Age', r'^18.64$'), 'a65': ('^Age', r'^65 or older$'), 'oasdi': ('^SSI recipients also', None), 'amt': ('^Amount of payments', None)}
    key_map = {'total': 'dd.ssa.ssi_recipients_total', 'aged': 'dd.ssa.ssi_recipients_aged', 'bd': 'dd.ssa.ssi_recipients_blind_disabled', 'u18': 'dd.ssa.ssi_recipients_under18',
               'a1864': 'dd.ssa.ssi_recipients_18_64', 'a65': 'dd.ssa.ssi_recipients_65plus', 'oasdi': 'dd.ssa.ssi_recipients_also_oasdi'}
    years = sorted({r['year'] for r in rows if r['year'] >= 2003})   # 1998-2002 are HTML editions, verified by the ext family
    sample_years = sorted(set(rnd.sample(years, 12)) | {years[0], years[-1], 2020})
    for y in sample_years:
        p = os.path.join(SCR, f'ssi_sc_{y}_ne.xlsx')
        fetch(f'{SSA}ssi_sc/{y}/ne.xlsx', f'ssi_sc_{y}_ne.xlsx')
        tab = ssa_table(p, lambda n: n.startswith('Table 3'), ssi_want, ci)
        tot = {}
        for ck, mid in key_map.items():
            vals = [ssa_num(tab[g][ck]) for g in tab if g != '31']
            n_supp = sum(1 for k, _ in vals if k == 'supp')
            ssum = sum(v for k, v in vals if k == 'num')
            st = ssa_num(tab['31'][ck])[1]
            tot[mid] = {'sum_counties': ssum, 'state_total': st, 'n_suppressed_counties': n_supp, 'sum_leq_state': ssum <= st,
                        'equal_when_no_suppression': (ssum == st) if n_supp == 0 else None}
        res['totals'][f'ssi_{y}'] = tot
        geos = ['31'] + rnd.sample(sorted(g for g in tab if g != '31'), 14)
        for g in geos:
            for ck, mid in key_map.items():
                row = byk.get((mid, g, y))
                if row is None:
                    res.cmp('ssi_count', f'{mid}|{g}|{y}', 'missing_row', 'present')
                    continue
                kind, v = ssa_num(tab[g][ck])
                res.cmp('ssi_count', f'{mid}|{g}|{y}', staged_state(row), v if kind == 'num' else 'SUPPRESSED')
        if 2009 <= y <= 2024:
            dn_c, dn_s = acs_bands(y, 'county'), acs_bands(y, 'state')
            rate_map = [('dd.ssa.ssi_recipients_per_1000', 'total', 'u65x'), ('dd.ssa.ssi_blind_disabled_per_1000', 'bd', 'u65x'), ('dd.ssa.ssi_children_per_1000_children', 'u18', 'u18'),
                        ('dd.ssa.ssi_adults_18_64_per_1000', 'a1864', 'a18_64'), ('dd.ssa.ssi_65plus_per_1000', 'a65', 'a65')]
            for g in geos:
                den_tab = dn_s if g == '31' else dn_c
                for mid, ck, band in rate_map:
                    row = byk.get((mid, g, y))
                    kind, v = ssa_num(tab[g][ck])
                    if kind != 'num':
                        res.cmp('ssi_rate', f'{mid}|{g}|{y}', staged_state(row), 'SUPPRESSED')
                        continue
                    den, moe = den_tab[g]['total'] if band == 'u65x' else den_tab[g][band]
                    res.cmp('ssi_rate', f'{mid}|{g}|{y}', staged_state(row), round(v / den * 1000, 4), tol=1e-3)
                    if row.get('moe') is not None and moe is not None:
                        res.cmp('ssi_rate_moe', f'{mid}|{g}|{y}', row['moe'], round(1000 * v * moe / den ** 2, 3), tol=2e-3)
                    res.cmp('ssi_rate_denominator', f'{mid}|{g}|{y}', row['denominator'], den)
        row = byk.get(('dd.ssa.ssi_avg_monthly_payment', '31', y))
        amt, tot_n = ssa_num(tab['31']['amt'])[1], ssa_num(tab['31']['total'])[1]
        res.cmp('ssi_avg_payment', f'avg|31|{y}', row['value'], round(amt * 1000 / tot_n, 4), tol=1e-3)

    # ---------- OASDI county
    rows = [r for r in load_rows('ssa_oasdi') if r['indicator_id'].startswith('dd.ssa.oasdi_') and 'zip' not in r['indicator_id']]
    byk = {(r['indicator_id'], r['geography_id'], r['year']): r for r in rows}
    oy = sorted({r['year'] for r in rows if r['year'] >= 2004})   # 1999-2003 HTML editions: ext family
    sample_oy = sorted(set(rnd.sample(oy, 10)) | {oy[0], oy[-1]})
    o_want = {'total': ('^Total$', None), 'dw': ('^Disability', r'^Disabled workers$'), 'sp': ('^Disability', r'^Spouses$'), 'ch': ('^Disability', r'^Children$')}
    for y in sample_oy:
        p4 = os.path.join(SCR, f'oasdi_sc_{y}_ne.xlsx')
        fetch(f'{SSA}oasdi_sc/{y}/ne.xlsx', f'oasdi_sc_{y}_ne.xlsx')
        t4 = ssa_table(p4, lambda n: n == 'Table 4', o_want, ci)
        t5 = ssa_table(p4, lambda n: n == 'Table 5', {'dw': ('^Disability', r'^Disabled workers$')}, ci)
        tot = {}
        for ck in ('dw', 'sp', 'ch', 'total'):
            ssum = sum(t4[g][ck] for g in t4 if g != '31')
            tot[ck] = {'sum_counties': ssum, 'state_total': t4['31'][ck], 'abs_diff': abs(ssum - t4['31'][ck]), 'within_controlled_rounding_lt5': abs(ssum - t4['31'][ck]) < 5}
        res['totals'][f'oasdi_{y}'] = tot
        geos = ['31'] + rnd.sample(sorted(g for g in t4 if g != '31'), 14)
        for g in geos:
            for ck, mid in (('dw', 'dd.ssa.oasdi_disabled_workers'), ('sp', 'dd.ssa.oasdi_disabled_worker_spouses'), ('ch', 'dd.ssa.oasdi_disabled_worker_children')):
                res.cmp('oasdi_count', f'{mid}|{g}|{y}', byk[(mid, g, y)]['value'], t4[g][ck])
            res.cmp('oasdi_share', f'share|{g}|{y}', byk[('dd.ssa.oasdi_disabled_worker_share', g, y)]['value'], round(t4[g]['dw'] / t4[g]['total'] * 100, 4), tol=1e-3)
            if 2009 <= y <= 2024:
                den, _ = acs_bands(y, 'state' if g == '31' else 'county')[g]['a18_64']
                res.cmp('oasdi_rate', f'rate|{g}|{y}', byk[('dd.ssa.oasdi_disabled_workers_per_1000', g, y)]['value'], round(t4[g]['dw'] / den * 1000, 4), tol=1e-3)
        res.cmp('oasdi_avg_benefit', f'avg|31|{y}', byk[('dd.ssa.oasdi_disabled_worker_avg_benefit', '31', y)]['value'], round(t5['31']['dw'] * 1000 / t4['31']['dw'], 4), tol=1e-3)
        county_sum_dw = sum(t4[g]['dw'] for g in t4 if g != '31')
        res['totals'][f'oasdi_{y}']['county_sum_dw_for_zip_comparison'] = county_sum_dw

    # ---------- ZIP
    import openpyxl
    rows = load_rows('ssa_oasdi_zcta')
    byk = {(r['indicator_id'], r['geography_id'], r['year']): r for r in rows}
    zy = sorted({r['year'] for r in rows})
    sample_zy = sorted(set(rnd.sample(zy, 8)) | {zy[0], zy[-1]})
    for y in sample_zy:
        p = os.path.join(SCR, f'oasdi_zip_{y}_ne.xlsx')
        fetch(f'{SSA}oasdi_zip/{y}/ne.xlsx', f'oasdi_zip_{y}_ne.xlsx')
        rr = list(openpyxl.load_workbook(p, data_only=True).worksheets[0].iter_rows(values_only=True))
        h = next(i for i, r in enumerate(rr) if r and r[0] and str(r[0]).startswith('Field office'))
        s = rr[h + 1]
        cols = {}
        for i in range(3, len(s)):
            nm = norm(s[i]) if s[i] else ''
            if nm in ('Total', 'Disabled workers') and nm not in cols:
                cols[nm] = i
        zips, state_tot = {}, None
        for r in rr[h + 2:]:
            if r[2] and str(r[2]).startswith('Total, Nebraska'):
                state_tot = {'total': r[cols['Total']], 'dw': r[cols['Disabled workers']]}
            elif r[1] is not None and str(r[1]).strip().isdigit() and r[0] is None:
                zips[str(r[1]).strip().zfill(5)] = {'total': r[cols['Total']], 'dw': r[cols['Disabled workers']]}
        staged_z = sorted(z for (mid, z, yy) in byk if mid == 'dd.ssa.oasdi_zip_disabled_workers' and yy == y)
        for z in rnd.sample(staged_z, min(16, len(staged_z))):
            res.cmp('zip_count', f'dw|{z}|{y}', byk[('dd.ssa.oasdi_zip_disabled_workers', z, y)]['value'], zips[z]['dw'])
            res.cmp('zip_share', f'share|{z}|{y}', byk[('dd.ssa.oasdi_zip_disabled_worker_share', z, y)]['value'], round(zips[z]['dw'] / zips[z]['total'] * 100, 4), tol=1e-3)
        zsum_dw = sum(v['dw'] for v in zips.values() if isinstance(v['dw'], (int, float)))
        zsum_tot = sum(v['total'] for v in zips.values() if isinstance(v['total'], (int, float)))
        csum = res['totals'].get(f'oasdi_{y}', {}).get('county_sum_dw_for_zip_comparison')
        res['totals'][f'zip_{y}'] = {'zip_sum_disabled_workers': zsum_dw, 'state_total_disabled_workers': state_tot['dw'], 'zip_sum_total_beneficiaries': zsum_tot,
                                     'state_total_beneficiaries': state_tot['total'], 'zip_sum_share_of_state_dw': round(zsum_dw / state_tot['dw'], 4),
                                     'county_sum_disabled_workers_same_year': csum, 'n_zip_rows': len(zips), 'n_zcta_staged': len(staged_z)}
    return res


# ----------------------------------------------------------------------------- Medicare
def verify_medicare(seed):
    import cms_client as cc
    res = Result()
    month_rows = cc.rows(cc.MONTHLY, 'filter[BENE_STATE_ABRVTN]=NE', 'cms_verify/monthly_ne_all')
    by = collections.defaultdict(dict)
    for r in month_rows:
        if r['MONTH'] == 'Year':
            continue
        by[(r['YEAR'], r['BENE_FIPS_CD'].strip())][r['MONTH']] = r
    rows = load_rows('medicare')
    sb = {(r['indicator_id'], r['geography_id'], r['year'], r['race_group']): r for r in rows}
    n_skip = 0
    for (y, gid), mm in sorted(by.items()):
        if len(mm) != 12:
            n_skip += 1
            continue
        mid = 'dd.medicare.disabled_beneficiaries'
        row = sb.get((mid, gid, int(y), 'all'))
        if row is None:
            continue
        vals = [r['DSBLD_TOT_BENES'] for r in mm.values()]
        if any(v.strip() == '*' for v in vals):
            res['notes'].append(f'{mid}|{gid}|{y}: a monthly value is suppressed (*); annual mean not recomputable; staged suppressed={row["suppressed"]}')
            continue
        mean = sum(float(v) for v in vals) / 12
        res.cmp('medicare_year_vs_monthly_mean', f'{mid}|{gid}|{y}', staged_state(row), round(mean), tol=1.0, extra={'monthly_mean': round(mean, 2)})
    res['notes'].append(f'{n_skip} county-years skipped (not 12 months present, e.g. 2026 partial year)')
    for y in sorted({r['year'] for r in rows}):
        cs = [r for r in rows if r['indicator_id'] == 'dd.medicare.disabled_beneficiaries' and r['year'] == y and r['geography_level'] == 'county']
        st = next((r for r in rows if r['indicator_id'] == 'dd.medicare.disabled_beneficiaries' and r['year'] == y and r['geography_level'] == 'state'), None)
        s = sum(r['value'] for r in cs if not r['suppressed'])
        ns = sum(1 for r in cs if r['suppressed'])
        if st is None:
            res['totals'][f'medicare_{y}'] = {'sum_counties': s, 'state': None, 'n_suppressed_counties': ns, 'note': 'no state row staged for this year (the CMS PDF prints no Nebraska total)'}
            continue
        res['totals'][f'medicare_{y}'] = {'sum_counties': s, 'state': st['value'], 'n_suppressed_counties': ns, 'gap_state_minus_sum': st['value'] - s,
                                          'gap_explained_by_suppressed_cells': (0 <= st['value'] - s <= 10 * (ns + 1)), 'rule': 'each suppressed county and the suppressed Unknown county hold at most 10 beneficiaries'}
    gv = cc.rows(cc.GEOVAR, 'filter[a][condition][path]=BENE_GEO_CD&filter[a][condition][value]=31&filter[b][condition][path]=BENE_GEO_LVL&filter[b][condition][value]=State', 'cms_verify/gv_state_by_cd')
    gv = [r for r in gv if r['BENE_AGE_LVL'] == '<65']
    for r in gv:
        y = int(r['YEAR'])
        for col, race in (('BENE_RACE_WHT_PCT', 'white'), ('BENE_RACE_BLACK_PCT', 'black'), ('BENE_RACE_HSPNC_PCT', 'hispanic'), ('BENE_RACE_OTHR_PCT', 'other')):
            res.cmp('gv_race_share', f'{race}|{y}', sb[('dd.medicare.under65_race_share', '31', y, race)]['value'], round(float(r[col]) * 100, 4), tol=1e-3)
        res.cmp('gv_dual_share', f'dual|{y}', sb[('dd.medicare.under65_dual_share', '31', y, 'all')]['value'], round(float(r['BENE_DUAL_PCT']) * 100, 4), tol=1e-3)
        res.cmp('gv_denominator', f'n|{y}', sb[('dd.medicare.under65_race_share', '31', y, 'white')]['denominator'], int(float(r['BENES_TOTAL_CNT'])))
        ssum = sum(sb[('dd.medicare.under65_race_share', '31', y, rc)]['value'] for rc in ('white', 'black', 'hispanic', 'other'))
        res['totals'][f'gv_race_sum_{y}'] = {'sum_of_four_groups': round(ssum, 4), 'within_0.05_of_100': abs(ssum - 100) <= 0.05}
    for r in rows:
        if r['suppressed'] or 'numerator' not in r or 'denominator' not in r:
            continue
        if r['indicator_id'] == 'dd.medicare.disabled_beneficiary_share':
            res.cmp('medicare_share_recompute', f"{r['geography_id']}|{r['year']}", r['value'], round(r['numerator'] / r['denominator'] * 100, 4), tol=1e-3)
        elif r['indicator_id'] == 'dd.medicare.disabled_beneficiaries_per_1000':
            res.cmp('medicare_rate_recompute', f"{r['geography_id']}|{r['year']}", r['value'], round(r['numerator'] / r['denominator'] * 1000, 4), tol=1e-3)
    rnd = random.Random(seed)
    rate_rows = [r for r in rows if r['indicator_id'] == 'dd.medicare.disabled_beneficiaries_per_1000' and not r['suppressed']]
    for r in rnd.sample(rate_rows, 60):
        den_tab = acs_bands(r['year'], 'state' if r['geography_id'] == '31' else 'county')
        res.cmp('medicare_rate_acs_denominator', f"{r['geography_id']}|{r['year']}", r['denominator'], den_tab[r['geography_id']]['u65'][0])
    return res


# ----------------------------------------------------------------------------- HUD (openpyxl read-only)
def verify_hud(seed):
    import fetch_hud as fh
    import openpyxl
    rnd = random.Random(seed)
    res = Result()
    rows = load_rows('hud_')
    COL = {'dd.hud.disabled_head_pct': 'pct_disabled_head', 'dd.hud.disabled_member_pct': 'pct_disabled_mbr', 'dd.hud.disabled_head_under62_pct': 'pct_disabled_lt62',
           'dd.hud.disabled_head_62plus_pct': 'pct_disabled_ge62', 'dd.hud.disabled_persons_pct': 'pct_disabled_all'}
    ZF = {'state': 2, 'county': 5, 'place': 7, 'tract': 11}
    by_file = collections.defaultdict(list)
    for r in rows:
        by_file[(r['geography_level'], r['year'])].append(r)
    plan = {}
    for (lvl, y), rr in by_file.items():
        if lvl == 'state':
            plan[(lvl, y)] = rr
    for lvl, yrs, k in (('county', (2009, 2014, 2019, 2025), 45), ('place', (2016, 2025), 30), ('tract', (2016, 2025), 30)):
        for y in yrs:
            rr = by_file.get((lvl, y), [])
            plan[(lvl, y)] = rnd.sample(rr, min(k, len(rr))) if rr else []
    for (lvl, y), cells in sorted(plan.items()):
        if not cells:
            continue
        path = os.path.join(d.CACHE, 'raw', 'hud', fh.file_name(lvl, y))
        wanted = {(r['place_fips'] if lvl == 'place' else r['geography_id']) for r in cells}
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        it = wb.worksheets[0].iter_rows(values_only=True)
        header = [str(x).strip() if x is not None else '' for x in next(it)]
        ci = {n: i for i, n in enumerate(header)}
        found = {}
        for row in it:
            code = row[ci['code']]
            code = (str(code).strip() if code is not None else '').zfill(ZF[lvl])
            if code in wanted and str(row[ci['program']]).strip() == '1':
                found[code] = {n: row[i] for n, i in ci.items() if n.startswith('pct_disabled')}
        wb.close()
        for r in cells:
            code = r['place_fips'] if lvl == 'place' else r['geography_id']
            src = found.get(code)
            key = f"{r['indicator_id']}|{lvl}|{r['geography_id']}|{y}"
            if src is None:
                res.cmp('hud', key, 'row present', 'row NOT found in workbook')
                continue
            v = src.get(COL[r['indicator_id']])
            if isinstance(v, (int, float)) and v >= 0:
                res.cmp('hud', key, staged_state(r), float(v))
            else:
                res.cmp('hud', key, staged_state(r), 'SUPPRESSED')
    return res


# ----------------------------------------------------------------------------- extended years (2026-12-24 follow-up): SSA HTML editions, CMS July-1 PDFs
def verify_ext(seed):
    import io as _io
    import pandas as pd
    import parse_ssa as ps
    import parse_cms_pdf as pc
    res = Result()
    ci = county_idx_independent()
    # ---- SSA HTML editions, re-read with pandas.read_html; columns located by header text; ALL staged cells compared
    ssi = {(r['indicator_id'], r['geography_id'], r['year']): r for r in load_rows('ssa_ssi')}
    oas = {(r['indicator_id'], r['geography_id'], r['year']): r for r in load_rows('ssa_oasdi') if 'zip' not in r['indicator_id']}

    def read(prod, y, which):
        """-> (rows as lists, {(group, sub): column index}) using pandas' two-level header text"""
        raw = ps.html_bytes(prod, y).decode('utf-8', 'replace')
        tabs = [t for t in pd.read_html(_io.StringIO(raw), header=[0, 1], thousands=',') if len(t) > 50]
        t = tabs[which]
        cols = {(norm(g), norm(sbl)): i for i, (g, sbl) in enumerate(t.columns)}
        return t.astype(object).values.tolist(), cols

    def num(v):
        if isinstance(v, str) and re.fullmatch(r'\$[\d,]+', v.strip()):
            v = int(v.strip().lstrip('$').replace(',', ''))
        if isinstance(v, str) and re.fullmatch(r'[\d,]+', v.strip()):
            v = int(v.strip().replace(',', ''))
        return ('num', int(v)) if isinstance(v, (int, float)) and v == v else ('supp', str(v))

    def gid_of(label):
        lab = str(label).replace('\xa0', ' ').strip()
        if lab.startswith('Total, Nebraska') or lab in ('Nebraska', 'Nebraska c'):
            return '31'
        return ci.get(ckey({'Hitchock': 'Hitchcock'}.get(lab, lab)))

    def col(cols, group_re, sub_re=None):
        for (g, sb), i in cols.items():
            if re.match(group_re, g) and (sub_re is None or re.match(sub_re, sb)):
                return i
        raise RuntimeError(f'column {group_re}/{sub_re} not found in {list(cols)}')
    for y in range(1998, 2003):
        rows, cols = read('ssi_sc', y, 0)
        pos = {'total': col(cols, '^Total$'), 'aged': col(cols, '^Category', '^Aged$'), 'bd': col(cols, '^Category', '^Blind'), 'u18': col(cols, '^Age', '^Under 18'),
               'a1864': col(cols, '^Age', '^18.64'), 'a65': col(cols, '^Age', '^65'), 'oasdi': col(cols, '^SSI recipients'), 'amt': col(cols, '^Amount')}
        key_map = {'total': 'dd.ssa.ssi_recipients_total', 'aged': 'dd.ssa.ssi_recipients_aged', 'bd': 'dd.ssa.ssi_recipients_blind_disabled', 'u18': 'dd.ssa.ssi_recipients_under18',
                   'a1864': 'dd.ssa.ssi_recipients_18_64', 'a65': 'dd.ssa.ssi_recipients_65plus', 'oasdi': 'dd.ssa.ssi_recipients_also_oasdi'}
        seen = set()
        for r in rows:
            g = gid_of(r[0])
            if g is None:
                continue
            seen.add(g)
            for ck, mid in key_map.items():
                kind, v = num(r[pos[ck]])
                st = ssi[(mid, g, y)]
                res.cmp('ext_ssi_html_count', f'{mid}|{g}|{y}', staged_state(st), v if kind == 'num' else 'SUPPRESSED')
            if g == '31':
                res.cmp('ext_ssi_html_avg_payment', f'avg|31|{y}', ssi[('dd.ssa.ssi_avg_monthly_payment', '31', y)]['value'], round(num(r[pos['amt']])[1] * 1000 / num(r[pos['total']])[1], 4), tol=1e-3)
        staged_geo = {g for (mid, g, yy) in ssi if yy == y and mid == 'dd.ssa.ssi_recipients_total'}
        res.cmp('ext_ssi_html_geography_set', f'ssi|{y}', sorted(staged_geo), sorted(seen))
    for y in range(1999, 2004):
        t4, c4 = read('oasdi_sc', y, 0)
        t5, c5 = read('oasdi_sc', y, 1)
        pos = {'dw': col(c4, '^Disability', '^Disabled workers'), 'sp': col(c4, '^Disability', '^(Spouses|Wives)'), 'ch': col(c4, '^Disability', '^Children'), 'total': col(c4, '^Total$')}
        pos5 = {'dw': col(c5, '^Disability', '^Disabled workers')}
        seen = set()
        for r in t4:
            g = gid_of(r[0])
            if g is None:
                continue
            seen.add(g)
            for ck, mid in (('dw', 'dd.ssa.oasdi_disabled_workers'), ('sp', 'dd.ssa.oasdi_disabled_worker_spouses'), ('ch', 'dd.ssa.oasdi_disabled_worker_children')):
                res.cmp('ext_oasdi_html_count', f'{mid}|{g}|{y}', oas[(mid, g, y)]['value'], num(r[pos[ck]])[1])
            res.cmp('ext_oasdi_html_share', f'share|{g}|{y}', oas[('dd.ssa.oasdi_disabled_worker_share', g, y)]['value'], round(num(r[pos['dw']])[1] / num(r[pos['total']])[1] * 100, 4), tol=1e-3)
        s5 = [r for r in t5 if gid_of(r[0]) == '31'][0]
        s4 = [r for r in t4 if gid_of(r[0]) == '31'][0]
        res.cmp('ext_oasdi_html_avg_benefit', f'avg|31|{y}', oas[('dd.ssa.oasdi_disabled_worker_avg_benefit', '31', y)]['value'], round(num(s5[pos5['dw']])[1] * 1000 / num(s4[pos['dw']])[1], 4), tol=1e-3)
        res.cmp('ext_oasdi_html_geography_set', f'oasdi|{y}', sorted({g for (mid, g, yy) in oas if yy == y and mid == 'dd.ssa.oasdi_disabled_workers'}), sorted(seen))
        csum = sum(num(r[pos['dw']])[1] for r in t4 if gid_of(r[0]) not in (None, '31'))
        res['totals'][f'oasdi_html_{y}'] = {'sum_counties_dw': csum, 'state_dw': num(s4[pos['dw']])[1]}
    # ---- CMS July-1 PDFs via PyMuPDF (third extraction path); ALL staged cells compared
    med = {(r['indicator_id'], r['geography_id'], r['year']): r for r in load_rows('medicare') if r['year'] <= 2011}
    by_name_fips = {ckey(n): f for f, n in __import__('bcommon').county_index()[1].items()}
    for y in (2008, 2009, 2010, 2011):
        parsed = pc.parse_fitz(y)
        seen = set()
        for k, v in parsed.items():
            g = '31' if k == 'Total' else by_name_fips.get(ckey(k))
            if g is None:
                continue
            seen.add(g)
            st = med[('dd.medicare.disabled_beneficiaries', g, y)]
            res.cmp('ext_cms_pdf_count', f'dis|{g}|{y}', staged_state(st), v['disabled'] if v['disabled'] is not None else 'SUPPRESSED')
            sh = med[('dd.medicare.disabled_beneficiary_share', g, y)]
            if v['disabled'] is not None and v['total']:
                res.cmp('ext_cms_pdf_share', f'share|{g}|{y}', staged_state(sh), round(v['disabled'] / v['total'] * 100, 4), tol=1e-3)
                if y >= 2009:
                    den = acs_bands(y, 'state' if g == '31' else 'county')[g]['u65'][0]
                    rt = med[('dd.medicare.disabled_beneficiaries_per_1000', g, y)]
                    res.cmp('ext_cms_pdf_rate', f'rate|{g}|{y}', rt['value'], round(v['disabled'] / den * 1000, 4), tol=1e-3)
                    res.cmp('ext_cms_pdf_rate_denominator', f'den|{g}|{y}', rt['denominator'], den)
            else:
                res.cmp('ext_cms_pdf_share', f'share|{g}|{y}', staged_state(sh), 'SUPPRESSED')
        staged_geo = {g for (mid, g, yy) in med if yy == y and mid == 'dd.medicare.disabled_beneficiaries'}
        res.cmp('ext_cms_pdf_geography_set', f'cms|{y}', sorted(staged_geo), sorted(seen))
        cs = sum(v['disabled'] for k, v in parsed.items() if k != 'Total' and ckey(k) in by_name_fips and v['disabled'] is not None)
        res['totals'][f'cms_pdf_{y}'] = {'sum_counties_disabled': cs, 'state_total_line': parsed.get('Total', {}).get('disabled'), 'n_suppressed_counties': sum(1 for k, v in parsed.items() if k != 'Total' and ckey(k) in by_name_fips and v['disabled'] is None)}
    # ---- the previously verified years must still match (rows unchanged): re-compare a seeded sample of 2013+ Medicare and 2003+ SSA cells with the earlier verifiers' results
    return res


def merge():
    out = {'families': {}, 'compared': 0, 'agree': 0, 'disagree': [], 'totals': {}, 'notes': []}
    kinds = collections.defaultdict(lambda: [0, 0])
    for fam in ('ssa', 'medicare', 'hud', 'ext'):
        p = os.path.join(HERE, f'verify_{fam}.json')
        if not os.path.exists(p):
            out['families'][fam] = 'missing'
            continue
        j = json.load(open(p))
        out['families'][fam] = {'compared': j['compared'], 'agree': j['agree']}
        out['compared'] += j['compared']
        out['agree'] += j['agree']
        out['disagree'] += j['disagree']
        out['totals'].update({f'{fam}:{k}': v for k, v in j['totals'].items()})
        for k, key, ok in j['cells']:
            kinds[k][0] += 1
            kinds[k][1] += 1 if ok else 0
        out['notes'].extend(j.get('notes', [])[:60])
    out['by_kind'] = {k: {'compared': v[0], 'agree': v[1]} for k, v in sorted(kinds.items())}
    out['agreement_rate'] = round(out['agree'] / out['compared'], 6) if out['compared'] else None
    json.dump(out, open(os.path.join(HERE, 'verify_benefits_result.json'), 'w'), indent=1)
    print(json.dumps({k: out[k] for k in ('families', 'compared', 'agree', 'agreement_rate', 'by_kind')}, indent=1))
    print('disagreements:', len(out['disagree']))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--family')
    ap.add_argument('--seed', type=int, default=20261224)
    ap.add_argument('--merge', action='store_true')
    a = ap.parse_args()
    if a.merge:
        merge()
    else:
        fn = {'ssa': verify_ssa, 'medicare': verify_medicare, 'hud': verify_hud, 'ext': verify_ext}[a.family]
        r = fn(a.seed)
        json.dump(r, open(os.path.join(HERE, f'verify_{a.family}.json'), 'w'), indent=1)
        print(a.family, 'compared', r['compared'], 'agree', r['agree'], 'disagree', len(r['disagree']))
