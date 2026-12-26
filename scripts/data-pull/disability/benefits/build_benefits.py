"""Build the staged disability-benefit files from the cached sources (run fetch_cms.py and fetch_hud.py first; SSA files are
downloaded on demand by parse_ssa.fetch_all()).

Outputs (public/data/, own files only):
  geo_indicators_disability_benefits_ssa_ssi.json            SSA SSI recipients, state + county, 2003-2025 (+ rates per 1,000, ACS denominators)
  geo_indicators_disability_benefits_ssa_oasdi.json          SSA OASDI disabled-worker beneficiaries, state + county, 2004-2025
  geo_indicators_disability_benefits_ssa_oasdi_zcta.json     SSA OASDI by ZIP Code (placed on the ZCTA with the same number), 2003-2024
  geo_indicators_disability_benefits_medicare.json           CMS Medicare disabled beneficiaries, state + county, + under-65 race shares (state)
  geo_indicators_disability_benefits_hud_state_county_place.json / _hud_tract.json   HUD assisted households with a disability
Also writes scripts/data-pull/manifests/disability_benefits*.json, the partial coverage ledger, the jest fixture and build_stats.json.
Never prints or writes a key (the Census key is read in-process by dd_common/_common only).
"""
import collections, datetime, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bcommon as b  # noqa: E402
import measures as M  # noqa: E402
import parse_ssa as ps  # noqa: E402
d = b.d
MEAS = M.MEASURES
RACE = d.RACE_LABEL
MAX_MB = 20

STATS = collections.defaultdict(lambda: {'years': set(), 'n': 0, 'supp': 0, 'reasons': collections.Counter()})
LEDGER_EXTRA = []        # not-published / restricted evidence rows
SKIPPED = collections.defaultdict(list)   # reason -> examples (ledgered)


def mk(mid, level, gid, gname, year, value, *, race='all', num=None, den=None, moe=None, supp=False, reason=None, source, period, **extra):
    meta = MEAS[mid]
    r = {'indicator_id': mid, 'indicator': meta['label'], 'domain': b.DOMAIN}
    r['geography_id'] = gid
    if 'place_fips' in extra:
        r['place_fips'] = extra.pop('place_fips')
    r.update({'geography_level': level, 'geography_name': gname, 'race_group': race, 'raceth_label': RACE[race],
              'value': None if supp else value, 'unit': meta['unit'], 'year': year})
    if not supp:
        if moe is not None:
            r['moe'] = round(moe, 3)
        if num is not None:
            r['numerator'] = num
        if den is not None:
            r['denominator'] = den
    r['suppressed'] = bool(supp)
    if supp:
        r['suppression_reason'] = reason
    r['source'] = source
    r['period'] = period
    r.update({k: v for k, v in extra.items() if v is not None})
    st = STATS[(mid, level, race)]
    st['years'].add(year); st['n'] += 1
    if supp:
        st['supp'] += 1; st['reasons'][reason] += 1
    return r


# --------------------------------------------------------------------------------------------- SSA
SSA_SUPP = 'SSA marks this cell (X): withheld to avoid disclosing information about particular individuals'


def supp_reason(tok):
    if tok in ('(X)', 'a'):   # '(X)' in the workbooks; footnote 'a' ("Data not shown to avoid disclosure of information for particular individuals") in the 1999-2002 HTML editions
        return SSA_SUPP
    return f'SSA table symbol "{tok}": value not published'


def note_absent(prod, y, t, by_fips):
    for f in by_fips:
        if f not in t['counties']:
            SKIPPED['SSA county row absent from the source table (not zero)'].append((prod, y, by_fips[f]))


def build_ssa(res, by_name, by_fips):
    ssi_rows, oasdi_rows, zip_rows = [], [], []
    pops = {}

    def pop(y, geo):
        if (y, geo) not in pops:
            pops[(y, geo)] = b.acs_pop(y, geo)
        return pops[(y, geo)]

    SSI_COUNT = {'total': 'dd.ssa.ssi_recipients_total', 'blind_disabled': 'dd.ssa.ssi_recipients_blind_disabled', 'aged': 'dd.ssa.ssi_recipients_aged',
                 'under18': 'dd.ssa.ssi_recipients_under18', 'age18_64': 'dd.ssa.ssi_recipients_18_64', 'age65plus': 'dd.ssa.ssi_recipients_65plus',
                 'also_oasdi': 'dd.ssa.ssi_recipients_also_oasdi'}
    SSI_RATE = [('dd.ssa.ssi_recipients_per_1000', 'total', 'total'), ('dd.ssa.ssi_blind_disabled_per_1000', 'blind_disabled', 'total'),
                ('dd.ssa.ssi_children_per_1000_children', 'under18', 'u18'), ('dd.ssa.ssi_adults_18_64_per_1000', 'age18_64', 'a18_64'),
                ('dd.ssa.ssi_65plus_per_1000', 'age65plus', 'a65')]
    for y in range(1998, 2026):
        path = res.get(('ssi_sc', y))
        html_ed = y < 2003
        if html_ed:
            t = ps.ssi_county_html(y, by_name)
        elif not path or not os.path.exists(str(path)):
            continue
        else:
            t = ps.ssi_county(path, by_name)
        note_absent('ssi_sc', y, t, by_fips)
        for u in t['unmatched']:
            SKIPPED['SSA county row not an atlas county (e.g. Unknown)'].append(('ssi_sc', y, u))
        src = f'SSA SSI Recipients by State and County, {y}' + (' (HTML edition)' if html_ed else '')
        per = f'December {y}'
        geos = [('state', '31', 'Nebraska', t['state'], '31', 'state')] + [('county', f, by_fips[f], v, f, 'county') for f, v in sorted(t['counties'].items())]
        for level, gid, gname, vals, popid, geo in geos:
            for col, mid in SSI_COUNT.items():
                kind, v = vals[col]
                if kind == 'num':
                    ssi_rows.append(mk(mid, level, gid, gname, y, int(v), source=src, period=per))
                else:
                    ssi_rows.append(mk(mid, level, gid, gname, y, None, supp=True, reason=supp_reason(v) if kind == 'supp' else 'not in source table', source=src, period=per))
            if 2009 <= y <= 2024:
                pp = pop(y, geo).get(popid)
                for mid, ncol, band in SSI_RATE:
                    kind, v = vals[ncol]
                    dn = pp[band] if pp else None
                    if dn is None:
                        SKIPPED['ACS denominator missing'].append((mid, gid, y)); continue
                    if kind != 'num':
                        ssi_rows.append(mk(mid, level, gid, gname, y, None, supp=True, reason=supp_reason(v) if kind == 'supp' else 'not in source table', source=src + ' and ACS 5-year B01001', period=per))
                        continue
                    val, moe = b.rate_row_fields(v, dn['est'], dn['moe'], 1000)
                    if val is None:
                        SKIPPED['zero ACS denominator'].append((mid, gid, y)); continue
                    ssi_rows.append(mk(mid, level, gid, gname, y, b.r4(val), num=int(v), den=dn['est'], moe=moe, source=src + f' and ACS 5-year {y} B01001', period=per))
        # state average payment (amount published in thousands of dollars)
        sv = t['state']
        if sv['total'][0] == 'num' and sv['amount_k'][0] == 'num':
            ssi_rows.append(mk('dd.ssa.ssi_avg_monthly_payment', 'state', '31', 'Nebraska', y, b.r4(sv['amount_k'][1] * 1000 / sv['total'][1]),
                               num=int(sv['amount_k'][1] * 1000), den=int(sv['total'][1]), source=src, period=per, quality_flag='amount_published_in_thousands_of_dollars'))

    for y in range(1999, 2026):
        p4 = p5 = res.get(('oasdi_sc', y))
        html_ed = y < 2004 and not (p4 and os.path.exists(str(p4)))
        if html_ed:
            t4, t5 = ps.oasdi_county_html(y, 4, by_name), ps.oasdi_county_html(y, 5, by_name)
        elif not p4 or not os.path.exists(str(p4)):
            continue
        else:
            t4 = ps.oasdi_county(p4, 4, by_name)
            t5 = ps.oasdi_county(p5, 5, by_name)
        note_absent('oasdi_sc', y, t4, by_fips)
        for u in t4['unmatched']:
            SKIPPED['SSA county row not an atlas county (e.g. Unknown)'].append(('oasdi_sc', y, u))
        src = f'SSA OASDI Beneficiaries by State and County, {y}' + (' (HTML edition)' if html_ed else '')
        per = f'December {y}'
        geos = [('state', '31', 'Nebraska', t4['state'], '31', 'state', 'true_state_total')] + [('county', f, by_fips[f], v, f, 'county', 'controlled_rounding_to_5') for f, v in sorted(t4['counties'].items())]
        for level, gid, gname, vals, popid, geo, qf in geos:
            for col, mid in (('dis_workers', 'dd.ssa.oasdi_disabled_workers'), ('dis_spouses', 'dd.ssa.oasdi_disabled_worker_spouses'), ('dis_children', 'dd.ssa.oasdi_disabled_worker_children')):
                kind, v = vals[col]
                if kind == 'num':
                    oasdi_rows.append(mk(mid, level, gid, gname, y, int(v), source=src, period=per, quality_flag=qf))
                else:
                    oasdi_rows.append(mk(mid, level, gid, gname, y, None, supp=True, reason=supp_reason(v), source=src, period=per))
            dw, tot = vals['dis_workers'], vals['total']
            if dw[0] == 'num' and tot[0] == 'num' and tot[1] > 0:
                oasdi_rows.append(mk('dd.ssa.oasdi_disabled_worker_share', level, gid, gname, y, b.r4(dw[1] / tot[1] * 100), num=int(dw[1]), den=int(tot[1]), source=src, period=per, quality_flag=qf))
            else:
                oasdi_rows.append(mk('dd.ssa.oasdi_disabled_worker_share', level, gid, gname, y, None, supp=True, reason=SSA_SUPP if 'supp' in (dw[0], tot[0]) else 'total beneficiaries is zero or missing', source=src, period=per))
            if 2009 <= y <= 2024 and dw[0] == 'num':
                pp = pop(y, geo).get(popid)
                dn = pp['a18_64'] if pp else None
                if dn:
                    val, moe = b.rate_row_fields(dw[1], dn['est'], dn['moe'], 1000)
                    oasdi_rows.append(mk('dd.ssa.oasdi_disabled_workers_per_1000', level, gid, gname, y, b.r4(val), num=int(dw[1]), den=dn['est'], moe=moe, source=src + f' and ACS 5-year {y} B01001', period=per, quality_flag=qf))
        dw4, dw5 = t4['state']['dis_workers'], t5['state']['dis_workers']
        if dw4[0] == 'num' and dw5[0] == 'num' and dw4[1] > 0:
            oasdi_rows.append(mk('dd.ssa.oasdi_disabled_worker_avg_benefit', 'state', '31', 'Nebraska', y, b.r4(dw5[1] * 1000 / dw4[1]), num=int(dw5[1] * 1000), den=int(dw4[1]), source=src, period=per, quality_flag='amount_published_in_thousands_of_dollars'))

    zset, _ = b.zcta_set()
    cw_zname = {x['geography_id']: x['name'] for x in json.load(open(os.path.join(b.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'zcta'}
    zip_no_zcta = collections.defaultdict(list)
    for y in range(2003, 2025):
        path = res.get(('oasdi_zip', y))
        if not path or not os.path.exists(str(path)):
            continue
        t = ps.oasdi_zip(path)
        src = f'SSA OASDI Beneficiaries by State and ZIP Code, {y}'
        per = f'December {y}'
        for z, vals in sorted(t['zips'].items()):
            if z not in zset:
                zip_no_zcta[y].append(z); continue
            nm = cw_zname[z]
            dw, tot = vals['dis_workers'], vals['total']
            if dw[0] == 'num':
                zip_rows.append(mk('dd.ssa.oasdi_zip_disabled_workers', 'zcta', z, nm, y, int(dw[1]), source=src, period=per, quality_flag='controlled_rounding_to_5; ZIP_not_ZCTA'))
            else:
                zip_rows.append(mk('dd.ssa.oasdi_zip_disabled_workers', 'zcta', z, nm, y, None, supp=True, reason=supp_reason(dw[1]), source=src, period=per))
            if dw[0] == 'num' and tot[0] == 'num' and tot[1] > 0:
                zip_rows.append(mk('dd.ssa.oasdi_zip_disabled_worker_share', 'zcta', z, nm, y, b.r4(dw[1] / tot[1] * 100), num=int(dw[1]), den=int(tot[1]), source=src, period=per, quality_flag='controlled_rounding_to_5; ZIP_not_ZCTA'))
            else:
                zip_rows.append(mk('dd.ssa.oasdi_zip_disabled_worker_share', 'zcta', z, nm, y, None, supp=True, reason='total beneficiaries is zero or a cell is not published', source=src, period=per))
        if t['duplicates']:
            SKIPPED['SSA ZIP listed twice in one year'].append((y, t['duplicates']))
    for y, zs in zip_no_zcta.items():
        SKIPPED['SSA ZIP without a ZCTA in the atlas crosswalk'].append((y, len(zs), zs[:8]))
    return ssi_rows, oasdi_rows, zip_rows, dict(zip_no_zcta)


# --------------------------------------------------------------------------------------------- CMS
def cms_num(v):
    s = str(v).replace(',', '').strip()
    return int(float(s)) if s.replace('.', '', 1).isdigit() else None


def build_medicare(by_fips):
    C = os.path.join(d.CACHE, 'raw', 'cms')
    monthly = json.load(open(os.path.join(C, 'monthly_ne_year.o0.json'), encoding='utf-8'))
    gvs = json.load(open(os.path.join(C, 'gv_ne_state.o0.json'), encoding='utf-8'))
    rows = []
    pops = {}
    CMS_SUPP = 'CMS suppresses beneficiary counts of 1 to 10 (shown as *) to protect privacy'
    for r in monthly:
        y = int(r['YEAR'])
        lvl = {'State': 'state', 'County': 'county'}.get(r['BENE_GEO_LVL'])
        gid = r['BENE_FIPS_CD'].strip()
        if lvl == 'state' and gid == '31':
            gname = 'Nebraska'
        elif lvl == 'county' and gid in by_fips:
            gname = by_fips[gid]
        else:
            SKIPPED['CMS monthly row not matching an atlas geography'].append((r['YEAR'], r['BENE_GEO_LVL'], r['BENE_COUNTY_DESC'], gid)); continue
        src = 'CMS Medicare Monthly Enrollment (data.cms.gov)'
        per = f'{y} annual average of monthly enrollment'
        dis, tot = cms_num(r['DSBLD_TOT_BENES']), cms_num(r['TOT_BENES'])
        if dis is not None:
            rows.append(mk('dd.medicare.disabled_beneficiaries', lvl, gid, gname, y, dis, source=src, period=per))
        else:
            rows.append(mk('dd.medicare.disabled_beneficiaries', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src, period=per))
        if dis is not None and tot:
            rows.append(mk('dd.medicare.disabled_beneficiary_share', lvl, gid, gname, y, b.r4(dis / tot * 100), num=dis, den=tot, source=src, period=per))
        else:
            rows.append(mk('dd.medicare.disabled_beneficiary_share', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src, period=per))
        if 2013 <= y <= 2024:
            key = (y, 'state' if lvl == 'state' else 'county')
            if key not in pops:
                pops[key] = b.acs_pop(y, key[1])
            pp = pops[key].get(gid)
            dn = pp['u65'] if pp else None
            if dis is not None and dn:
                val, moe = b.rate_row_fields(dis, dn['est'], dn['moe'], 1000)
                rows.append(mk('dd.medicare.disabled_beneficiaries_per_1000', lvl, gid, gname, y, b.r4(val), num=dis, den=dn['est'], moe=moe, source=src + f' and ACS 5-year {y} B01001', period=per))
            elif dis is None:
                rows.append(mk('dd.medicare.disabled_beneficiaries_per_1000', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src + f' and ACS 5-year {y} B01001', period=per))
    rows += build_medicare_pdf(by_fips, pops)
    RACEMAP = {'BENE_RACE_WHT_PCT': 'white', 'BENE_RACE_BLACK_PCT': 'black', 'BENE_RACE_HSPNC_PCT': 'hispanic', 'BENE_RACE_OTHR_PCT': 'other'}
    for r in gvs:
        if r['BENE_AGE_LVL'] != '<65' or r['BENE_GEO_DESC'] != 'NE':
            continue
        y = int(r['YEAR'])
        src = 'CMS Medicare Geographic Variation by National, State and County (data.cms.gov)'
        per = f'Calendar year {y}'
        n = cms_num(r['BENES_TOTAL_CNT'])
        for col, race in RACEMAP.items():
            v = float(r[col])
            rows.append(mk('dd.medicare.under65_race_share', 'state', '31', 'Nebraska', y, b.r4(v * 100), race=race, den=n, source=src, period=per, quality_flag='share_published_to_4_decimals'))
        rows.append(mk('dd.medicare.under65_dual_share', 'state', '31', 'Nebraska', y, b.r4(float(r['BENE_DUAL_PCT']) * 100), den=n, source=src, period=per, quality_flag='share_published_to_4_decimals'))
    return rows


def build_medicare_pdf(by_fips, pops):
    """2008-2011: CMS 'Medicare Aged and Disabled by State and County' PDFs, as of July 1 (block 1 = hospital and/or supplemental medical insurance)."""
    import parse_cms_pdf as pc
    rows = []
    CMS_SUPP = 'CMS shows cells of 10 or less as * to meet privacy guidelines'
    name_to_fips = {b.norm_county(n): f for f, n in by_fips.items()}
    # 2012 is NOT staged: its PDF (source 'CMS Denominator File') totals 54.76M nationally and 316,221 (Nebraska county sum), above the 2013 Monthly Enrollment annual averages (52.43M; 298,456 state) and off the 2008-2011 trend: a different universe, not comparable
    for y in (2008, 2009, 2010, 2011):
        parsed = pc.parse_main(y)
        src = f'CMS Medicare Aged and Disabled by State and County, {y} (cms.gov PDF)'
        per = f'As of July 1, {y}'
        items = []
        for k, v in parsed.items():
            if k == 'Total':
                items.append(('state', '31', 'Nebraska', v))
            elif b.norm_county(k) in name_to_fips:
                f = name_to_fips[b.norm_county(k)]
                items.append(('county', f, by_fips[f], v))
            else:
                SKIPPED['CMS PDF row not matching an atlas geography (Unknown county)'].append((y, k))
        if not any(i[0] == 'state' for i in items):
            SKIPPED['CMS PDF has no Nebraska state total line (state row not staged)'].append((y,))
        for lvl, gid, gname, v in items:
            dis, tot = v['disabled'], v['total']
            fl = 'july_1_snapshot_not_annual_average'
            if dis is not None:
                rows.append(mk('dd.medicare.disabled_beneficiaries', lvl, gid, gname, y, dis, source=src, period=per, quality_flag=fl))
            else:
                rows.append(mk('dd.medicare.disabled_beneficiaries', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src, period=per))
            if dis is not None and tot:
                rows.append(mk('dd.medicare.disabled_beneficiary_share', lvl, gid, gname, y, b.r4(dis / tot * 100), num=dis, den=tot, source=src, period=per, quality_flag=fl))
            else:
                rows.append(mk('dd.medicare.disabled_beneficiary_share', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src, period=per))
            if y < 2009:
                continue    # no ACS 5-year before 2009: counts and shares only
            key = (y, lvl)
            if key not in pops:
                pops[key] = b.acs_pop(y, lvl)
            pp = pops[key].get(gid)
            dn = pp['u65'] if pp else None
            if dis is not None and dn:
                val, moe = b.rate_row_fields(dis, dn['est'], dn['moe'], 1000)
                rows.append(mk('dd.medicare.disabled_beneficiaries_per_1000', lvl, gid, gname, y, b.r4(val), num=dis, den=dn['est'], moe=moe, source=src + f' and ACS 5-year {y} B01001', period=per, quality_flag=fl))
            elif dis is None:
                rows.append(mk('dd.medicare.disabled_beneficiaries_per_1000', lvl, gid, gname, y, None, supp=True, reason=CMS_SUPP, source=src + f' and ACS 5-year {y} B01001', period=per))
    return rows


# --------------------------------------------------------------------------------------------- HUD
TRACT_NAMES = {x['geography_id']: x['name'] for x in json.load(open(os.path.join(b.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'tract'}
HUD_MEAS = [('pct_disabled_head', 'dd.hud.disabled_head_pct', 'number_reported'), ('pct_disabled_mbr', 'dd.hud.disabled_member_pct', 'number_reported'),
            ('pct_disabled_lt62', 'dd.hud.disabled_head_under62_pct', None), ('pct_disabled_ge62', 'dd.hud.disabled_head_62plus_pct', None),
            ('pct_disabled_all', 'dd.hud.disabled_persons_pct', 'people_total')]
HUD_CODES = {-1: 'HUD code -1: value missing in the source file', -4: 'HUD code -4: suppressed (fewer than 11 reported households)',
             -5: 'HUD code -5: non-reporting (fewer than 50 percent of households reported)'}


def hud_period(r, y):
    q = r.get('Quarter')
    try:
        if isinstance(q, (int, float)):
            return f'HUD extract as of {b.excel_date(q)}'
        if isinstance(q, str) and len(q) == 9:
            return 'HUD extract as of ' + datetime.datetime.strptime(q, '%d%b%Y').date().isoformat()
    except Exception:
        pass
    return f'HUD annual extract {y}'


def build_hud(by_fips):
    import fetch_hud as fh
    bridge = d.place_bridge()
    zset, tset = b.zcta_set()
    out_scp, out_tract = [], []
    for level in ('state', 'county', 'place', 'tract'):
        for y in range(2009, 2026):
            if level == 'tract' and y < 2009:
                continue
            fn = fh.file_name(level, y).replace('.xlsx', '.json')
            path = os.path.join(fh.NE_DIR, fn)
            if not os.path.exists(path):
                SKIPPED[f'HUD file not fetched {level} {y}'].append(fn); continue
            j = json.load(open(path, encoding='utf-8'))
            src = f'HUD Picture of Subsidized Households, {y}'
            for r in j['rows']:
                if int(r['program']) != 1:
                    continue
                code = str(r['code']).strip()
                extra = {}
                if level == 'state':
                    gid, gname = '31', 'Nebraska'
                    if code.zfill(2) != '31':
                        continue
                elif level == 'county':
                    gid = code.zfill(5)
                    if gid not in by_fips:
                        SKIPPED['HUD county id not an atlas county'].append((y, code)); continue
                    gname = by_fips[gid]
                elif level == 'place':
                    pf = code.zfill(7)
                    bb = bridge.get(pf)
                    if not bb:
                        SKIPPED['HUD place not in the City:<Name> bridge'].append((y, pf, r.get('name'))); continue
                    gid, gname, extra = bb['city_id'], bb['name'], {'place_fips': pf}
                else:
                    gid = code.zfill(11)
                    if gid not in tset:
                        SKIPPED[f'HUD tract id not in the atlas tract crosswalk ({"2010" if y < 2022 else "2020"} boundaries)'].append((y, gid)); continue
                    gname = TRACT_NAMES.get(gid)
                    extra = {'tract_boundaries': '2010' if y <= 2021 else '2020'}
                per = hud_period(r, y)
                for col, mid, dencol in HUD_MEAS:
                    if col not in r or r[col] is None and y < 2025 and col in ('pct_disabled_head', 'pct_disabled_mbr'):
                        continue   # variable not published in this year's file
                    v = r.get(col)
                    den = r.get(dencol) if dencol else None
                    den = int(den) if isinstance(den, (int, float)) and den > 0 else None
                    xtra = dict(extra)
                    if isinstance(r.get('number_reported'), (int, float)) and r['number_reported'] > 0:
                        xtra['households_reported'] = int(r['number_reported'])
                    if isinstance(r.get('pct_reported'), (int, float)) and r['pct_reported'] >= 0:
                        xtra['pct_households_reported'] = r['pct_reported']
                    xtra['quality_flag'] = 'whole_percent_as_published'
                    if isinstance(v, (int, float)) and v >= 0:
                        row = mk(mid, level, gid, gname, y, float(v), den=den, source=src, period=per, **xtra)
                    else:
                        reason = HUD_CODES.get(int(v)) if isinstance(v, (int, float)) else 'HUD value not applicable (NA) for this geography and program'
                        row = mk(mid, level, gid, gname, y, None, supp=True, reason=reason, source=src, period=per, **extra)
                    (out_tract if level == 'tract' else out_scp).append(row)
    return out_scp, out_tract


# --------------------------------------------------------------------------------------------- assemble
def year_range(ys):
    ys = sorted(ys)
    return f'{ys[0]}-{ys[-1]}' if len(ys) > 1 else str(ys[0])


def write_split(base, rows, written):
    """Write rows to public/data/<base>.json (split into _p1/_p2... when larger than MAX_MB)."""
    text_len = len(json.dumps(rows, separators=(',', ':'), ensure_ascii=False).encode('utf-8'))
    parts = max(1, -(-text_len // (MAX_MB * 1024 * 1024)))
    if parts == 1:
        chunks = [(base + '.json', rows)]
    else:
        ys = sorted({r['year'] for r in rows})
        per = -(-len(ys) // parts)
        chunks = []
        for i in range(parts):
            yy = set(ys[i * per:(i + 1) * per])
            chunks.append((f'{base}_p{i + 1}.json', [r for r in rows if r['year'] in yy]))
    for name, rr in chunks:
        for attempt in range(8):      # Windows: a scanner/another reader can briefly lock the target file
            try:
                path, nbytes = d.write_staged(name, rr)
                break
            except PermissionError:
                import time; time.sleep(3 * (attempt + 1))
        else:
            raise
        written[name] = {'rows': len(rr), 'bytes': nbytes, 'rows_data': rr}
    return [n for n, _ in chunks]


def main():
    by_name, by_fips = b.county_index()
    res = ps.fetch_all()
    missing = {f'{k[0]} {k[1]}': v for k, v in res.items() if not os.path.exists(str(v))}
    ssi, oasdi, zrows, zip_no_zcta = build_ssa(res, by_name, by_fips)
    med = build_medicare(by_fips)
    hud_scp, hud_tract = build_hud(by_fips)
    written = {}
    files = {}
    files['ssa_ssi'] = write_split('geo_indicators_disability_benefits_ssa_ssi', ssi, written)
    files['ssa_oasdi'] = write_split('geo_indicators_disability_benefits_ssa_oasdi', oasdi, written)
    files['ssa_oasdi_zcta'] = write_split('geo_indicators_disability_benefits_ssa_oasdi_zcta', zrows, written)
    files['medicare'] = write_split('geo_indicators_disability_benefits_medicare', med, written)
    files['hud_scp'] = write_split('geo_indicators_disability_benefits_hud_state_county_place', hud_scp, written)
    files['hud_tract'] = write_split('geo_indicators_disability_benefits_hud_tract', hud_tract, written)
    all_rows = [r for w in written.values() for r in w['rows_data']]

    # registry uniqueness of ids and labels
    reg_labels, reg_ids = b.registry_labels()
    used = {r['indicator_id'] for r in all_rows}
    # a label may already be in the registry only under THIS topic's own id (the files may have been integrated by stat-datawriter since the first build)
    clash_l = [MEAS[i]['label'] for i in used if (reg_labels.get(MEAS[i]['label'].strip().lower(), set()) - {i})]
    clash_i = [i for i in used if i in reg_ids and not i.startswith(('dd.ssa.', 'dd.medicare.', 'dd.hud.'))]
    labs = [MEAS[i]['label'].lower() for i in used]
    assert not clash_l and not clash_i and len(set(labs)) == len(labs), (clash_l, clash_i)

    # metadata (only ids that have rows)
    meta = {i: MEAS[i] for i in sorted(used)}
    json.dump(meta, open(os.path.join(d.MANIFEST_DIR, 'disability_benefits_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)

    # per-file facts
    now = d.pulled_at()
    tables = {'ssa_ssi': 'SSI Recipients by State and County, Table 3 (1998-2025; 1998-2002 from the HTML editions)', 'ssa_oasdi': 'OASDI Beneficiaries by State and County, Tables 4 and 5 (1999-2025; 1999-2003 from the HTML editions)',
              'ssa_oasdi_zcta': 'OASDI Beneficiaries by State and ZIP Code (2003-2024)', 'medicare': 'CMS Medicare Aged and Disabled by State and County PDFs (as of July 1, 2008-2011); Medicare Monthly Enrollment (Year rows, 2013-2025); Medicare Geographic Variation by National, State and County (state, age <65, 2014-2024); ACS 5-year B01001 for denominators',
              'hud_scp': 'Picture of Subsidized Households STATE / COUNTY / PLACE extracts 2009-2025, program 1 (all HUD programs)', 'hud_tract': 'Picture of Subsidized Households TRACT_MO_WY extracts 2012-2025, program 1 (all HUD programs)'}
    srcs = {'ssa_ssi': 'U.S. Social Security Administration, SSI Recipients by State and County (https://www.ssa.gov/policy/docs/statcomps/ssi_sc/)',
            'ssa_oasdi': 'U.S. Social Security Administration, OASDI Beneficiaries by State and County (https://www.ssa.gov/policy/docs/statcomps/oasdi_sc/)',
            'ssa_oasdi_zcta': 'U.S. Social Security Administration, OASDI Beneficiaries by State and ZIP Code (https://www.ssa.gov/policy/docs/statcomps/oasdi_zip/)',
            'medicare': 'CMS data.cms.gov: Medicare Monthly Enrollment; Medicare Geographic Variation - by National, State and County',
            'hud_scp': 'HUD User, Picture of Subsidized Households (https://www.huduser.gov/portal/datasets/assthsg.html)', 'hud_tract': 'HUD User, Picture of Subsidized Households (https://www.huduser.gov/portal/datasets/assthsg.html)'}
    notes = {'ssa_ssi': 'SSA suppresses small cells as (X): staged as suppressed rows with a reason, never 0. Rates use ACS 5-year population of the same year (2009-2024); December 2025 has no matching ACS 5-year yet and 1998-2008 predate ACS 5-year county estimates.',
             'ssa_oasdi': 'County counts are controlled-rounded to multiples of 5 by SSA; state totals are true totals. Disabled adult children are not published separately.',
             'ssa_oasdi_zcta': 'SSA ZIP Code is NOT a ZCTA: values are placed on the ZCTA with the same 5-digit number via public/data/geo_crosswalk.json; ZIPs without a ZCTA are ledgered, not staged. ZIPs below SSA threshold are not published.',
             'medicare': '2008-2011 are July-1 counts from the older CMS PDFs (2012 PDF not used: different universe; no state total line except 2010); 2013-2025 are annual averages. Counts of 1-10 are suppressed by CMS. State race shares for beneficiaries under 65 come from Geographic Variation (no county race breakdown for the disabled exists). 2025 has no matching ACS 5-year for the per-1,000 rate.',
             'hud_scp': 'HUD publishes whole percents; codes -1/-4/-5 become suppressed rows. Only places/counties with assisted housing appear in the source.',
             'hud_tract': 'Tract ids kept only when present in the atlas tract crosswalk (2012-2021 files use 2010 tract boundaries, 2022+ 2020 boundaries; tract_boundaries field says which).'}
    man = {'domain': 'health', 'subTopic': 'disability_benefits', 'pulled_at': now, 'script': 'scripts/data-pull/disability/benefits/build_benefits.py', 'files': {}}
    for key, names in files.items():
        for nm in names:
            rr = written[nm]['rows_data']
            man['files'][nm] = {'output_file': nm, 'source': srcs[key], 'tables': tables[key], 'vintages': year_range({r['year'] for r in rr}) if rr else '',
                                'geo_levels': sorted({r['geography_level'] for r in rr}), 'indicators': sorted({r['indicator_id'] for r in rr}), 'script': man['script'],
                                'pulled_at': now, 'note': notes[key], 'rows': written[nm]['rows'], 'bytes': written[nm]['bytes'],
                                'suppressed_rows': sum(1 for r in rr if r['suppressed']), 'races': sorted({r['race_group'] for r in rr}), 'years': sorted({r['year'] for r in rr})}
    man['skipped'] = {k: {'n': len(v), 'examples': [list(map(str, x)) if isinstance(x, (list, tuple)) else str(x) for x in v[:6]]} for k, v in SKIPPED.items()}
    man['missing_source_files'] = missing
    json.dump(man, open(os.path.join(d.MANIFEST_DIR, 'disability_benefits.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)

    # ledger
    import series_coverage as scv
    cov = scv.build(STATS, HERE)
    led = []
    for (mid, level, race), st in sorted(STATS.items()):
        meta_i = MEAS[mid]
        n_val = st['n'] - st['supp']
        status = 'suppressed' if n_val == 0 else ('partially loaded' if st['supp'] else 'loaded')
        note = f"{n_val} published values, {st['supp']} suppressed" + (f" ({'; '.join(f'{k} x{v}' for k, v in st['reasons'].most_common(2))})" if st['supp'] else '')
        cv = cov[(mid, level, race)]
        note += f"; first year {cv['first_year']}, last year {cv['last_year']}, published window {cv['window']}" + (f"; missing years {cv['missing_years_in_published_window']} ({cv['missing_reason']})" if cv['missing_years_in_published_window'] else '; no missing years in the published window')
        led.append({'topic': 'disability_dd.benefits', 'measure': f"{mid} | {meta_i['label']}", 'geography_level': level, 'race_group': race, 'year_range': year_range(st['years']),
                    'status': status, 'n_cells': st['n'], 'source': meta_i['source'], 'note': note})
    led += LEDGER_STATIC
    d.append_ledger('benefits', led)

    # fixture
    build_fixture(all_rows)
    stats = {'rows_per_file': {k: v['rows'] for k, v in written.items()}, 'ids': len(used), 'rows_total': len(all_rows),
             'per_id_level_race_year': {f'{k[0]}|{k[1]}|{k[2]}': {'years': year_range(v['years']), 'n': v['n'], 'suppressed': v['supp']} for k, v in sorted(STATS.items())},
             'skipped': man['skipped'], 'zip_no_zcta_by_year': {str(k): len(v) for k, v in zip_no_zcta.items()}, 'missing_source_files': missing}
    json.dump(stats, open(os.path.join(HERE, 'build_stats.json'), 'w', encoding='utf-8'), indent=1)
    print(json.dumps({'files': {k: v['rows'] for k, v in written.items()}, 'ids': len(used), 'total_rows': len(all_rows), 'skipped': {k: len(v) for k, v in SKIPPED.items()}, 'missing': missing}, indent=1))


FIX_KEYS = [('dd.ssa.ssi_recipients_total', 'county', '31001', 2025, 'all'), ('dd.ssa.ssi_recipients_total', 'county', '31007', 2025, 'all'),
            ('dd.ssa.ssi_recipients_total', 'state', '31', 2025, 'all'), ('dd.ssa.ssi_recipients_under18', 'county', '31001', 2025, 'all'),
            ('dd.ssa.ssi_recipients_per_1000', 'county', '31001', 2024, 'all'), ('dd.ssa.ssi_children_per_1000_children', 'state', '31', 2024, 'all'),
            ('dd.ssa.ssi_avg_monthly_payment', 'state', '31', 2025, 'all'), ('dd.ssa.oasdi_disabled_workers', 'county', '31001', 2025, 'all'),
            ('dd.ssa.oasdi_disabled_workers', 'state', '31', 2025, 'all'), ('dd.ssa.oasdi_disabled_worker_share', 'county', '31001', 2025, 'all'),
            ('dd.ssa.oasdi_disabled_worker_avg_benefit', 'state', '31', 2025, 'all'), ('dd.ssa.oasdi_zip_disabled_workers', 'zcta', '68620', 2024, 'all'),
            ('dd.medicare.disabled_beneficiaries', 'state', '31', 2023, 'all'), ('dd.medicare.disabled_beneficiaries', 'county', '31001', 2023, 'all'),
            ('dd.medicare.disabled_beneficiary_share', 'state', '31', 2023, 'all'), ('dd.medicare.disabled_beneficiaries_per_1000', 'state', '31', 2023, 'all'),
            ('dd.medicare.under65_race_share', 'state', '31', 2023, 'black'), ('dd.medicare.under65_race_share', 'state', '31', 2023, 'white'),
            ('dd.medicare.under65_dual_share', 'state', '31', 2023, 'all'), ('dd.hud.disabled_head_under62_pct', 'county', '31001', 2025, 'all'),
            ('dd.hud.disabled_head_pct', 'county', '31001', 2025, 'all'), ('dd.hud.disabled_persons_pct', 'state', '31', 2025, 'all'),
            ('dd.hud.disabled_head_under62_pct', 'tract', '31001965400', 2025, 'all')]


def build_fixture(rows):
    idx = {(r['indicator_id'], r['geography_level'], r['geography_id'], r['year'], r['race_group']): r for r in rows}
    fx, missing = [], []
    for k in FIX_KEYS:
        (fx.append(idx[k]) if k in idx else missing.append(k))
    # one suppressed row per source family if not already present
    for fam in ('dd.medicare.', 'dd.hud.'):
        if not any(r['suppressed'] and r['indicator_id'].startswith(fam) for r in fx):
            s = next((r for r in rows if r['suppressed'] and r['indicator_id'].startswith(fam)), None)
            if s:
                fx.append(s)
    assert len(fx) <= 40, len(fx)
    path = os.path.join(b.ROOT, '__tests__', 'fixtures', 'disability-benefits-sample.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(fx, open(path, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    if missing:
        print('fixture keys not found:', missing)


from ledger_static import LEDGER_STATIC  # noqa: E402


if __name__ == '__main__':
    main()
